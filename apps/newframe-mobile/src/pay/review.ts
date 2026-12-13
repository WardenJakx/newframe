import type { FlashBoundQuoteRequest } from '@newframe/flash/contracts'
import type { FlashQuote } from '@newframe/flash/schemas'

import { currencyInfo, currencyOfToken, tokenIn, type Currency, type Token } from '../currencies.ts'
import { formatExact, formatMoney, formatRate, groupedAddress, shortTokenAmount } from '../format.ts'
import { networkOf } from '../networks.ts'
import { statedTolerance } from './check.ts'
import { marginPercent } from './margins.ts'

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
  /** The price tolerance the order carries, as a fraction (a decimal string). */
  floorMargin: string
  note: string
  conversion?: {
    quote: FlashQuote
    flash: unknown
    request: FlashBoundQuoteRequest
    /** The order exactly as it is signed and submitted. */
    orderTypedData: unknown
    orderHash: string
    /** When Flash quoted it: a review older than two renewals is not paid. */
    quotedAt: number
  }
}

type Base = Pick<Review, 'payer' | 'recipient' | 'currency' | 'amount' | 'note'>

/**
 * Paying from a held balance: a plain transfer of exactly the typed amount. The balance is the currency's own token on
 * its network (`heldBalance`), so the currency is always there.
 */
export function transferReview(base: Base, held: { chainId: number }): Review {
  // A plain transfer never depends on Flash: the token and its decimals are the app's own.
  const token = tokenIn(base.currency, held.chainId)
  return {
    ...base,
    receive: token,
    spend: token,
    spendAmount: base.amount,
    crossNetwork: false,
    floorMargin: '0'
  }
}

const withPlaces = (amount: string, places: number) => {
  const [whole = '0', fraction = ''] = amount.split('.')
  const shown = fraction.padEnd(places, '0')
  // Rupiah and Colombian pesos are written whole: `IDRX 15000`, not `IDRX 15000.`.
  return shown ? `${whole}.${shown}` : whole
}

/** What arrives in what was spent: `€1 = $1.1005`, `Rp10,000 = $0.5430`, `€1 = 0.000412 WETH`. */
function rateText(review: Review) {
  const rate = Number(review.spendAmount) / Number(review.amount)
  const spent = currencyOfToken(review.spend.chainId, review.spend.address)
  return spent
    ? formatRate(review.currency, rate, spent, 4, Math.max(currencyInfo[spent].places, 4))
    : `${formatMoney(1, review.currency, 0)} = ${rate.toPrecision(4)} ${review.spend.symbol}`
}

/**
 * The tolerance sent with the order, and what Flash's own answer states, if anything: the quote, and after paying the
 * order Flash reports.
 */
/** A stated tolerance as a plain percentage, never in exponent form; one too precise to read is shown as stated. */
function percentText(value: string) {
  try {
    return marginPercent(value)
  } catch {
    return value
  }
}

function toleranceText(review: Review, order: unknown) {
  const sent = `${marginPercent(review.floorMargin)}% sent`
  // After paying, what the order states; before, what the quote states. The check refused anything malformed.
  const stated = [
    statedTolerance(order),
    statedTolerance(review.conversion?.flash, review.conversion?.quote)
  ].find((list) => list.length > 0)
  const first = stated?.[0]
  if (!first) {
    return `${sent}\nFlash states none`
  }
  const value = typeof first.value === 'string' || typeof first.value === 'number' ? String(first.value) : '?'
  return first.field === 'maxSlippage'
    ? `${sent}\nFlash states ${percentText(value)}%`
    : `${sent}\nFlash states at least ${value}`
}

/** The Details rows, read only from the review the payload was checked against, and the order once paid. */
export function detailRows(review: Review, order?: unknown) {
  const conversion = review.conversion
  const rows: Array<[string, string]> = [
    [
      'To',
      `${review.recipient.name ? `${review.recipient.name}\n` : ''}${groupedAddress(review.recipient.address)}`
    ],
    ['From', review.payer.name ?? review.payer.address],
    ['Network', networkOf(review.receive.chainId).name],
    ['Pays', `${review.spend.symbol} ${review.spendAmount}`],
    [
      'Receives',
      `${review.receive.symbol} ${withPlaces(review.amount, currencyInfo[review.currency].places)}${conversion ? ' or more' : ''}`
    ]
  ]
  if (conversion) {
    rows.push(
      ['Rate', rateText(review)],
      ['Converted by', 'Flash'],
      ['Price tolerance', toleranceText(review, order)],
      ['Order hash', conversion.orderHash]
    )
  }
  const actions = conversion?.quote.actions
  if (actions?.wrap) {
    rows.push(['Wrap', `Turns your ether into wrapped ether first`])
  }
  if (actions?.approval) {
    rows.push([
      'Approval',
      `Lets Flash spend your ${review.spend.isNative ? 'wrapped ether' : review.spend.symbol}`
    ])
  }
  if (review.crossNetwork) {
    rows.splice(3, 0, ['Paid from', networkOf(review.spend.chainId).name])
  }
  return rows
}

/** The amount spent, in its own currency, or as a token amount: exact, or shortened for a row. */
export function spendText(review: Review, short = false) {
  const currency = currencyOfToken(review.spend.chainId, review.spend.address)
  if (currency) {
    return formatExact(review.spendAmount, currency)
  }
  return `${short ? shortTokenAmount(review.spendAmount) : review.spendAmount} ${review.spend.symbol}`
}

/** `Maya receives`, `They receive`: the title over what a person gets. */
export const receivesTitle = (name: string | undefined) => `${name ?? 'They'} receive${name ? 's' : ''}`

export const receivesLabel = (review: Review) => `${review.conversion ? 'receives at least' : 'receives'}`
