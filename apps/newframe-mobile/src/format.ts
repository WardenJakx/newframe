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

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** An exact decimal amount in a currency, with every place it takes: `$22.017615`, `₿0.00083791`. */
export function formatExact(amount: string, currency: Currency) {
  const { sign, suffix, places } = currencyInfo[currency]
  const [whole, fraction = ''] = amount.replace(/^-/, '').split('.')
  const shown = fraction.replace(/0+$/, '').padEnd(places, '0')
  const grouped = group(whole || '0')
  return `${amount.startsWith('-') ? '-' : ''}${sign}${grouped}${shown ? `.${shown}` : ''}${suffix}`
}

/** A typed amount as typed, with thousands separators: `1,250.5`. */
export function groupTyped(amount: string) {
  const dot = amount.indexOf('.')
  const grouped = group((dot < 0 ? amount : amount.slice(0, dot)) || '0')
  return dot < 0 ? grouped : `${grouped}${amount.slice(dot)}`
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

/** `2 hours ago`, `Yesterday`, `Nov 1`. */
export function relativeTime(time: number, now = Date.now()) {
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) {
    return 'Just now'
  }
  if (minutes < 60) {
    return `${minutes} min ago`
  }
  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60)
    return `${hours} hour${hours === 1 ? '' : 's'} ago`
  }
  return minutes < 48 * 60 ? 'Yesterday' : relativeDay(time, now)
}
