import { describe, expect, it } from 'bun:test'

import { tokenFor, tokenKey } from '../currencies.ts'
import { networks } from '../networks.ts'
import { PRICE_FRESH_MS, currenciesToQuote, currencyPrice, holdingsUsd } from './prices.ts'

const chainId = networks[0].chainId
const held = (currency: 'EUR' | 'ETH', hasPrice = true) => ({
  chainId,
  address: tokenFor(currency, chainId).address,
  hasPrice
})

describe('prices', () => {
  it('a dollar is 1 with nothing read; any other currency needs a reading', () => {
    expect(currencyPrice({}, 'USD')).toBe(1)
    expect(currencyPrice({}, 'EUR')).toBeUndefined()
  })

  it('the total is every holding in dollars, unknown before Flash answers or when nothing is priced', () => {
    expect(holdingsUsd(undefined)).toBeUndefined()
    expect(holdingsUsd([])).toBe(0)
    expect(holdingsUsd([{ usd: 0, hasPrice: false }])).toBeUndefined()
    expect(
      holdingsUsd([
        { usd: 10.5, hasPrice: true },
        { usd: 0, hasPrice: false },
        { usd: 2, hasPrice: true }
      ])
    ).toBe(12.5)
  })

  it('each read quotes every currency but the dollar that no priced holding priced', () => {
    expect(currenciesToQuote([])).toEqual(['EUR', 'BTC', 'ETH', 'GOLD'])
    expect(currenciesToQuote([held('EUR'), held('ETH', false)])).toEqual(['BTC', 'ETH', 'GOLD'])
    // A token of another chain prices nothing the phone pays in.
    expect(currenciesToQuote([{ ...held('ETH'), chainId: 42161 }])).toEqual(['EUR', 'BTC', 'ETH', 'GOLD'])
  })

  it('a currency priced in the last minute, by a balance or a quote, is not quoted again', () => {
    const eur = tokenKey(chainId, tokenFor('EUR', chainId).address)
    const now = 1_000_000
    expect(currenciesToQuote([], { [eur]: now - PRICE_FRESH_MS + 1 }, now)).toEqual(['BTC', 'ETH', 'GOLD'])
    expect(currenciesToQuote([], { [eur]: now - PRICE_FRESH_MS }, now)).toEqual(['EUR', 'BTC', 'ETH', 'GOLD'])
  })
})
