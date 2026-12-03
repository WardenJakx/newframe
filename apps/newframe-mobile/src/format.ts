import { currencyInfo, type Currency } from './currencies.ts'

/** `$4,325.12`, `€20.00`, `₿0.00084`, `0.0056 oz`. */
export function formatMoney(value: number, currency: Currency, places = currencyInfo[currency].places) {
  const { sign, suffix } = currencyInfo[currency]
  const number = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: places,
    maximumFractionDigits: places
  }).format(Math.abs(value))
  return `${value < 0 ? '-' : ''}${sign}${number}${suffix}`
}

/** The big amount: whole part and fraction drawn apart, as `$4,325` `.12`. */
export function splitMoney(value: number, currency: Currency) {
  const text = formatMoney(value, currency)
  const dot = text.lastIndexOf('.')
  return dot < 0 ? { whole: text, fraction: '' } : { whole: text.slice(0, dot), fraction: text.slice(dot) }
}

export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`

/** The full address in groups of four, as the review shows it. */
export const groupedAddress = (address: string) =>
  [address.slice(0, 6), ...(address.slice(6).match(/.{1,4}/g) ?? [])].join(' ')

export function relativeDay(time: number, now = Date.now()) {
  const date = new Date(time)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) {
    return 'Today'
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
