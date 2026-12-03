import { findFlashTypedData, flashObject, parseFlashTypedData } from '@newframe/flash/execution'
import { TypedDataEncoder, type TypedDataField } from 'ethers'

import { currencyInfo, currencyOfToken, tokenFor, type Currency, type Token } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { currencyPrice, usePrices } from '../data/prices.ts'
import { quoteSell, toFlashAsset } from '../data/pricing.ts'
import type { Recipient } from './draft.ts'
import { marginFor } from './margins.ts'
import { solveSpend } from './plan.ts'
import type { Party, Review } from './review.ts'

type Base = { payer: Party; recipient: Recipient; currency: Currency; amount: string; note: string }

const holdingToken = (holding: Holding): Token => ({
  chainId: holding.chainId,
  address: holding.address,
  symbol: holding.symbol,
  decimals: holding.decimals,
  isNative: holding.isNative
})

/** Paying from a held balance: a plain transfer of exactly the typed amount. */
export function transferReview(base: Base, holding: Holding): Review {
  const token = holdingToken(holding)
  return {
    ...base,
    receive: token,
    spend: token,
    spendAmount: base.amount,
    crossNetwork: false,
    floorMargin: 0
  }
}

function orderHash(typedData: unknown) {
  const { domain, types, message } = flashObject(typedData) as {
    domain: Record<string, unknown>
    types: Record<string, TypedDataField[]>
    message: Record<string, unknown>
  }
  const { EIP712Domain: _domain, ...signed } = types
  return TypedDataEncoder.hash(domain, signed, message)
}

/**
 * Paying with another balance: the spend whose quote, less the floorMargin, meets the typed amount. Null when this
 * balance cannot cover it.
 */
export async function conversionReview(
  base: Base,
  holding: Holding,
  deliveryChainId: number
): Promise<Review | null> {
  const receive = tokenFor(base.currency, deliveryChainId)
  const spend = holdingToken(holding)
  const floorMargin = marginFor(spend.symbol, receive.symbol)
  const spendCurrency = currencyOfToken(spend.chainId, spend.address)
  const prices = usePrices.getState().prices
  const spendPrice = holding.usd / holding.balance
  const receivePrice = currencyPrice(prices, base.currency) ?? spendPrice
  const solved = await solveSpend({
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
    estimate: (Number(base.amount) * receivePrice) / spendPrice,
    maxSpend: holding.amount,
    spendPlaces: spendCurrency ? currencyInfo[spendCurrency].places : 6
  })
  if (!solved) {
    return null
  }
  const { quote, flash, request } = solved.quote.result
  // What is signed and submitted is the raw order Flash returned, parsed once and checked as that object.
  const orderTypedData = parseFlashTypedData(
    findFlashTypedData(quote, flash, 'orderTypedDataRaw') ??
      findFlashTypedData(quote, flash, 'orderTypedData')
  )
  return {
    ...base,
    receive,
    spend,
    spendAmount: quote.inputAmount,
    crossNetwork: spend.chainId !== deliveryChainId,
    floorMargin,
    conversion: { quote, flash, request, orderTypedData, orderHash: orderHash(orderTypedData) }
  }
}

/** As on the desktop trade screen: the cost turns red when dollars arriving are more than 1% below dollars spent. */
export function costIsHigh(review: Review) {
  const quote = review.conversion?.quote
  return quote ? Number(quote.outputNotional) < Number(quote.inputNotional) * 0.99 : false
}
