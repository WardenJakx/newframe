import { toBigInt } from '@newframe/flash/units'

import { MAX_HEX } from '../../features/transactions/domain/constants.ts'

export { formatUnits, parseUnits, toBigInt } from '@newframe/flash/units'

export const max = BigInt(MAX_HEX)

export function isUnlimited(amount: string) {
  return toBigInt(amount) === max
}
