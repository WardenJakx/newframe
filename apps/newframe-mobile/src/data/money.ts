import { useEffect } from 'react'

import type { Currency } from '../currencies.ts'
import { formatMoney } from '../format.ts'
import type { Holding } from './flash.ts'
import { currencyPrice, holdingsUsd, usePrices } from './prices.ts'
import { priceCurrencies } from './pricing.ts'
import { useSelectedAccount, useYourCurrency } from './queries.ts'

/**
 * Prices these currencies while the screen that shows them is open (the one being paid, a picker's rates): once each
 * across the app, and not while a reading is fresh.
 */
export function usePriced(currencies: readonly Currency[]) {
  const payer = useSelectedAccount()?.address
  const yours = useYourCurrency()
  const key = currencies.join(',')
  useEffect(() => {
    if (payer) {
      void priceCurrencies(payer, [], { yours, wanted: key.split(',') as Currency[] })
    }
  }, [payer, yours, key])
}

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

/** The balance in Your currency: `holdingsUsd`, in Your currency's price. */
export function totalOf(
  side: Pick<ReturnType<typeof useSideValue>, 'fromUsd'>,
  holdings: Holding[] | undefined
) {
  const usd = holdingsUsd(holdings)
  return usd === undefined ? undefined : side.fromUsd(usd)
}
