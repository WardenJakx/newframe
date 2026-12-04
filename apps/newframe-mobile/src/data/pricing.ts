import { flashAssetId } from '@newframe/flash/assets'
import { flashQuoteRates, quoteReflectsMarketRates } from '@newframe/flash/portfolio'
import type { FlashAsset } from '@newframe/flash/schemas'

import { tokenFor, type Token } from '../currencies.ts'
import { networks } from '../networks.ts'
import { flash } from './flash.ts'
import { recordRates, unpricedCurrencies, usePrices } from './prices.ts'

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

/**
 * Flash has no price call: a currency no balance priced is priced by a quote for five dollars of it. Flash quotes
 * a spend the account does not hold, so no holding is needed.
 */
export async function priceUnpricedCurrencies(payer: string) {
  const chainId = networks[0].chainId
  const dollars = tokenFor('USD', chainId)
  await Promise.allSettled(
    unpricedCurrencies(usePrices.getState().prices).map((currency) =>
      quoteSell({
        payer,
        spend: toFlashAsset(dollars),
        receive: toFlashAsset(tokenFor(currency, chainId)),
        qty: '5'
      })
    )
  )
}
