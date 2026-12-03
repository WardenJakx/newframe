import { openPhoneExport, type PhoneExport, type PhoneExportAccount } from '@newframe/schema/phoneExport'
import { HDNodeWallet, computeAddress, encodeBase58, getAddress, getBytes, sha256, concat } from 'ethers'

import { db, type AccountType } from '../db.ts'
import { deleteKey, storeKey } from '../keys/keychain.ts'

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
function verifyAccounts(payload: PhoneExport) {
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

export async function openImport(data: string, password: string) {
  const payload = await openPhoneExport(data, password)
  verifyAccounts(payload)
  return payload
}

/** What each account can do on the phone. AirGap signing by QR is not built yet, so it receives only for now. */
export function capability(type: AccountType) {
  if (type === 'hot') {
    return 'Can send'
  }
  return type === 'watch' ? 'Receive only' : 'Receive only for now'
}

/** All or nothing: keys into the Keychain, then accounts and the address book in one transaction. */
export async function commitImport(payload: PhoneExport) {
  const hot = payload.accounts.filter((account) => account.type === 'hot')
  try {
    for (const account of hot) {
      await storeKey(account.address, account.privateKey)
    }
    db().withTransactionSync(() => {
      payload.accounts.forEach((account, position) =>
        db().runSync(
          'INSERT OR REPLACE INTO accounts (address, name, type, position) VALUES (?, ?, ?, ?)',
          account.address.toLowerCase(),
          account.name,
          account.type,
          position
        )
      )
      for (const [address, name] of Object.entries(payload.addressBook)) {
        db().runSync(
          'INSERT INTO people (address, name, currency, chainId) VALUES (?, ?, NULL, NULL) ON CONFLICT(address) DO UPDATE SET name = excluded.name',
          address,
          name
        )
      }
    })
  } catch (error) {
    await Promise.allSettled(hot.map((account) => deleteKey(account.address)))
    throw error
  }
}
