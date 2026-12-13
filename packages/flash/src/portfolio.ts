import type { createFlashApi } from './api.ts'
import { getFlashChainSlug } from './chains.ts'
import {
  FLASH_MARKET_ORDER_TYPE,
  FLASH_NATIVE_ETH_TOKEN_ADDRESS,
  FLASH_TWAP_ORDER_TYPE
} from './constants.ts'
import type { FlashBoundQuoteRequest } from './contracts.ts'
import type { FlashQuote } from './schemas.ts'
import { parseUnits } from './units.ts'
import type { FlashTokenBalance } from './wire.ts'

/** A token's dollar price as Flash last stated it. Addresses are lowercase; a native coin is Flash's 0xeeee…. */
export interface FlashAssetRate {
  chainId: number
  address: string
  usdRate: number
  /** 24-hour change, as a percentage. */
  change24hr?: number
}

/** One positive balance Flash reported on a requested chain. */
export interface FlashHolding {
  chainId: number
  /** Lowercase; a native coin is Flash's 0xeeee…. */
  address: string
  isNative: boolean
  symbol: string
  decimals: number
  imageUrl: string
  /** The balance as Flash wrote it, and in base units. */
  balance: string
  quantity: bigint
  /** Absent when Flash gave no usable notional. */
  rate?: FlashAssetRate
}

const isEvmAddress = (address: string) => /^0x[a-f0-9]{40}$/.test(address)
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

function rowAddress(row: FlashTokenBalance) {
  if (row.isNative) {
    return FLASH_NATIVE_ETH_TOKEN_ADDRESS
  }
  const address = row.address.toLowerCase()
  return isEvmAddress(address) && address !== ZERO_ADDRESS ? address : undefined
}

function rowRate(row: FlashTokenBalance, chainId: number, address: string): FlashAssetRate | undefined {
  const usdRate = Number(row.notional) / Number(row.balance)
  if (!Number.isFinite(usdRate) || usdRate <= 0) {
    return undefined
  }
  // Flash reports 24h change as a fraction.
  const change24hr = row.priceChange24h === null ? NaN : Number(row.priceChange24h) * 100
  return { chainId, address, usdRate, ...(Number.isFinite(change24hr) ? { change24hr } : {}) }
}

/** Flash's balance rows on the given chains: positive balances with a usable address, each priced when Flash priced it. */
export function flashHoldings(rows: FlashTokenBalance[], chainIds: number[]): FlashHolding[] {
  const chainIdsBySlug = new Map(chainIds.map((chainId) => [getFlashChainSlug(chainId), chainId]))
  chainIdsBySlug.delete('')
  return rows.flatMap((row) => {
    const chainId = chainIdsBySlug.get(row.chain)
    const address = rowAddress(row)
    const quantity = parseUnits(row.balance, row.tokenDecimals)
    if (!chainId || !address || quantity === undefined || quantity <= 0n) {
      return []
    }
    const rate = rowRate(row, chainId, address)
    return [
      {
        chainId,
        address,
        isNative: row.isNative,
        symbol: row.symbol,
        decimals: row.tokenDecimals,
        imageUrl: row.imageUrl,
        balance: row.balance,
        quantity,
        ...(rate ? { rate } : {})
      }
    ]
  })
}

/** One read of an account's portfolio from Flash, on the given chains. No request when Flash serves none of them. */
export async function loadFlashHoldings(
  api: Pick<ReturnType<typeof createFlashApi>, 'balances'>,
  address: string,
  chainIds: number[]
) {
  if (!chainIds.some((chainId) => getFlashChainSlug(chainId))) {
    return []
  }
  const { balances } = await api.balances(address)
  return flashHoldings(balances, chainIds)
}

/** Flash prices limit and trigger quotes at the requested price, so only unpriced orders reflect market rates. */
export function quoteReflectsMarketRates(
  request: Pick<FlashBoundQuoteRequest, 'orderType' | 'limitNotionalPrice'>
) {
  const orderType = request.orderType ?? FLASH_MARKET_ORDER_TYPE
  return (
    orderType === FLASH_MARKET_ORDER_TYPE ||
    (orderType === FLASH_TWAP_ORDER_TYPE && !String(request.limitNotionalPrice ?? '').trim())
  )
}

/** Every market quote prices both of its legs: each leg's notional over its amount. */
export function flashQuoteRates(quote: FlashQuote): FlashAssetRate[] {
  const legs = [
    { amount: quote.inputAmount, asset: quote.spentAsset, notional: quote.inputNotional },
    { amount: quote.outputAmount, asset: quote.receiveAsset, notional: quote.outputNotional }
  ]
  return legs.flatMap(({ amount, asset, notional }) => {
    const amountNumber = Number(amount)
    const notionalNumber = Number(notional)
    const usdRate = notionalNumber / amountNumber
    if (
      !Number.isFinite(amountNumber) ||
      amountNumber <= 0 ||
      !Number.isFinite(notionalNumber) ||
      notionalNumber <= 0 ||
      !Number.isFinite(usdRate) ||
      usdRate <= 0
    ) {
      return []
    }
    const address = typeof asset.address === 'string' ? asset.address.trim().toLowerCase() : ''
    return [{ chainId: asset.chainId, address, usdRate }]
  })
}

type Valued = { totalValue: number; hasPrice?: boolean }

/** A priced balance worth less than a cent. */
export const isLowValue = (balance: Valued) =>
  balance.hasPrice !== false && Math.floor(balance.totalValue * 100) / 100 === 0

const IMPORTANCE_THRESHOLD = 0.01

/**
 * How a portfolio is shown: balances above 1% of its total first; those at or below it, and those worth less than a
 * cent, each folded into a group of their own.
 */
export function portfolioGroups<T extends Valued>(balances: T[]) {
  const total = balances.reduce((sum, balance) => sum + balance.totalValue, 0)
  const cutoff = total * IMPORTANCE_THRESHOLD
  const visible = balances.filter((balance) => !isLowValue(balance))
  const important = total ? visible.filter((balance) => balance.totalValue > cutoff) : visible
  const secondary = total ? visible.filter((balance) => balance.totalValue <= cutoff) : []
  return {
    dust: balances.filter(isLowValue),
    important,
    secondary,
    secondaryValue: secondary.reduce((sum, balance) => sum + balance.totalValue, 0)
  }
}
