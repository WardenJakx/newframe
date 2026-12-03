import { describe, expect, it } from 'bun:test'
import path from 'node:path'

import { findFlashTypedData, parseFlashTypedData } from '@newframe/flash/execution'
import type { FlashQuote } from '@newframe/flash/schemas'

import { currencyOfToken, tokenFor, type Currency, type Token } from '../currencies.ts'
import { checkConversion } from './check.ts'
import { costIsHigh } from './cost.ts'
import { marginFor } from './margins.ts'
import { detailRows, type Review } from './review.ts'
import { typedDataHash } from './typedData.ts'

// Flash's own answers, saved from read-only quotes on 3 December 2026 for the dummy payer and recipient below and
// trimmed to what the phone reads. The phone's checks are pinned to them: a real answer must pass.
const payer = '0x1111111111111111111111111111111111111234'
const recipient = '0x2222222222222222222222222222222222225678'

type Saved = { quote: FlashQuote; flash: unknown }
const load = async (name: string) =>
  (await Bun.file(path.join(import.meta.dirname, 'fixtures', name)).json()) as Saved

/** The review the app builds for a saved answer: its own tokens, the quote's spend, the typed amount it meets. */
function reviewOf({ quote, flash }: Saved, currency: Currency, amount: string): Review {
  const spentCurrency = currencyOfToken(quote.spentAsset.chainId, quote.spentAsset.address)
  if (!spentCurrency) {
    throw new Error('a saved answer spends one of the five currencies')
  }
  const spend: Token = tokenFor(spentCurrency, quote.spentAsset.chainId)
  const receive = tokenFor(currency, quote.receiveAsset.chainId)
  const crossNetwork = spend.chainId !== receive.chainId
  const orderTypedData = parseFlashTypedData(
    findFlashTypedData(quote, flash, 'orderTypedDataRaw') ??
      findFlashTypedData(quote, flash, 'orderTypedData')
  )
  return {
    payer: { address: payer },
    recipient: { address: recipient, known: false },
    currency,
    receive,
    amount,
    spend,
    spendAmount: quote.inputAmount,
    crossNetwork,
    floorMargin: marginFor(spend.symbol, receive.symbol, crossNetwork),
    note: '',
    conversion: {
      quote,
      flash,
      request: {} as never,
      orderTypedData,
      orderHash: typedDataHash(orderTypedData),
      quotedAt: 0
    }
  }
}

/** Just before the order's own deadline. */
const before = (review: Review) => {
  const typed = review.conversion?.orderTypedData as { message: { deadline: string } } | undefined
  return Number(typed?.message.deadline) * 1000 - 60_000
}

describe('the phone’s checks on Flash’s real answers', () => {
  it.each([
    ['USDC to EURC on Base, with an approval', 'flash-base-usdc-eurc.json', 'EUR', '1.00'],
    ['USDC to EURC on Ethereum, with an approval', 'flash-ethereum-usdc-eurc.json', 'EUR', '25.00'],
    ['ether to USDC on Base, wrapped first', 'flash-base-eth-usdc-wrap.json', 'USD', '1.09'],
    ['USDC on Base to USDC on Ethereum', 'flash-base-usdc-to-ethereum-usdc.json', 'USD', '23.91']
  ] as const)('passes %s', async (_case, file, currency, amount) => {
    const review = reviewOf(await load(file), currency, amount)
    expect(() => checkConversion(review, before(review))).not.toThrow()
    // Flash states no tolerance on any of them; Details says so.
    expect(Object.fromEntries(detailRows(review))['Price tolerance']).toMatch(/Flash states none$/)
  })

  it('still refuses a real answer for a recipient, amount or contract other than the review’s', async () => {
    const saved = await load('flash-base-usdc-eurc.json')
    const review = reviewOf(saved, 'EUR', '1.00')
    const at = before(review)
    expect(() => checkConversion({ ...review, recipient: { address: payer, known: false } }, at)).toThrow()
    expect(() => checkConversion({ ...review, amount: '1.01' }, at)).toThrow()
    expect(() => checkConversion({ ...review, spendAmount: '1.3' }, at)).toThrow()
    expect(() => checkConversion(review, at + 2 * 60_000)).toThrow()
  })

  it('shows the cost in red when the dollars arriving are more than 1% below the dollars spent', async () => {
    // €1 on Base: 1.260618 USDC spent for euros worth 1.081054 dollars, 14% below.
    expect(costIsHigh(reviewOf(await load('flash-base-usdc-eurc.json'), 'EUR', '1.00'))).toBe(true)
  })
})
