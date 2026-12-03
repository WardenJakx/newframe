import { createFlashApi } from '@newframe/flash/api'
import { getFlashChainIdFromSlug } from '@newframe/flash/chains'
import { FLASH_NATIVE_ETH_TOKEN_ADDRESS } from '@newframe/flash/constants'

import { flashUrl, harness } from '../config.ts'
import { tokenKey } from '../currencies.ts'
import { networks } from '../networks.ts'
import { NODE_TIMEOUT_MS } from './node.ts'
import { recordPrice } from './prices.ts'
import { rateLimited } from './rate.ts'

/** The client the desktop and CLI use, pointed at the stand-in in harness builds and at Flash otherwise. */
export const flashRuntime = { isDev: harness !== null }
export const flash = createFlashApi({
  baseUrl: flashUrl,
  runtime: flashRuntime,
  // Every Flash call is bounded, like node calls, so a hung answer cannot hold a payment.
  fetch: rateLimited(async (input: string | URL | Request, init?: RequestInit) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), NODE_TIMEOUT_MS)
    try {
      return await fetch(input, { ...init, signal: controller.signal as RequestInit['signal'] })
    } finally {
      clearTimeout(timer)
    }
  })
})

export type Holding = {
  chainId: number
  address: string
  symbol: string
  decimals: number
  isNative: boolean
  balance: number
  /** Exact balance as Flash wrote it. */
  amount: string
  usd: number
  imageUrl: string
}

/** One account's holdings on the app's networks, with their dollar values. Records each token's price. */
export async function loadHoldings(account: string): Promise<Holding[]> {
  const { balances } = await flash.balances(account)
  const supported = new Set(networks.map((network) => network.chainId))
  return balances.flatMap((row) => {
    const chainId = getFlashChainIdFromSlug(row.chain)
    const balance = Number(row.balance)
    if (!chainId || !supported.has(chainId) || !(balance > 0)) {
      return []
    }
    const address = row.isNative ? FLASH_NATIVE_ETH_TOKEN_ADDRESS : row.address.toLowerCase()
    const usd = Number(row.notional)
    recordPrice(tokenKey(chainId, address), usd / balance)
    return [
      {
        chainId,
        address,
        symbol: row.symbol,
        decimals: row.tokenDecimals,
        isNative: row.isNative,
        balance,
        amount: row.balance,
        usd,
        imageUrl: row.imageUrl
      }
    ]
  })
}
