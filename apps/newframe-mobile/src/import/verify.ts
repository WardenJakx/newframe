import type { PhoneExport, PhoneExportAccount } from '@newframe/schema/phoneExport'
import { HDKey } from '@scure/bip32'
import { computeAddress, getAddress, getBytes, hexlify } from 'ethers'

/**
 * The addresses of an AirGap account key, derived as the desktop's deriveAirGapAddresses does: the same library call
 * on the exported public key and chain code, branch 0, then the first hundred children.
 */
function airgapAddresses(account: Extract<PhoneExportAccount, { type: 'airgap' }>) {
  const branch = new HDKey({
    publicKey: getBytes(`0x${account.publicKey}`),
    chainCode: getBytes(`0x${account.chainCode}`)
  }).deriveChild(0)
  return Array.from({ length: 100 }, (_, index) => {
    const child = branch.derive(`m/${index}`)
    if (!child.publicKey) {
      throw new Error('The AirGap key could not be read. Nothing was imported.')
    }
    return computeAddress(hexlify(child.publicKey))
  })
}

/** Every address is derived again on this phone; one mismatch refuses the whole import. */
export function verifyAccounts(payload: PhoneExport) {
  for (const account of payload.accounts) {
    const expected = getAddress(account.address.toLowerCase())
    if (account.type === 'hot' && computeAddress(account.privateKey) !== expected) {
      throw new Error(`${account.name}: the key does not match its address. Nothing was imported.`)
    }
    if (account.type === 'airgap' && !airgapAddresses(account).includes(expected)) {
      throw new Error(`${account.name}: the AirGap key does not match its address. Nothing was imported.`)
    }
  }
}
