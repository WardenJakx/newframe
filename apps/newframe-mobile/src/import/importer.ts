import {
  openPhoneExport,
  PhoneExportPasswordError,
  type PhoneExport,
  type PhoneExportScrypt
} from '@newframe/schema/phoneExport'
import { scrypt } from 'react-native-quick-crypto'

import { ADDRESS_REFUSED, payableAddress } from '../address.ts'
import { db, type AccountType } from '../db.ts'
import { deleteKey, hasKey, storeKey } from '../keys/keychain.ts'
import { verifyAccounts } from './verify.ts'

/** An import refused for a reason this app words itself; anything else is shown as a plain failure. */
export class ImportRefused extends Error {}

/** The password's one scrypt, in native code: the desktop vault's cost, run in Hermes, would hold the phone for seconds. */
const nativeScrypt: PhoneExportScrypt = (password, salt, { N, r, p }) =>
  new Promise((resolve, reject) =>
    // 128 · r · N bytes of work memory, over the library's 32 MiB default.
    scrypt(password, salt, 32, { N, r, p, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error || !key ? reject(error ?? new Error('scrypt failed')) : resolve(new Uint8Array(key))
    )
  )

export async function openImport(data: string, password: string) {
  let payload: PhoneExport
  try {
    payload = await openPhoneExport(data, password, nativeScrypt)
  } catch (error) {
    // Only a wrong password is worded as one; a fault in the phone's crypto shows as a plain failure.
    if (error instanceof PhoneExportPasswordError) {
      throw new ImportRefused(error.message)
    }
    throw error
  }
  // Every address that enters the app is one it would pay: a bad checksum or the zero address refuses the import.
  if (
    ![...payload.accounts.map((account) => account.address), ...Object.keys(payload.addressBook)].every(
      (address) => payableAddress(address) !== undefined
    )
  ) {
    throw new ImportRefused(ADDRESS_REFUSED)
  }
  try {
    verifyAccounts(payload)
  } catch (error) {
    throw new ImportRefused(error instanceof Error ? error.message : 'Nothing was imported.')
  }
  return payload
}

/** What each account can do on the phone: keys pay; every other account, AirGap included for now, only receives. */
export function capability(type: AccountType) {
  return type === 'hot' ? 'Can send' : 'Receive only'
}

/** All or nothing: keys into the Keychain, then accounts and the address book in one transaction. */
export async function commitImport(payload: PhoneExport) {
  const hot = payload.accounts.filter((account) => account.type === 'hot')
  // A failed import removes only keys it added: an account imported before keeps its key.
  const existing = new Set(
    (
      await Promise.all(
        hot.map(async (account) => ((await hasKey(account.address)) ? account.address : null))
      )
    ).filter((address): address is string => address !== null)
  )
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
    await Promise.allSettled(
      hot.filter((account) => !existing.has(account.address)).map((account) => deleteKey(account.address))
    )
    throw error
  }
}
