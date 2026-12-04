import type { FlashAssetRate } from '@newframe/flash/portfolio'
import { create } from 'zustand'

import { CURRENCIES, currencyOfToken, tokenFor, tokenKey, type Currency } from '../currencies.ts'
import { networks } from '../networks.ts'
import type { Holding } from './flash.ts'

/**
 * Dollar prices, from Flash alone: a balance's value over its amount, or a quote leg's. The newest reading wins.
 */
export const usePrices = create<{ prices: Record<string, number> }>(() => ({ prices: {} }))

export function recordRates(rates: FlashAssetRate[]) {
  const readings = rates.filter((rate) => Number.isFinite(rate.usdRate) && rate.usdRate > 0)
  if (readings.length) {
    usePrices.setState((state) => ({
      prices: {
        ...state.prices,
        ...Object.fromEntries(readings.map((rate) => [tokenKey(rate.chainId, rate.address), rate.usdRate]))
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

/**
 * The currencies this read of the balances left unpriced: each is quoted again on every read (pull, return to the
 * app, after a payment), so its price is as fresh as the balance and a failed quote is retried.
 */
export const currenciesToQuote = (holdings: Pick<Holding, 'chainId' | 'address' | 'hasPrice'>[]) =>
  CURRENCIES.filter(
    (currency) =>
      currency !== 'USD' &&
      !holdings.some(
        (holding) => holding.hasPrice && currencyOfToken(holding.chainId, holding.address) === currency
      )
  )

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
