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

/** A decimal amount above zero. */
export const payableAmount = (amount: string) => /^\d+(\.\d+)?$/.test(amount) && Number(amount) > 0
