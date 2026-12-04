import type { FlashAssetRate } from '@newframe/flash/portfolio'
import { create } from 'zustand'

import { CURRENCIES, currencyOfToken, tokenFor, tokenKey, type Currency } from '../currencies.ts'
import { networks } from '../networks.ts'
import type { Holding } from './flash.ts'

/**
 * Dollar prices, from Flash alone: a balance's value over its amount, or a quote leg's. The newest reading wins.
 */
export const usePrices = create<{ prices: Record<string, number>; pricedAt: Record<string, number> }>(() => ({
  prices: {},
  pricedAt: {}
}))

export function recordRates(rates: FlashAssetRate[]) {
  const readings = rates.filter((rate) => Number.isFinite(rate.usdRate) && rate.usdRate > 0)
  if (readings.length) {
    const now = Date.now()
    usePrices.setState((state) => ({
      prices: {
        ...state.prices,
        ...Object.fromEntries(readings.map((rate) => [tokenKey(rate.chainId, rate.address), rate.usdRate]))
      },
      pricedAt: {
        ...state.pricedAt,
        ...Object.fromEntries(readings.map((rate) => [tokenKey(rate.chainId, rate.address), now]))
      }
    }))
  }
}

/**
 * A currency's dollar price. Flash values everything in dollars, so a dollar is 1, as the desktop fixes its stablecoins;
 * any other currency is read from its token on whichever network has a reading.
 */
export function currencyPrice(prices: Record<string, number>, currency: Currency) {
  if (currency === 'USD') {
    return 1
  }
  for (const network of networks) {
    const token = tokenFor(currency, network.chainId)
    const price = prices[tokenKey(network.chainId, token.address)]
    if (price) {
      return price
    }
  }
  return undefined
}

/** A price read this recently, from a balance or any quote, is not asked for again. */
export const PRICE_FRESH_MS = 60_000

/**
 * The currencies this read of the balances left unpriced and no reading priced in the last minute: each is quoted
 * again on a later read (pull, return to the app, after a payment), so a stale or failed price is asked for again,
 * while a burst of reads quotes nothing twice.
 */
export function currenciesToQuote(
  holdings: Pick<Holding, 'chainId' | 'address' | 'hasPrice'>[],
  pricedAt: Record<string, number> = usePrices.getState().pricedAt,
  now = Date.now()
) {
  return CURRENCIES.filter(
    (currency) =>
      currency !== 'USD' &&
      !holdings.some(
        (holding) => holding.hasPrice && currencyOfToken(holding.chainId, holding.address) === currency
      ) &&
      !networks.some((network) => {
        const key = tokenKey(network.chainId, tokenFor(currency, network.chainId).address)
        return Object.hasOwn(pricedAt, key) && now - pricedAt[key] < PRICE_FRESH_MS
      })
  )
}

/**
 * Every holding's dollar value summed, as the desktop totals a portfolio. Unknown until Flash answers, or when nothing
 * held has a price.
 */
export function holdingsUsd(holdings: Pick<Holding, 'usd' | 'hasPrice'>[] | undefined) {
  if (!holdings || (holdings.length > 0 && !holdings.some((holding) => holding.hasPrice))) {
    return undefined
  }
  return holdings.reduce((sum, holding) => sum + holding.usd, 0)
}
