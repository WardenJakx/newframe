import { sealPhoneExport, type PhoneExportAccount } from '@newframe/schema/phoneExport'
import { UR, UREncoder } from '@ngraveio/bc-ur'
import { getAddress } from 'ethers'

import { accountDisplayType } from '../../../features/accounts/domain/accountDisplayType.ts'
import { exportProtectedPrivateKeys, type SecretPorts } from './secrets.ts'

type PhoneAccount = {
  address: string
  created: string
  signer: string
  profileId: string
  name: string
  lastSignerType: string
  safe?: Record<string, unknown>
}
interface PhoneExportPorts extends SecretPorts {
  snapshot(): {
    currentProfile: string
    appLock: { locked: boolean }
    accounts: Record<string, PhoneAccount | undefined>
    addressBook: Record<string, Record<string, string> | undefined>
  }
}

const receiveOnlyTypes = {
  address: 'watch',
  safe: 'safe',
  ledger: 'ledger',
  trezor: 'trezor',
  lattice: 'lattice',
  airgap: 'airgap'
} as const

const phoneType = (account: PhoneAccount): PhoneExportAccount['type'] => {
  const type = accountDisplayType(account).toLowerCase()
  if (type === 'ring' || type === 'seed') {
    return 'hot'
  }
  if (Object.hasOwn(receiveOnlyTypes, type)) {
    return receiveOnlyTypes[type as keyof typeof receiveOnlyTypes]
  }
  throw new Error(`Accounts of type ${type || 'unknown'} cannot move to a phone.`)
}

/**
 * Builds the Move to phone code: the chosen accounts of the active profile and its address book,
 * encrypted with the confirmed Newframe password, as fountain-coded `ur:bytes` frames.
 */
export async function exportForPhone(accountIds: string[], password: string, ports: PhoneExportPorts) {
  const before = ports.snapshot()
  const accounts = accountIds.map((accountId) => before.accounts[accountId])
  if (accounts.some((account) => !account)) {
    return undefined
  }
  const chosen = (accounts as PhoneAccount[]).map((account, index) => ({
    account,
    accountId: accountIds[index],
    type: phoneType(account)
  }))
  const hot = chosen.filter(({ type }) => type === 'hot')
  const keys = await exportProtectedPrivateKeys(
    hot.map(({ accountId }) => accountId),
    { method: 'password', password },
    ports
  )
  if (!keys) {
    return undefined
  }
  const exported = chosen.map(({ account, type }): PhoneExportAccount => {
    const address = getAddress(account.address.toLowerCase())
    if (type !== 'hot') {
      return { type, address, name: account.name }
    }
    const privateKey = `0x${keys[hot.findIndex((entry) => entry.account === account)].replace(/^0x/, '').toLowerCase()}`
    return { type, address, name: account.name, privateKey }
  })
  const sealed = await sealPhoneExport(
    { version: 1, accounts: exported, addressBook: before.addressBook[before.currentProfile] ?? {} },
    password
  )
  if (ports.snapshot().appLock.locked) {
    throw new Error('Newframe locked during the export.')
  }
  const encoder = new UREncoder(new UR(Buffer.from(sealed), 'bytes'), 200)
  return Array.from({ length: encoder.fragmentsLength * 2 }, () => encoder.nextPart())
}
