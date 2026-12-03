import type { PhoneExport, PhoneExportAccount } from '@newframe/schema/phoneExport'
import { HDNodeWallet, computeAddress, concat, encodeBase58, getAddress, getBytes, sha256 } from 'ethers'

/** How many child addresses of an AirGap account key the phone searches for the exported address. */
const AIRGAP_SEARCH = 100

function airgapAddresses(account: Extract<PhoneExportAccount, { type: 'airgap' }>) {
  const hardened = Number(account.originPath.split('/').at(-1)?.replace("'", '')) + 0x80000000
  const payload = concat([
    '0x0488b21e',
    '0x03',
    `0x${account.sourceFingerprint}`,
    `0x${hardened.toString(16).padStart(8, '0')}`,
    `0x${account.chainCode}`,
    `0x${account.publicKey}`
  ])
  const checksum = getBytes(sha256(sha256(payload))).slice(0, 4)
  const node = HDNodeWallet.fromExtendedKey(encodeBase58(concat([payload, checksum]))).deriveChild(0)
  return Array.from({ length: AIRGAP_SEARCH }, (_, index) => node.deriveChild(index).address)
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
