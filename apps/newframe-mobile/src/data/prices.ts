import type { FlashAssetRate } from '@newframe/flash/portfolio'
import { create } from 'zustand'

import { CURRENCIES, tokenFor, tokenKey, type Currency } from '../currencies.ts'
import { networks } from '../networks.ts'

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

export const unpricedCurrencies = (prices: Record<string, number>) =>
  CURRENCIES.filter((currency) => !currencyPrice(prices, currency))
