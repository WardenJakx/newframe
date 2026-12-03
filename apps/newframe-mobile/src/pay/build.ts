import { findFlashTypedData, parseFlashTypedData } from '@newframe/flash/execution'

import { currencyOfToken, tokenFor, type Currency, type Token } from '../currencies.ts'
import { onChainDecimals } from '../data/decimals.ts'
import type { Holding } from '../data/flash.ts'
import { currencyPrice, usePrices } from '../data/prices.ts'
import { quoteSell, toFlashAsset } from '../data/pricing.ts'
import type { Recipient } from './draft.ts'
import { marginFor } from './margins.ts'
import { solveSpend } from './plan.ts'
import type { Party, Review } from './review.ts'
import { typedDataHash } from './typedData.ts'

type Base = { payer: Party; recipient: Recipient; currency: Currency; amount: string; note: string }

/**
 * A held token. For the five currencies its address and decimals come from the app's own config, never from Flash;
 * any other token's decimals are read from its contract on chain, and it is not offered when they cannot be.
 */
async function holdingToken(holding: Holding): Promise<Token> {
  const currency = currencyOfToken(holding.chainId, holding.address)
  if (currency) {
    return tokenFor(currency, holding.chainId)
  }
  return {
    chainId: holding.chainId,
    address: holding.address,
    symbol: holding.symbol,
    decimals: await onChainDecimals(holding.chainId, holding.address),
    isNative: holding.isNative
  }
}

/** The balance as an amount of the token, cut (never rounded up) to its decimals. */
function spendable(amount: string, decimals: number) {
  const [whole = '0', fraction = ''] = amount.split('.')
  return fraction.slice(0, decimals) ? `${whole}.${fraction.slice(0, decimals)}` : whole
}

export type ConversionResult =
  | { kind: 'ok'; review: Review }
  | { kind: 'not-enough' }
  | { kind: 'no-converge' }
  | { kind: 'error'; message: string }

/** A first spend to quote: the typed amount at known prices, else ten dollars' worth; never more than is held. */
function probeSpend(base: Base, holding: Holding, decimals: number) {
  const spendPrice = holding.usd / holding.balance
  const receivePrice = currencyPrice(usePrices.getState().prices, base.currency)
  const units = receivePrice ? (Number(base.amount) * receivePrice) / spendPrice : 10 / spendPrice
  return Math.min(units, holding.balance).toFixed(Math.min(decimals, 12))
}

/** Paying with another balance: the smallest spend whose quote, less the margin, meets the typed amount. */
export async function conversionReview(
  base: Base,
  holding: Holding,
  deliveryChainId: number
): Promise<ConversionResult> {
  const receive = tokenFor(base.currency, deliveryChainId)
  let spend: Token
  try {
    spend = await holdingToken(holding)
  } catch {
    return { kind: 'error', message: 'This balance cannot be used to pay.' }
  }
  const floorMargin = marginFor(spend.symbol, receive.symbol)
  let solved
  try {
    solved = await solveSpend({
      quoteAt: async (qty) => {
        const result = await quoteSell({
          payer: base.payer.address,
          recipient: base.recipient.address,
          spend: toFlashAsset(spend),
          receive: toFlashAsset(receive),
          qty,
          slippage: String(floorMargin * 100)
        })
        return { outputAmount: result.quote.outputAmount, result }
      },
      amount: base.amount,
      receiveDecimals: receive.decimals,
      spendDecimals: spend.decimals,
      floorMargin,
      probe: probeSpend(base, holding, spend.decimals),
      maxSpend: spendable(holding.amount, spend.decimals)
    })
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : 'Flash did not answer.' }
  }
  if (solved.kind !== 'ok') {
    return solved
  }
  const { quote, flash, request } = solved.quote.result
  // What is signed and submitted is the raw order Flash returned, parsed once and checked as that object.
  const orderTypedData = parseFlashTypedData(
    findFlashTypedData(quote, flash, 'orderTypedDataRaw') ??
      findFlashTypedData(quote, flash, 'orderTypedData')
  )
  return {
    kind: 'ok',
    review: {
      ...base,
      receive,
      spend,
      spendAmount: quote.inputAmount,
      crossNetwork: spend.chainId !== deliveryChainId,
      floorMargin,
      conversion: {
        quote,
        flash,
        request,
        orderTypedData,
        orderHash: typedDataHash(orderTypedData),
        quotedAt: Date.now()
      }
    }
  }
}

/** As on the desktop trade screen: the cost turns red when dollars arriving are more than 1% below dollars spent. */
export function costIsHigh(review: Review) {
  const quote = review.conversion?.quote
  if (!quote) {
    return false
  }
  const spent = Number(quote.inputNotional)
  const arriving = Number(quote.outputNotional)
  // With no dollar values to compare, warn rather than stay quiet.
  return !(spent > 0 && arriving > 0) || arriving < spent * 0.99
}
