import { useQueries, useQuery } from '@tanstack/react-query'
import { JsonRpcProvider } from 'ethers'

import { payableAddress } from '../address.ts'
import { rpcUrl } from '../config.ts'
import { networks } from '../networks.ts'

const ETHEREUM = 1
const available = () => networks.some((network) => network.chainId === ETHEREUM)

/** ENS on Ethereum, with off-chain (CCIP-read) lookups turned off: names are read from the chain only. */
async function withEns<T>(read: (provider: JsonRpcProvider) => Promise<T>) {
  const provider = new JsonRpcProvider(rpcUrl(ETHEREUM), ETHEREUM, { staticNetwork: true })
  provider.disableCcipRead = true
  try {
    return await read(provider)
  } finally {
    provider.destroy()
  }
}

/** The address an ENS name points to, only when it is one the app would pay. */
export function useEnsAddress(name: string) {
  return useQuery({
    queryKey: ['ens', name.toLowerCase()],
    enabled: /^[a-z0-9-]+(\.[a-z0-9-]+)*\.eth$/i.test(name) && available(),
    staleTime: 60_000,
    queryFn: async () => payableAddress(await withEns((provider) => provider.resolveName(name))) ?? null
  }).data
}

/** Each address's primary ENS name, checked forward by ethers; kept for a day. */
export function useEnsNames(addresses: string[]) {
  const results = useQueries({
    queries: addresses.map((address) => ({
      queryKey: ['ens-name', address.toLowerCase()],
      enabled: available(),
      staleTime: 24 * 60 * 60_000,
      queryFn: () => withEns((provider) => provider.lookupAddress(address))
    }))
  })
  return new Map(
    addresses.map((address, index) => [address.toLowerCase(), results[index]?.data ?? undefined])
  )
}
