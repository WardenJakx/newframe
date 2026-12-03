import { useQuery } from '@tanstack/react-query'
import { JsonRpcProvider, formatUnits, getAddress, id, zeroPadValue } from 'ethers'

import { rpcUrl } from '../config.ts'
import { CURRENCIES, currencyOfToken, tokenFor } from '../currencies.ts'
import { getSetting, saveActivity, setSetting, type Account } from '../db.ts'
import { networks, type Network } from '../networks.ts'
import { refreshLocal } from './queries.ts'

const TRANSFER = id('Transfer(address,address,uint256)')
/** Blocks per eth_getLogs call: within what the public nodes accept. */
const CHUNK = 2_000
/** Chunks per scan: a phone far behind catches up over several scans instead of one long one. */
const CHUNKS_PER_SCAN = 5

/**
 * One network: transfer logs of the currency tokens to any of the accounts, one call per chunk for all tokens and
 * accounts, the cursor saved after each chunk. Ether has no transfer log, so received ether is noticed by the
 * balance rising and shows without a sender.
 */
async function scanNetwork(network: Network, accounts: Account[]) {
  const provider = new JsonRpcProvider(rpcUrl(network.chainId), network.chainId, { staticNetwork: true })
  let found = 0
  try {
    const latest = await provider.getBlockNumber()
    const cursorKey = `scanned:${network.chainId}`
    let from = Number(getSetting(cursorKey) ?? latest)
    const tokens = CURRENCIES.map((currency) => tokenFor(currency, network.chainId)).filter(
      (token) => !token.isNative
    )
    for (let chunk = 0; chunk < CHUNKS_PER_SCAN && from <= latest; chunk += 1) {
      const to = Math.min(from + CHUNK - 1, latest)
      const logs = await provider.getLogs({
        address: tokens.map((token) => getAddress(token.address)),
        topics: [TRANSFER, null, accounts.map((account) => zeroPadValue(account.address, 32))],
        fromBlock: from,
        toBlock: to
      })
      for (const log of logs) {
        const currency = currencyOfToken(network.chainId, log.address)
        if (currency) {
          found += 1
          saveActivity({
            id: `${log.transactionHash}:${log.index}`,
            kind: 'received',
            account: getAddress(`0x${log.topics[2].slice(26)}`),
            counterparty: getAddress(`0x${log.topics[1].slice(26)}`),
            amount: formatUnits(BigInt(log.data), tokenFor(currency, network.chainId).decimals),
            currency,
            chainId: network.chainId,
            note: '',
            status: 'sent',
            detail: JSON.stringify({ hash: log.transactionHash }),
            createdAt: Date.now()
          })
        }
      }
      from = to + 1
      setSetting(cursorKey, String(from))
    }
    for (const account of accounts) {
      const etherKey = `ether:${network.chainId}:${account.address}`
      const ether = await provider.getBalance(account.address)
      const previous = getSetting(etherKey)
      if (previous !== undefined && ether > BigInt(previous)) {
        found += 1
        saveActivity({
          id: `ether:${network.chainId}:${account.address}:${latest}`,
          kind: 'received',
          account: account.address,
          counterparty: '',
          amount: formatUnits(ether - BigInt(previous), 18),
          currency: 'ETH',
          chainId: network.chainId,
          note: '',
          status: 'sent',
          detail: '{}',
          createdAt: Date.now()
        })
      }
      setSetting(etherKey, ether.toString())
    }
  } finally {
    provider.destroy()
  }
  return found
}

/** Every network on its own: one that fails does not stop the others, and is tried again next scan. */
async function scan(accounts: Account[]) {
  const results = await Promise.allSettled(networks.map((network) => scanNetwork(network, accounts)))
  const found = results.reduce((sum, result) => sum + (result.status === 'fulfilled' ? result.value : 0), 0)
  if (found > 0) {
    await refreshLocal()
  }
  return found
}

/** Watches for payments received while the app is in the foreground, every 5 seconds. */
export function useReceivedPayments(accounts: Account[]) {
  useQuery({
    queryKey: ['received', accounts.map((account) => account.address)],
    enabled: accounts.length > 0,
    queryFn: () => scan(accounts),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false
  })
}
