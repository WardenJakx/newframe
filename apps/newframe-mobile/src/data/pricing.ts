import { flashAssetId } from '@newframe/flash/assets'
import type { FlashAsset, FlashQuote } from '@newframe/flash/schemas'

import { tokenFor, tokenKey, type Token } from '../currencies.ts'
import { flash, type Holding } from './flash.ts'
import { currencyPrice, recordPrice, unpricedCurrencies, usePrices } from './prices.ts'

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

/** Every quote prices both of its sides. */
function recordQuotePrices(quote: FlashQuote) {
  recordPrice(
    tokenKey(quote.spentAsset.chainId, quote.spentAsset.address),
    Number(quote.inputNotional) / Number(quote.inputAmount)
  )
  recordPrice(
    tokenKey(quote.receiveAsset.chainId, quote.receiveAsset.address),
    Number(quote.outputNotional) / Number(quote.outputAmount)
  )
}

/** A quote that spends `qty` of `spend` for `receive`, delivered to `recipient`. */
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
    ...(slippage === undefined ? {} : { slippage })
  }
  const result = await flash.quote(request)
  recordQuotePrices(result.quote)
  return { ...result, request }
}

/** Flash has no price call: a currency the payer does not hold is priced by one small quote from the largest balance. */
export async function priceUnheldCurrencies(payer: string, holdings: Holding[]) {
  const largest = holdings.reduce<Holding | undefined>(
    (best, holding) => (best && best.usd >= holding.usd ? best : holding),
    undefined
  )
  if (!largest) {
    return
  }
  const price = largest.usd / largest.balance
  const qty = Math.min(largest.balance, 5 / price).toFixed(Math.min(largest.decimals, 8))
  await Promise.allSettled(
    unpricedCurrencies(usePrices.getState().prices).map(async (currency) => {
      const receive = tokenFor(currency, largest.chainId)
      if (receive.address !== largest.address && !currencyPrice(usePrices.getState().prices, currency)) {
        await quoteSell({ payer, spend: toFlashAsset(largest), receive: toFlashAsset(receive), qty })
      }
    })
  )
}
