import { describe, expect, it } from 'bun:test'

import { tokenIn, tokenKey } from '../currencies.ts'
import { networks } from '../networks.ts'
import { PRICE_FRESH_MS, currenciesToQuote, currencyPrice, holdingsUsd } from './prices.ts'

const chainId = networks[0].chainId
const held = (currency: 'EUR' | 'ETH') => ({ chainId, address: tokenIn(currency, chainId).address })
const eur = tokenKey(chainId, tokenIn('EUR', chainId).address)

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

  it('quotes only what matters: Your currency first, what is wanted, what is held and not just priced', () => {
    const now = 1_000_000
    expect(currenciesToQuote([])).toEqual([])
    expect(currenciesToQuote([], { first: 'GOLD', wanted: ['EUR', 'USD'] })).toEqual(['GOLD', 'EUR'])
    // The balance read priced EUR just now; ETH only has a price saved from an earlier launch.
    expect(
      currenciesToQuote([held('EUR'), held('ETH')], { wanted: ['EUR', 'BTC'], pricedAt: { [eur]: now }, now })
    ).toEqual(['BTC', 'ETH'])
    // A token of another chain is no holding of the phone's currencies.
    expect(currenciesToQuote([{ ...held('ETH'), chainId: 42161 }])).toEqual([])
  })

  it('a currency priced in the last minute, by a balance or a quote, is not quoted again', () => {
    const now = 1_000_000
    const wanted = ['EUR', 'BTC'] as const
    expect(
      currenciesToQuote([], { wanted: [...wanted], pricedAt: { [eur]: now - PRICE_FRESH_MS + 1 }, now })
    ).toEqual(['BTC'])
    expect(
      currenciesToQuote([], { wanted: [...wanted], pricedAt: { [eur]: now - PRICE_FRESH_MS }, now })
    ).toEqual(['EUR', 'BTC'])
  })
})
