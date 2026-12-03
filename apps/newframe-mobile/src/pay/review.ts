import type { FlashBoundQuoteRequest } from '@newframe/flash/contracts'
import type { FlashQuote } from '@newframe/flash/schemas'

import { tokenFor, type Currency, type Token } from '../currencies.ts'
import { networkOf } from '../networks.ts'

export type Party = { address: string; name?: string }

/** What the person confirms: everything the signed payload must match. */
export type Review = {
  payer: Party
  recipient: Party & { known: boolean; nameFromCode?: string }
  currency: Currency
  /** The token delivered, and the amount the recipient gets: exactly, or at least for a conversion. */
  receive: Token
  amount: string
  /** The token and amount the payer pays: the cost shown on review. */
  spend: Token
  spendAmount: string
  crossNetwork: boolean
  floorMargin: number
  note: string
  conversion?: {
    quote: FlashQuote
    flash: unknown
    request: FlashBoundQuoteRequest
    /** The order exactly as it is signed and submitted. */
    orderTypedData: unknown
    orderHash: string
  }
}

type Base = Pick<Review, 'payer' | 'recipient' | 'currency' | 'amount' | 'note'>

/** Paying from a held balance: a plain transfer of exactly the typed amount. */
export function transferReview(base: Base, held: { chainId: number }): Review {
  // A plain transfer never depends on Flash: the token and its decimals are the app's own.
  const token = tokenFor(base.currency, held.chainId)
  return {
    ...base,
    receive: token,
    spend: token,
    spendAmount: base.amount,
    crossNetwork: false,
    floorMargin: 0
  }
}

/** The Details rows, read only from the review the payload was checked against. */
export function detailRows(review: Review) {
  const conversion = review.conversion
  const rows: Array<[string, string]> = [
    ['To', `${review.recipient.name ? `${review.recipient.name}\n` : ''}${review.recipient.address}`],
    ['From', review.payer.name ?? review.payer.address],
    ['Network', networkOf(review.receive.chainId).name],
    ['Pays', `${review.spend.symbol} ${review.spendAmount}`],
    ['Receives', `${review.receive.symbol} ${review.amount}${conversion ? ' or more' : ''}`]
  ]
  if (conversion) {
    const rate = Number(review.spendAmount) / Number(review.amount)
    rows.push(
      ['Rate', `1 ${review.receive.symbol} = ${rate.toPrecision(6)} ${review.spend.symbol}`],
      ['Converted by', 'Flash'],
      ['Order hash', conversion.orderHash]
    )
  }
  const actions = conversion?.quote.actions
  if (actions?.wrap) {
    rows.push(['Wrap', `Turns your ether into wrapped ether first`])
  }
  if (actions?.approval) {
    rows.push(['Approval', `Lets Flash spend your ${review.spend.symbol}`])
  }
  if (review.crossNetwork) {
    rows.splice(3, 0, ['Paid from', networkOf(review.spend.chainId).name])
  }
  return rows
}

export const receivesLabel = (review: Review) => `${review.conversion ? 'receives at least' : 'receives'}`
