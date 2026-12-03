import { create } from 'zustand'

import { CURRENCIES, tokenFor, tokenKey, type Currency } from '../currencies.ts'
import { networks } from '../networks.ts'

/**
 * Dollar prices, from Flash alone: a balance's value over its amount, or a quote side's. The newest reading wins.
 */
export const usePrices = create<{ prices: Record<string, number> }>(() => ({ prices: {} }))

export function recordPrice(key: string, usd: number) {
  if (Number.isFinite(usd) && usd > 0) {
    usePrices.setState((state) => ({ prices: { ...state.prices, [key]: usd } }))
  }
}

/** A currency's dollar price, from its token on whichever network has a reading. */
export function currencyPrice(prices: Record<string, number>, currency: Currency) {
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
