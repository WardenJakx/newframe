import { describe, expect, it, mock } from 'bun:test'

import { FLASH_NATIVE_ETH_TOKEN_ADDRESS } from '../src/constants.ts'
import {
  flashHoldings,
  flashQuoteRates,
  isLowValue,
  loadFlashHoldings,
  portfolioGroups,
  quoteReflectsMarketRates
} from '../src/portfolio.ts'
import type { FlashQuote } from '../src/schemas.ts'
import type { FlashTokenBalance } from '../src/wire.ts'

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const row = (overrides: Partial<FlashTokenBalance>): FlashTokenBalance => ({
  chain: 'ethereum',
  address: usdc,
  symbol: 'USDC',
  tokenDecimals: 6,
  balance: '25.5',
  notional: '25.50',
  priceChange24h: '-0.0342',
  imageUrl: 'https://example.com/usdc.png',
  isNative: false,
  ...overrides
})
const ether = row({
  address: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
  symbol: 'ETH',
  tokenDecimals: 18,
  balance: '1.5',
  notional: '3000',
  priceChange24h: null,
  isNative: true
})

describe('flashHoldings', () => {
  it('keeps positive balances with a usable address on the asked chains, each priced as Flash priced it', () => {
    const holdings = flashHoldings(
      [
        row({}),
        ether,
        row({ chain: 'base' }),
        row({ chain: 'solana' }),
        row({ balance: '0' }),
        row({ address: 'not-an-address' }),
        row({ address: '0x0000000000000000000000000000000000000000' }),
        row({ notional: '0', balance: '3' })
      ],
      [1]
    )
    expect(holdings.slice(0, 2)).toEqual([
      {
        chainId: 1,
        address: usdc.toLowerCase(),
        isNative: false,
        symbol: 'USDC',
        decimals: 6,
        imageUrl: 'https://example.com/usdc.png',
        balance: '25.5',
        quantity: 25_500_000n,
        rate: { chainId: 1, address: usdc.toLowerCase(), usdRate: 1, change24hr: -3.42 }
      },
      {
        chainId: 1,
        address: FLASH_NATIVE_ETH_TOKEN_ADDRESS,
        isNative: true,
        symbol: 'ETH',
        decimals: 18,
        imageUrl: 'https://example.com/usdc.png',
        balance: '1.5',
        quantity: 1_500_000_000_000_000_000n,
        rate: { chainId: 1, address: FLASH_NATIVE_ETH_TOKEN_ADDRESS, usdRate: 2000 }
      }
    ])
    // An unpriced balance is still held.
    expect(holdings).toHaveLength(3)
    expect(holdings[2]).toMatchObject({ balance: '3', quantity: 3_000_000n })
    expect(holdings[2]).not.toHaveProperty('rate')
  })

  it('reads an absurd balance exactly and prices it from its notional', () => {
    const [junk] = flashHoldings(
      [row({ chain: 'bsc', tokenDecimals: 18, balance: `8${'0'.repeat(229)}`, notional: '10749' })],
      [56]
    )
    expect(junk.quantity).toBe(8n * 10n ** 247n)
    expect(junk.rate?.usdRate).toBeCloseTo(10749 / 8e229)
  })

  it('asks Flash nothing when it serves none of the chains', async () => {
    const balances = mock(async () => ({ balances: [row({})] }))
    expect(await loadFlashHoldings({ balances }, '0x1', [100])).toEqual([])
    expect(balances).not.toHaveBeenCalled()
    expect(await loadFlashHoldings({ balances }, '0x1', [1, 100])).toHaveLength(1)
  })
})

describe('quote rates', () => {
  const asset = (chainId: number, address: string) => ({ chainId, address }) as FlashQuote['spentAsset']
  const quote = (overrides: Partial<FlashQuote>) =>
    ({
      spentAsset: asset(8453, usdc),
      receiveAsset: asset(8453, FLASH_NATIVE_ETH_TOKEN_ADDRESS),
      inputAmount: '5',
      inputNotional: '5',
      outputAmount: '0.0025',
      outputNotional: '4.99',
      ...overrides
    }) as FlashQuote

  it('prices both legs of a quote, and neither leg without a usable notional', () => {
    expect(flashQuoteRates(quote({}))).toEqual([
      { chainId: 8453, address: usdc.toLowerCase(), usdRate: 1 },
      { chainId: 8453, address: FLASH_NATIVE_ETH_TOKEN_ADDRESS, usdRate: 1996 }
    ])
    expect(flashQuoteRates(quote({ inputNotional: '0', outputAmount: '0' }))).toEqual([])
  })

  it('only market and unpriced TWAP quotes reflect market rates', () => {
    expect(quoteReflectsMarketRates({})).toBe(true)
    expect(quoteReflectsMarketRates({ orderType: 'market' })).toBe(true)
    expect(quoteReflectsMarketRates({ orderType: 'twap' })).toBe(true)
    expect(quoteReflectsMarketRates({ orderType: 'twap', limitNotionalPrice: '2000' })).toBe(false)
    expect(quoteReflectsMarketRates({ orderType: 'limit', limitNotionalPrice: '2000' })).toBe(false)
  })
})

describe('portfolioGroups', () => {
  it('folds balances at or below 1% of the total, and those under a cent, out of the first group', () => {
    const big = { totalValue: 990 }
    const small = { totalValue: 9.9 }
    const dust = { totalValue: 0.009 }
    const unpriced = { totalValue: 0, hasPrice: false }
    expect(portfolioGroups([big, small, dust, unpriced])).toEqual({
      important: [big],
      secondary: [small, unpriced],
      secondaryValue: 9.9,
      dust: [dust]
    })
    expect(isLowValue(unpriced)).toBe(false)
    expect(isLowValue({ totalValue: 0, hasPrice: true })).toBe(true)
  })

  it('shows everything worth a cent when nothing is priced', () => {
    const unpriced = { totalValue: 0, hasPrice: false }
    expect(portfolioGroups([unpriced])).toEqual({
      important: [unpriced],
      secondary: [],
      secondaryValue: 0,
      dust: []
    })
  })
})
