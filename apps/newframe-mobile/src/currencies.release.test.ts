import { describe, expect, it } from 'bun:test'

import { formatRequestCode } from '@newframe/schema/requestCode'

import {
  CURRENCIES,
  OFFERED_CURRENCIES,
  currencyOfToken,
  deliveryChain,
  tokenFor,
  tokenIn
} from './currencies.ts'
import type { Holding } from './data/flash.ts'
import { currenciesToQuote } from './data/prices.ts'
import { formatExact, formatMoney, formatRate, tokenRate } from './format.ts'
import { heldAmount, heldBalance } from './pay/plan.ts'
import { detailRows, transferReview } from './pay/review.ts'
import { readScan } from './scan.ts'

// The release networks, Base then Ethereum: the local currencies live there, some on Base alone.
const BASE = 8453
const ETHEREUM = 1
const shop = '0x91d26f0e4a11c07b52e98a3d77b00c4fe1d533bf'

describe('currencies on networks that do not all have them', () => {
  it('offers every currency, and pays one only where its token is', () => {
    expect(OFFERED_CURRENCIES).toEqual([...CURRENCIES])
    expect(tokenFor('MYR', ETHEREUM)).toBeUndefined()
    expect(tokenFor('IDR', ETHEREUM)).toBeUndefined()
    expect(() => tokenIn('MYR', ETHEREUM)).toThrow()
    // No network named: the first that has it. A person kept to a network without it: nowhere.
    expect(deliveryChain(null, 'MYR')).toBe(BASE)
    expect(deliveryChain(ETHEREUM, 'MYR')).toBeUndefined()
    expect(deliveryChain(ETHEREUM, 'GBP')).toBe(ETHEREUM)
  })

  it('knows a held local token as its currency, on each network by its own address', () => {
    const tgbp = '0x27f6c8289550fCE67f6B50BeD1F519966aFE5287'
    expect(currencyOfToken(BASE, tgbp)).toBe('GBP')
    expect(currencyOfToken(ETHEREUM, tgbp.toLowerCase())).toBe('GBP')
    const idrx = tokenIn('IDR', BASE)
    expect(currencyOfToken(ETHEREUM, idrx.address)).toBeUndefined()
    const holding = (chainId: number, address: string): Holding => ({
      chainId,
      address,
      symbol: 'IDRX',
      decimals: 2,
      isNative: false,
      balance: 150_000,
      amount: '150000',
      usd: 8.1,
      hasPrice: true,
      imageUrl: ''
    })
    expect(heldAmount([holding(BASE, idrx.address), holding(ETHEREUM, idrx.address)], 'IDR')).toBe(150_000)
    expect(heldBalance([holding(BASE, idrx.address)], 'IDR', '1000', ETHEREUM)).toBeUndefined()
    expect(heldBalance([holding(BASE, idrx.address)], 'IDR', '1000', null)?.chainId).toBe(BASE)
  })

  it('quotes Your currency first', () => {
    expect(currenciesToQuote([], { first: 'GBP', wanted: ['EUR', 'MYR'], pricedAt: {} })).toEqual([
      'GBP',
      'EUR',
      'MYR'
    ])
  })

  it('refuses a code for a currency on a network without it', () => {
    const code = { v: 1 as const, recipient: shop, currency: 'MYR' as const, amount: '25.50' }
    expect(readScan(formatRequestCode(code))).toMatchObject({ kind: 'request', code: { currency: 'MYR' } })
    expect(readScan(formatRequestCode({ ...code, network: ETHEREUM }))).toEqual({
      kind: 'refused',
      reason: 'This code asks for Malaysian ringgit on Ethereum, where Newframe does not pay it.'
    })
    // Rupiah are written whole, so a code asking for a fraction of one is refused.
    expect(readScan(formatRequestCode({ ...code, currency: 'IDR', amount: '1000.5' })).kind).toBe('refused')
    // A wallet's EIP-681 link for the token reads as the currency, in the token's own decimals.
    const link = `ethereum:${tokenIn('IDR', BASE).address}@${BASE}/transfer?address=${shop}&uint256=1500000`
    expect(readScan(link)).toMatchObject({ kind: 'request', code: { currency: 'IDR', amount: '15000' } })
  })
})

describe('local currency amounts', () => {
  it('write their own sign and places', () => {
    expect(formatMoney(1234.5, 'GBP')).toBe('£1,234.50')
    expect(formatMoney(-12.5, 'CHF')).toBe('-CHF 12.50')
    expect(formatMoney(15_000.4, 'IDR')).toBe('Rp15,000')
    expect(formatMoney(3500, 'COP')).toBe('COL$3,500')
    expect(formatExact('15000', 'IDR')).toBe('Rp15,000')
    const review = transferReview(
      {
        payer: { address: shop },
        recipient: { address: shop, known: false },
        currency: 'IDR',
        amount: '15000',
        note: ''
      },
      { chainId: BASE }
    )
    expect(Object.fromEntries(detailRows(review)).Receives).toBe('IDRX 15000')
  })

  it('show a rate for enough units to read it', () => {
    expect(formatRate('EUR', 1.0786, 'USD')).toBe('€1 = $1.08')
    expect(formatRate('IDR', 0.0000543, 'USD')).toBe('Rp10,000 = $0.54')
    expect(formatRate('IDR', 0.0000543, 'USD', 4, 4)).toBe('Rp10,000 = $0.5430')
    expect(formatRate('GOLD', 2650, 'USD')).toBe('1 oz = $2,650.00')
    expect(formatRate('USD', 18_409, 'IDR')).toBe('$1 = Rp18,409')
    expect(tokenRate('IDR', 1.8e-8, 'WETH')).toBe('Rp10,000 = 0.0001800 WETH')
    expect(tokenRate('EUR', 0.000412, 'WETH')).toBe('€1 = 0.0004120 WETH')
  })
})
