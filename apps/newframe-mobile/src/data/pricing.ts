import { flashAssetId } from '@newframe/flash/assets'
import { flashQuoteRates, quoteReflectsMarketRates } from '@newframe/flash/portfolio'
import type { FlashAsset } from '@newframe/flash/schemas'

import { tokenFor, tokensOf, type Currency, type Token } from '../currencies.ts'
import { flash, type Holding } from './flash.ts'
import { currenciesToQuote, pricedRecently, recordRates } from './prices.ts'

export function toFlashAsset(
  token: Pick<Token, 'chainId' | 'address' | 'symbol' | 'decimals' | 'isNative'>
): FlashAsset {
  return {
    id: flashAssetId(token.chainId, token.address),
    symbol: token.symbol,
    name: token.symbol,
    decimals: token.decimals,
    chainId: token.chainId,
    isNative: token.isNative,
    address: token.address
  }
}

/** A quote that spends `qty` of `spend` for `receive`, delivered to `recipient`. Its legs price both tokens. */
export async function quoteSell({
  payer,
  recipient,
  spend,
  receive,
  qty,
  slippage
}: {
  payer: string
  recipient?: string
  spend: FlashAsset
  receive: FlashAsset
  qty: string
  slippage?: string
}) {
  const request = {
    accountAddress: payer,
    ...(recipient ? { recipientAddress: recipient } : {}),
    targetAsset: spend,
    contraAsset: receive,
    side: 'sell' as const,
    qty,
    orderType: 'market' as const,
    // Approvals go straight to Flash's settlement contract; the phone never signs a Permit2 permit.
    evmUsePermit2: false,
    ...(slippage === undefined ? {} : { slippage })
  }
  const result = await flash.quote(request)
  if (quoteReflectsMarketRates(request)) {
    recordRates(flashQuoteRates(result.quote))
  }
  return { ...result, request }
}

/** Quotes under way, one per currency, shared by every caller: three accounts' reads ask Flash once. */
const quoting = new Map<Currency, Promise<unknown>>()

function priceCurrency(payer: string, currency: Currency) {
  const running = quoting.get(currency)
  if (running) {
    return running
  }
  const token = tokensOf(currency).at(0)
  const dollars = token && tokenFor('USD', token.chainId)
  // Another caller may have priced it while this one waited its turn.
  if (!token || !dollars || pricedRecently(currency)) {
    return Promise.resolve()
  }
  const quote = quoteSell({ payer, spend: toFlashAsset(dollars), receive: toFlashAsset(token), qty: '5' })
    .catch(() => undefined)
    .finally(() => quoting.delete(currency))
  quoting.set(currency, quote)
  return quote
}

/**
 * Flash has no price call: a currency that matters (Your currency first, the balance waits on it; any held, any
 * `wanted`) and that nothing priced in the last minute is priced by a quote for five dollars of it, on the first
 * network that has it.
 */
export async function priceCurrencies(
  payer: string,
  holdings: Holding[],
  { yours, wanted = [] }: { yours?: Currency; wanted?: Currency[] }
) {
  // Flash quotes a spend the account does not hold, so no holding is needed. One at a time: each takes its slot only
  // when the last is done, so a payment's own call never queues behind more than one price quote.
  for (const currency of currenciesToQuote(holdings, { wanted, first: yours })) {
    await priceCurrency(payer, currency)
  }
}
