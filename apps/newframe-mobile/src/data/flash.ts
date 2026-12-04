import { createFlashApi } from '@newframe/flash/api'
import { getFlashSupportedChainIds } from '@newframe/flash/chains'
import { loadFlashHoldings } from '@newframe/flash/portfolio'
import ProviderRequestPolicy from '@newframe/flash/requestPolicy'

import { flashUrl, harness } from '../config.ts'
import { NODE_TIMEOUT_MS } from './node.ts'
import { recordRates } from './prices.ts'

/**
 * Flash allows 5 requests a second per key, shared by the desktop, the CLI and this app. The phone's requests go one
 * at a time, at most 2 a second; a read answered 429 or 5xx is tried again after Flash's Retry-After, as the
 * desktop's are. A submit never is: its lost answer is found in the order list instead.
 */
export const flashRequests = new ProviderRequestPolicy(
  // Every attempt is bounded, like node calls, so a hung answer cannot hold a payment.
  async (input, init) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), NODE_TIMEOUT_MS)
    try {
      return await fetch(input, { ...init, signal: controller.signal as RequestInit['signal'] })
    } finally {
      clearTimeout(timer)
    }
  },
  { minIntervalMs: 500 }
)

/** The client the desktop and CLI use, pointed at the stand-in in harness builds and at Flash otherwise. */
export const flashRuntime = { isDev: harness !== null }
export const flash = createFlashApi({
  baseUrl: flashUrl,
  runtime: flashRuntime,
  fetch: flashRequests.request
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
