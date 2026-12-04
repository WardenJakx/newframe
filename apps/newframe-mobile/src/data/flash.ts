import { createFlashApi } from '@newframe/flash/api'
import { getFlashSupportedChainIds } from '@newframe/flash/chains'
import { loadFlashHoldings } from '@newframe/flash/portfolio'

import { flashUrl, harness } from '../config.ts'
import { NODE_TIMEOUT_MS } from './node.ts'
import { recordRates } from './prices.ts'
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
  /** Its value in dollars; 0 when Flash did not price it. */
  usd: number
  hasPrice: boolean
  imageUrl: string
}

/**
 * One account's holdings on every chain Flash serves, as the desktop reads them, with their dollar values. Records
 * each token's price. Only those on the app's networks can pay.
 */
export async function loadHoldings(account: string): Promise<Holding[]> {
  const holdings = await loadFlashHoldings(flash, account, getFlashSupportedChainIds(flashRuntime))
  recordRates(holdings.flatMap((holding) => (holding.rate ? [holding.rate] : [])))
  return holdings.map(({ chainId, address, symbol, decimals, isNative, balance, imageUrl, rate }) => ({
    chainId,
    address,
    symbol,
    decimals,
    isNative,
    balance: Number(balance),
    amount: balance,
    usd: rate ? Number(balance) * rate.usdRate : 0,
    hasPrice: rate !== undefined,
    imageUrl
  }))
}
