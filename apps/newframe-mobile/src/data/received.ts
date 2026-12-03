import { useQuery } from '@tanstack/react-query'
import { JsonRpcProvider, formatUnits, getAddress, id, zeroPadValue } from 'ethers'

import { rpcUrl } from '../config.ts'
import { CURRENCIES, currencyOfToken, tokenFor } from '../currencies.ts'
import { getSetting, saveActivity, setSetting, type Account } from '../db.ts'
import { networks } from '../networks.ts'
import { refreshLocal } from './queries.ts'

const TRANSFER = id('Transfer(address,address,uint256)')

/**
 * Payments received: transfer logs of the currency tokens to each account, from the import onward. Ether has no
 * transfer log, so received ether is noticed by the balance rising and shows without a sender.
 */
async function scan(accounts: Account[]) {
  let found = 0
  for (const network of networks) {
    const provider = new JsonRpcProvider(rpcUrl(network.chainId), network.chainId, { staticNetwork: true })
    try {
      const latest = await provider.getBlockNumber()
      const cursorKey = `scanned:${network.chainId}`
      const from = Number(getSetting(cursorKey) ?? latest)
      const tokens = CURRENCIES.map((currency) => tokenFor(currency, network.chainId)).filter(
        (token) => !token.isNative
      )
      for (const account of accounts) {
        if (from <= latest) {
          const logs = await provider.getLogs({
            address: tokens.map((token) => getAddress(token.address)),
            topics: [TRANSFER, null, zeroPadValue(account.address, 32)],
            fromBlock: from,
            toBlock: latest
          })
          for (const log of logs) {
            const currency = currencyOfToken(network.chainId, log.address)
            if (currency) {
              found += 1
              saveActivity({
                id: `${log.transactionHash}:${log.index}`,
                kind: 'received',
                account: account.address,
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
        }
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
      setSetting(cursorKey, String(latest + 1))
    } finally {
      provider.destroy()
    }
  }
  if (found > 0) {
    await refreshLocal()
  }
  return found
}

/** Watches for payments received while the app is open, every 5 seconds. */
export function useReceivedPayments(accounts: Account[]) {
  useQuery({
    queryKey: ['received', accounts.map((account) => account.address)],
    enabled: accounts.length > 0,
    queryFn: () => scan(accounts),
    refetchInterval: 5_000
  })
}
