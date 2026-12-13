import { ZeroAddress, getAddress, isAddress } from 'ethers'

/** What every entry point says when an address cannot be paid. */
export const ADDRESS_REFUSED = 'This address is not valid.'
/** What every entry point says when an amount cannot be paid. */
export const AMOUNT_REFUSED = 'This asks for an amount of zero.'

/**
 * An address the app will pay or keep, checksummed: well formed, its checksum right where it has mixed case, and never
 * the zero address. Undefined for anything else, so no caller can throw on it.
 */
export function payableAddress(value: unknown) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value.trim()) || !isAddress(value.trim())) {
    return undefined
  }
  const address = getAddress(value.trim())
  return address === ZeroAddress ? undefined : address
}

/**
 * The one reading of a typed amount: `20.` is 20, `.5` is 0.5, and anything that is not a plain decimal is undefined.
 * Every amount is passed through this before it is shown as final, put on a review, or paid.
 */
export function parseAmount(typed: string) {
  const match = /^(\d*)(?:\.(\d*))?$/.exec(typed.trim()) as [string, string, string | undefined] | null
  if (!match || (match[1] === '' && !match[2])) {
    return undefined
  }
  const whole = match[1].replace(/^0+(?=\d)/, '') || '0'
  // The places typed are kept (`20.00` stays as typed); only a dot with nothing after it goes.
  const fraction = match[2] ?? ''
  return fraction ? `${whole}.${fraction}` : whole
}

/** A decimal amount above zero, as `parseAmount` reads it. */
export const payableAmount = (amount: string) => {
  const parsed = parseAmount(amount)
  return parsed !== undefined && Number(parsed) > 0
}
