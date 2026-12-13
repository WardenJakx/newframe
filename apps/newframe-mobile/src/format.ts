import { payableAddress } from './address.ts'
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

/**
 * A rate: so many of one currency in another, for as many units (one, or a power of ten) as show the price, at the
 * other currency's places, to at least `digits` significant digits: `€1 = $1.10`, `Rp10,000 = $0.54` (not `Rp1 =
 * $0.00`), `1 oz = $2,650.00`.
 */
export function formatRate(
  currency: Currency,
  price: number,
  priceCurrency: Currency,
  digits = 2,
  places = currencyInfo[priceCurrency].places
) {
  const units = rateUnits(price, places, digits)
  return `${formatMoney(units, currency, 0)} = ${formatMoney(price * units, priceCurrency, places)}`
}

/** A rate in a token, for enough units that it never reads in exponent form: `Rp10,000 = 0.0001800 WETH`. */
export function tokenRate(currency: Currency, rate: number, symbol: string) {
  // At least 0.0001 of the token: toPrecision writes plain decimals down to 0.000001.
  const units = rateUnits(rate, 4, 1)
  return `${formatMoney(units, currency, 0)} = ${(rate * units).toPrecision(4)} ${symbol}`
}

/** One, or the power of ten of units whose price, at `places`, shows at least `digits` significant digits. */
function rateUnits(price: number, places: number, digits: number) {
  let units = 1
  while (price * units * 10 ** places < 10 ** (digits - 1) && units < 1e12) {
    units *= 10
  }
  return units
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

/** The full address, checksummed, in groups of four on two lines of five groups, as the review and Details show it. */
export function groupedAddress(address: string) {
  const checksummed = payableAddress(address) ?? address
  const groups = [checksummed.slice(0, 6), ...(checksummed.slice(6).match(/.{1,4}/g) ?? [])]
  return `${groups.slice(0, 5).join(' ')}\n${groups.slice(5).join(' ')}`
}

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

/** A token amount to six significant figures, for rows: `1234.57`, `0.00123457`. The exact one is on Details. */
export function shortTokenAmount(amount: string) {
  const value = Number(amount)
  return Number.isFinite(value) ? String(Number(value.toPrecision(6))) : amount
}
