import {
  phoneExportFrames,
  sealPhoneExport,
  type PhoneExportAccount,
  type VaultLock
} from '@newframe/schema/phoneExport'
import { getAddress } from 'ethers'

import { accountDisplayType } from '../../../features/accounts/domain/accountDisplayType.ts'
import type { AirGapPublicAccount } from '../../../platform/signing/domain/airgap.ts'
import type { PasswordConfirmation } from '../../contracts/operations.ts'
import { exportProtectedPrivateKeys, lockedRefusal, SecretExportError, type SecretPorts } from './secrets.ts'

type PhoneAccount = {
  address: string
  created: string
  signer: string
  profileId: string
  name: string
  lastSignerType: string
  safe?: Record<string, unknown>
}
/** What only Move to phone needs beside the secret ports: the unlocked vault key and its lock, asked after a confirmation. */
export interface PhoneExportVaultPort {
  phoneExportVault(): { key: string; lock: VaultLock }
}

interface PhoneExportPorts extends SecretPorts, PhoneExportVaultPort {
  snapshot(): {
    currentProfile: string
    appLock: { locked: boolean }
    accounts: Record<string, PhoneAccount | undefined>
    addressBook: Record<string, Record<string, string> | undefined>
    airgap: Record<string, AirGapPublicAccount | undefined>
  }
}

/** A refusal the person can act on; its message names the account. */
export class PhoneExportError extends Error {}

const receiveOnlyTypes = {
  address: 'watch',
  safe: 'safe',
  ledger: 'ledger',
  trezor: 'trezor',
  lattice: 'gridplus'
} as const

const phoneType = (account: PhoneAccount): PhoneExportAccount['type'] => {
  const type = accountDisplayType(account).toLowerCase()
  if (type === 'ring' || type === 'seed') {
    return 'hot'
  }
  if (type === 'airgap') {
    return 'airgap'
  }
  if (Object.hasOwn(receiveOnlyTypes, type)) {
    return receiveOnlyTypes[type as keyof typeof receiveOnlyTypes]
  }
  throw new PhoneExportError(`${account.name} cannot move to a phone.`)
}

function airgapAccount(account: PhoneAccount, record: AirGapPublicAccount | undefined) {
  if (!record) {
    throw new PhoneExportError(`${account.name} cannot move: reconnect its AirGap device first.`)
  }
  const { publicKey, chainCode, originPath, sourceFingerprint } = record
  return { publicKey, chainCode, originPath, sourceFingerprint }
}

/**
 * Builds the Move to phone code: the chosen accounts of the active profile and its address book, approved by Touch ID
 * or the Newframe password, sealed with the vault key beside the vault's lock, as fountain-coded `ur:bytes` frames.
 * The phone opens it with the password.
 */
export async function exportForPhone(
  accountIds: string[],
  confirmation: PasswordConfirmation,
  ports: PhoneExportPorts
) {
  const before = ports.snapshot()
  if (new Set(accountIds).size !== accountIds.length) {
    throw new PhoneExportError('An account was chosen twice.')
  }
  const accounts = accountIds.map((accountId) => before.accounts[accountId])
  if (accounts.some((account) => !account)) {
    return undefined
  }
  const outside = (accounts as PhoneAccount[]).find((account) => account.profileId !== before.currentProfile)
  if (before.appLock.locked) {
    throw new Error(lockedRefusal)
  }
  if (outside) {
    throw new PhoneExportError(`${outside.name} is not in the active profile.`)
  }
  const chosen = (accounts as PhoneAccount[]).map((account, index) => {
    const type = phoneType(account)
    const address = getAddress(account.address.toLowerCase())
    const airgap = type === 'airgap' ? airgapAccount(account, before.airgap[account.signer]) : undefined
    return { account, accountId: accountIds[index], address, airgap, type }
  })
  const hot = chosen.filter(({ type }) => type === 'hot')
  let keys: string[] | undefined
  try {
    keys = await exportProtectedPrivateKeys(
      hot.map(({ accountId }) => accountId),
      confirmation,
      ports,
      'move accounts to your phone'
    )
  } catch (error) {
    if (error instanceof SecretExportError) {
      throw new PhoneExportError(`Could not export the key for ${before.accounts[error.accountId]?.name}.`, {
        cause: error
      })
    }
    throw error
  }
  if (!keys) {
    return undefined
  }
  const exported = chosen.map(({ account, accountId, address, airgap, type }): PhoneExportAccount => {
    const name = account.name
    if (type === 'hot') {
      const key = keys[hot.findIndex((entry) => entry.accountId === accountId)]
      return { type, address, name, privateKey: `0x${key.replace(/^0x/, '').toLowerCase()}` }
    }
    if (airgap) {
      return { type: 'airgap', address, name, ...airgap }
    }
    return { type: type as Exclude<PhoneExportAccount['type'], 'hot' | 'airgap'>, address, name }
  })
  const addressBook = Object.fromEntries(
    Object.entries(before.addressBook[before.currentProfile] ?? {}).flatMap(([address, name]) =>
      /^0x[0-9a-f]{40}$/i.test(address) ? [[address.toLowerCase(), name]] : []
    )
  )
  const sealed = await sealPhoneExport(
    { version: 1, accounts: exported, addressBook },
    ports.phoneExportVault()
  )
  if (ports.snapshot().appLock.locked) {
    throw new Error('Newframe locked during the export.')
  }
  return phoneExportFrames(sealed)
}
