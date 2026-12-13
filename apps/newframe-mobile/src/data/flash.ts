import { createFlashApi } from '@newframe/flash/api'
import { getFlashSupportedChainIds } from '@newframe/flash/chains'
import { loadFlashHoldings } from '@newframe/flash/portfolio'

import { flashUrl, harness } from '../config.ts'
import { tokenKey } from '../currencies.ts'
import { NODE_TIMEOUT_MS } from './node.ts'
import { recordRates, usePrices } from './prices.ts'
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
  /** Its value in dollars, at Flash's price or else the last one seen; 0 when neither is known. */
  usd: number
  hasPrice: boolean
  imageUrl: string
}

/**
 * One account's holdings on every chain Flash serves, as the desktop reads them, with their dollar values. Records
 * each token's price; one Flash did not price is valued at the last price seen, as the desktop values a balance from
 * its saved asset rates. Only those on the app's networks can pay.
 */
export async function loadHoldings(account: string): Promise<Holding[]> {
  const holdings = await loadFlashHoldings(flash, account, getFlashSupportedChainIds(flashRuntime))
  recordRates(holdings.flatMap((holding) => (holding.rate ? [holding.rate] : [])))
  const { prices } = usePrices.getState()
  return holdings.map(({ chainId, address, symbol, decimals, isNative, balance, imageUrl }) => {
    const key = tokenKey(chainId, address)
    const hasPrice = Object.hasOwn(prices, key)
    return {
      chainId,
      address,
      symbol,
      decimals,
      isNative,
      balance: Number(balance),
      amount: balance,
      usd: hasPrice ? Number(balance) * prices[key] : 0,
      hasPrice,
      imageUrl
    }
  })
}
