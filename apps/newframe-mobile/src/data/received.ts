import { useQuery } from '@tanstack/react-query'
import { formatUnits, getAddress, id, zeroPadValue } from 'ethers'
import { create } from 'zustand'

import { CURRENCIES, currencyOfToken, tokenFor } from '../currencies.ts'
import { getSetting, listActivity, saveActivity, setSetting, type Account } from '../db.ts'
import { networks, type Network } from '../networks.ts'
import { nodeProvider } from './node.ts'
import { payerOf } from './payer.ts'
import { refreshLocal } from './queries.ts'

const TRANSFER = id('Transfer(address,address,uint256)')
/** Blocks per eth_getLogs call: within what the public nodes accept. */
const CHUNK = 2_000
/** Chunks per scan: a phone far behind catches up over several scans instead of one long one. */
const CHUNKS_PER_SCAN = 5
/** Token addresses per eth_getLogs call: publicnode.com refuses more than 10 (measured 13 December 2026). */
const ADDRESSES_PER_CALL = 10

/** Networks still reading blocks from before the last scan: the phone is catching up after a long absence. */
export const useCatchingUp = create<{ behind: number[] }>(() => ({ behind: [] }))

/**
 * One network: transfer logs of the currency tokens to any of the accounts, one call per chunk for each ten tokens and
 * all accounts, the cursor saved after each chunk. Ether has no transfer log, so received ether is noticed by the
 * balance rising and shows without a sender.
 */
async function scanNetwork(network: Network, accounts: Account[]) {
  const provider = nodeProvider(network.chainId)
  let found = 0
  try {
    const latest = await provider.getBlockNumber()
    const cursorKey = `scanned:${network.chainId}`
    let from = Number(getSetting(cursorKey) ?? latest)
    const addresses = CURRENCIES.flatMap((currency) => tokenFor(currency, network.chainId) ?? [])
      .filter((token) => !token.isNative)
      .map((token) => getAddress(token.address))
    const batches = Array.from({ length: Math.ceil(addresses.length / ADDRESSES_PER_CALL) }, (_, index) =>
      addresses.slice(index * ADDRESSES_PER_CALL, (index + 1) * ADDRESSES_PER_CALL)
    )
    for (let chunk = 0; chunk < CHUNKS_PER_SCAN && from <= latest; chunk += 1) {
      const to = Math.min(from + CHUNK - 1, latest)
      const logs = []
      for (const batch of batches) {
        logs.push(
          ...(await provider.getLogs({
            address: batch,
            topics: [TRANSFER, null, accounts.map((account) => zeroPadValue(account.address, 32))],
            fromBlock: from,
            toBlock: to
          }))
        )
      }
      const blockTimes = new Map<number, number>()
      const blockTime = async (block: number) => {
        if (!blockTimes.has(block)) {
          blockTimes.set(block, ((await provider.getBlock(block))?.timestamp ?? Date.now() / 1000) * 1000)
        }
        return blockTimes.get(block) ?? Date.now()
      }
      for (const log of logs) {
        const currency = currencyOfToken(network.chainId, log.address)
        const token = currency && tokenFor(currency, network.chainId)
        // A zero-value transfer is noise anyone can send; it is not a payment.
        if (currency && token && BigInt(log.data) > 0n) {
          found += 1
          const account = getAddress(`0x${log.topics[2].slice(26)}`)
          const amount = formatUnits(BigInt(log.data), token.decimals)
          // When it was paid, not when this phone noticed.
          const createdAt = await blockTime(log.blockNumber)
          saveActivity({
            id: `${log.transactionHash}:${log.index}`,
            kind: 'received',
            account,
            counterparty: payerOf(
              {
                from: getAddress(`0x${log.topics[1].slice(26)}`),
                to: account,
                currency,
                chainId: network.chainId,
                transactionHash: log.transactionHash
              },
              network.flashContract,
              listActivity()
            ),
            amount,
            currency,
            chainId: network.chainId,
            note: '',
            status: 'sent',
            detail: JSON.stringify({ hash: log.transactionHash }),
            createdAt
          })
        }
      }
      from = to + 1
      setSetting(cursorKey, String(from))
    }
    const behind = from <= latest
    useCatchingUp.setState(({ behind: list }) => ({
      behind: behind
        ? [...new Set([...list, network.chainId])]
        : list.filter((chainId) => chainId !== network.chainId)
    }))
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
