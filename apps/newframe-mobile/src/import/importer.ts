import { openPhoneExport, type PhoneExport } from '@newframe/schema/phoneExport'

import { db, type AccountType } from '../db.ts'
import { deleteKey, hasKey, storeKey } from '../keys/keychain.ts'
import { verifyAccounts } from './verify.ts'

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
  return type === 'airgap' ? 'Receive only for now' : 'Receive only'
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
