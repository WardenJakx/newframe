import type { Currency } from '../currencies.ts'
import { formatMoney } from '../format.ts'
import type { Holding } from './flash.ts'
import { currencyPrice, usePrices } from './prices.ts'
import { useYourCurrency } from './queries.ts'

/** Side values: dollars divided by the dollar price of Your currency. */
export function useSideValue() {
  const yours = useYourCurrency()
  const prices = usePrices((state) => state.prices)
  const price = currencyPrice(prices, yours)
  return {
    currency: yours,
    prices,
    fromUsd: (usd: number) => (price ? usd / price : undefined),
    format: (usd: number) => (price ? formatMoney(usd / price, yours) : '—'),
    /** An amount in one currency, as dollars, when its price is known. */
    toUsd: (amount: number, currency: Currency) => {
      const unit = currencyPrice(prices, currency)
      return unit ? amount * unit : undefined
    }
  }
}

/**
 * The balance in Your currency: every holding's dollar value summed, as the desktop totals a portfolio. Unknown until
 * Flash answers, when nothing held has a price, or while Your currency has none.
 */
export function totalOf(
  side: Pick<ReturnType<typeof useSideValue>, 'fromUsd'>,
  holdings: Holding[] | undefined
) {
  if (!holdings || (holdings.length > 0 && !holdings.some((holding) => holding.hasPrice))) {
    return undefined
  }
  return side.fromUsd(holdings.reduce((sum, holding) => sum + holding.usd, 0))
}
