import { parseUnits } from '@newframe/flash/units'

import { MAX_HEX } from '../../features/transactions/domain/constants.ts'

export { parseUnits }

export const max = BigInt(MAX_HEX)

// parses a hex, decimal or numeric value into a bigint, truncating any fractional part
export function toBigInt(value: string | number | bigint | undefined | null): bigint | undefined {
  return parseUnits(value, 0)
}

// formats an integer scaled by the given number of decimals as a plain decimal
// string with no trailing zeros, e.g. formatUnits(1500000000n, 9) === '1.5'
export function formatUnits(value: bigint, decimals = 0): string {
  const negative = value < 0n
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0')
  const int = digits.slice(0, digits.length - decimals)
  const frac = decimals ? digits.slice(-decimals).replace(/0+$/, '') : ''

  return `${negative ? '-' : ''}${int}${frac ? `.${frac}` : ''}`
}

export function isUnlimited(amount: string) {
  return toBigInt(amount) === max
}
