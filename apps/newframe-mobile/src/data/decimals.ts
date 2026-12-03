import { Contract, JsonRpcProvider } from 'ethers'

import { rpcUrl } from '../config.ts'

const known = new Map<string, number>()

/** A token's decimals as its contract states them on chain; read once per token. Throws when the chain cannot say. */
export async function onChainDecimals(chainId: number, address: string) {
  const key = `${chainId}:${address.toLowerCase()}`
  const cached = known.get(key)
  if (cached !== undefined) {
    return cached
  }
  const provider = new JsonRpcProvider(rpcUrl(chainId), chainId, { staticNetwork: true })
  try {
    const token = new Contract(address, ['function decimals() view returns (uint8)'], provider)
    const decimals = Number(await token.getFunction('decimals')())
    known.set(key, decimals)
    return decimals
  } finally {
    provider.destroy()
  }
}
