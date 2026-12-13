import { findFlashTypedData, parseFlashTypedData } from '@newframe/flash/execution'

import { currencyOfToken, tokenFor, type Currency, type Token } from '../currencies.ts'
import { onChainDecimals } from '../data/decimals.ts'
import type { Holding } from '../data/flash.ts'
import { currencyPrice, usePrices } from '../data/prices.ts'
import { quoteSell, toFlashAsset } from '../data/pricing.ts'
import type { Recipient } from './draft.ts'
import { marginFor, marginPercent } from './margins.ts'
import { solveSpend } from './plan.ts'
import { flashRefusal } from './refusal.ts'
import type { Party, Review } from './review.ts'
import { typedDataHash } from './typedData.ts'

type Base = { payer: Party; recipient: Recipient; currency: Currency; amount: string; note: string }

/**
 * A held token. For the app's currencies its address and decimals come from the app's own config, never from Flash;
 * any other token's decimals are read from its contract on chain, and it is not offered when they cannot be.
 */
async function holdingToken(holding: Holding): Promise<Token> {
  const currency = currencyOfToken(holding.chainId, holding.address)
  const own = currency && tokenFor(currency, holding.chainId)
  if (own) {
    return own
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
  | { kind: 'too-small' }
  | { kind: 'no-route' }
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
  // Never a payment in a currency on a network that does not have it.
  if (!receive) {
    return { kind: 'error', message: 'This currency is not on this network.' }
  }
  let spend: Token
  try {
    spend = await holdingToken(holding)
  } catch {
    return { kind: 'error', message: 'This balance cannot be used to pay.' }
  }
  const floorMargin = marginFor(spend.symbol, receive.symbol, spend.chainId !== deliveryChainId)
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
          slippage: marginPercent(floorMargin)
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
    return flashRefusal(error) ?? { kind: 'error', message: 'Flash did not answer.' }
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
