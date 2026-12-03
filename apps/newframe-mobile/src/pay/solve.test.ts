import { describe, expect, it } from 'bun:test'

import { formatUnits, parseUnits } from 'ethers'

import { checkedMargin } from './margins.ts'
import { solveSpend } from './plan.ts'

/** A quote curve: a rate, a fee, and a price impact that grows with size, in the receive token's decimals. */
function market(rate: number, receiveDecimals: number, impact = 0.0005) {
  const asked: string[] = []
  return {
    asked,
    quoteAt: async (qty: string) => {
      asked.push(qty)
      const out = Number(qty) * rate * 0.999 * (1 - impact * Number(qty) * rate)
      return { outputAmount: out.toFixed(receiveDecimals) }
    }
  }
}

describe('the spend for a typed amount', () => {
  it.each([
    ['dollars (6 decimals) for euros', 6, 6, 0.9086, '20', '100'],
    ['bitcoin (8 decimals) for euros', 8, 6, 54_300, '20', '0.5'],
    ['ether (18 decimals) for gold', 18, 18, 0.4706, '0.05', '10']
  ])(
    '%s: the smallest spend that meets it, within 0.1%%, from a probe above or below',
    async (_pair, spendDecimals, receiveDecimals, rate, amount, balance) => {
      for (const probeFactor of [0.3, 1, 3]) {
        const { quoteAt, asked } = market(rate, receiveDecimals)
        const probe = ((Number(amount) / rate) * probeFactor).toFixed(Math.min(spendDecimals, 12))
        const result = await solveSpend({
          quoteAt,
          amount,
          receiveDecimals,
          spendDecimals,
          floorMargin: '0',
          probe,
          maxSpend: balance
        })
        expect(result.kind).toBe('ok')
        if (result.kind !== 'ok') {
          continue
        }
        const delivered = parseUnits(result.quote.outputAmount, receiveDecimals)
        const floor = parseUnits(amount, receiveDecimals)
        expect(delivered >= floor).toBe(true)
        // Within 0.1% of the typed amount, or one base unit less would fall short.
        const less = await quoteAt(formatUnits(parseUnits(result.qty, spendDecimals) - 1n, spendDecimals))
        expect(
          (delivered - floor) * 1000n <= floor || parseUnits(less.outputAmount, receiveDecimals) < floor
        ).toBe(true)
        // Exact token units, never rounded to shown places.
        expect(parseUnits(result.qty, spendDecimals) > 0n).toBe(true)
        expect(asked.length).toBeLessThanOrEqual(12)
      }
    }
  )

  it('keeps the margin: the quote less the margin meets the typed amount', async () => {
    const { quoteAt } = market(0.9086, 6)
    const result = await solveSpend({
      quoteAt,
      amount: '20',
      receiveDecimals: 6,
      spendDecimals: 6,
      floorMargin: '0.01',
      probe: '5',
      maxSpend: '100'
    })
    expect(result.kind === 'ok' && Number(result.quote.outputAmount) * 0.99 >= 20).toBe(true)
  })

  it('says when the balance is not enough, and when the quotes never settle', async () => {
    const { quoteAt } = market(0.9086, 6)
    expect(
      (
        await solveSpend({
          quoteAt,
          amount: '20',
          receiveDecimals: 6,
          spendDecimals: 6,
          floorMargin: '0',
          probe: '5',
          maxSpend: '21'
        })
      ).kind
    ).toBe('not-enough')
    const flat = async () => ({ outputAmount: '0' })
    expect(
      (
        await solveSpend({
          quoteAt: flat,
          amount: '20',
          receiveDecimals: 6,
          spendDecimals: 6,
          floorMargin: '0',
          probe: '5',
          maxSpend: '1000'
        })
      ).kind
    ).not.toBe('ok')
  })
})

describe('margin overrides', () => {
  it('stop the app at start-up unless they are a plain decimal above 0 and below 1 with at most 18 places', () => {
    expect(checkedMargin('a', '0.0001')).toBe('0.0001')
    for (const bad of ['-0.1', '1e-7', '0', '0.0000000000000000001', '1', '0.5x']) {
      expect(() => checkedMargin('a', bad)).toThrow()
    }
  })
})
