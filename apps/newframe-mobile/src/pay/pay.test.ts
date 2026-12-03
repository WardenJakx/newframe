import { describe, expect, it } from 'bun:test'

import { FLASH_ANVIL_CHAIN_ID, FLASH_WETH_ADDRESS } from '@newframe/flash/constants'
import type { FlashQuote } from '@newframe/flash/schemas'
import { Interface, TypedDataEncoder, formatUnits, parseUnits } from 'ethers'

import { tokenFor } from '../currencies.ts'
import { PayloadMismatch, checkConversion, checkTransfer, transferTransaction } from './check.ts'
import { solveSpend } from './plan.ts'
import { detailRows, type Review } from './review.ts'

const payer = '0x1111111111111111111111111111111111111111'
const maya = '0x4c1e000000000000000000000000000000009a07'
const stranger = '0x2222222222222222222222222222222222222222'
const usdc = tokenFor('USD', FLASH_ANVIL_CHAIN_ID)
const eurc = tokenFor('EUR', FLASH_ANVIL_CHAIN_ID)

// The order a Flash quote asks to sign, in the shape real Flash and the local stand-in share.
function order(overrides: Record<string, unknown> = {}) {
  return {
    domain: { name: 'Definitive Flash Local', version: '1', chainId: FLASH_ANVIL_CHAIN_ID },
    primaryType: 'Order',
    types: {
      Order: [
        { name: 'funder', type: 'address' },
        { name: 'recipient', type: 'address' },
        { name: 'fromToken', type: 'address' },
        { name: 'toToken', type: 'address' },
        { name: 'fromAmount', type: 'uint256' }
      ]
    },
    message: {
      funder: payer,
      recipient: maya,
      fromToken: usdc.address,
      toToken: eurc.address,
      fromAmount: parseUnits('22.01', 6).toString(),
      ...overrides
    }
  }
}

function conversion(typed = order(), outputAmount = '20.003'): Review {
  return {
    payer: { address: payer, name: 'Main' },
    recipient: { address: maya, name: 'Maya', known: true },
    currency: 'EUR',
    receive: eurc,
    amount: '20.00',
    spend: usdc,
    spendAmount: '22.01',
    crossNetwork: false,
    floorMargin: 0,
    note: '',
    conversion: {
      quote: { inputAmount: '22.01', outputAmount } as FlashQuote,
      flash: {},
      request: {} as never,
      orderTypedData: typed,
      orderHash: TypedDataEncoder.hash(typed.domain, typed.types, typed.message)
    }
  }
}

describe('the payload signed is the one reviewed', () => {
  it('accepts an order whose every readable field equals the review, and Details shows those fields', () => {
    const review = conversion()
    expect(() => checkConversion(review)).not.toThrow()
    const rows = Object.fromEntries(detailRows(review))
    const message = order().message
    expect(rows.To).toBe(`Maya\n${message.recipient}`)
    expect(rows.Pays).toBe(`USDC ${formatUnits(message.fromAmount, 6)}`)
    expect(rows.Receives).toBe('EURC 20.00 or more')
    expect(rows['Order hash']).toBe(TypedDataEncoder.hash(order().domain, order().types, message))
  })

  it.each([
    ['recipient', { recipient: stranger }],
    ['token paid with', { fromToken: FLASH_WETH_ADDRESS }],
    ['token delivered', { toToken: usdc.address }],
    ['amount', { fromAmount: parseUnits('22.02', 6).toString() }],
    ['payer', { funder: stranger }]
  ])('refuses an order with a changed %s before signing', (_field, change) => {
    expect(() => checkConversion(conversion(order(change)))).toThrow(PayloadMismatch)
  })

  it('refuses an order on another network, or one that delivers less than the typed amount', () => {
    expect(() =>
      checkConversion(conversion({ ...order(), domain: { ...order().domain, chainId: 8453 } }))
    ).toThrow(PayloadMismatch)
    expect(() => checkConversion(conversion(order(), '19.999999'))).toThrow(PayloadMismatch)
  })

  it('refuses a transfer whose recipient, token or amount differ from the review', () => {
    const review: Review = {
      ...conversion(),
      conversion: undefined,
      currency: 'USD',
      receive: usdc,
      spend: usdc,
      amount: '20',
      spendAmount: '20'
    }
    const transaction = transferTransaction(review)
    expect(() => checkTransfer(review, transaction)).not.toThrow()
    const erc20 = new Interface(['function transfer(address to, uint256 amount)'])
    for (const changed of [
      { ...transaction, data: erc20.encodeFunctionData('transfer', [stranger, parseUnits('20', 6)]) },
      { ...transaction, data: erc20.encodeFunctionData('transfer', [maya, parseUnits('21', 6)]) },
      { ...transaction, to: eurc.address }
    ]) {
      expect(() => checkTransfer(review, changed)).toThrow(PayloadMismatch)
    }
  })
})

describe('the floor', () => {
  it('raises the spend until the quote less the margin meets the typed amount', async () => {
    const asked: string[] = []
    // 1 USDC buys 0.9086 EURC.
    const quoteAt = async (qty: string) => {
      asked.push(qty)
      return { outputAmount: (Number(qty) * 0.9086).toFixed(6) }
    }
    const result = await solveSpend({
      quoteAt,
      amount: '20',
      receiveDecimals: 6,
      spendDecimals: 6,
      floorMargin: 0,
      estimate: 20,
      maxSpend: '1000',
      spendPlaces: 2
    })
    expect(Number(result?.quote.outputAmount)).toBeGreaterThanOrEqual(20)
    // The spend is a whole number of cents, so review shows exactly what is spent.
    expect((result?.qty.split('.')[1] ?? '').length).toBeLessThanOrEqual(2)
    expect(Number(result?.qty)).toBeLessThan(22.03)
    expect(asked.length).toBeGreaterThan(1)

    const withMargin = await solveSpend({
      quoteAt,
      amount: '20',
      receiveDecimals: 6,
      spendDecimals: 6,
      floorMargin: 0.01,
      estimate: 20,
      maxSpend: '1000',
      spendPlaces: 2
    })
    expect(Number(withMargin?.quote.outputAmount) * 0.99).toBeGreaterThanOrEqual(20)
    expect(
      await solveSpend({
        quoteAt,
        amount: '20',
        receiveDecimals: 6,
        spendDecimals: 6,
        floorMargin: 0,
        estimate: 20,
        maxSpend: '21',
        spendPlaces: 2
      })
    ).toBeNull()
  })
})
