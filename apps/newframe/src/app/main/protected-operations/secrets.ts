import type { VaultLock } from '@newframe/schema/phoneExport'

import type { PasswordConfirmation } from '../../contracts/operations.ts'

type SecretAccount = { address: string; created: string; signer: string; profileId: string }
export interface SecretPorts {
  exportSecret(address: string): Promise<{ type: string; value: string }>
  /** `reason` completes the Touch ID prompt: “Newframe is trying to …”. */
  confirmPassword(confirmation: PasswordConfirmation, reason?: string): Promise<void>
  hasPassword(): boolean
  /** The unlocked vault key and its lock; asked only after a confirmation. */
  phoneExportVault(): { key: string; lock: VaultLock }
}
interface SecretExportPorts extends SecretPorts {
  snapshot(): {
    currentProfile: string
    appLock: { locked: boolean }
    accounts: Record<string, SecretAccount | undefined>
  }
}

export const lockedRefusal = 'Unlock the active profile before exporting a private key.'

export class PasswordConfirmationError extends Error {}
/** No Newframe password exists yet: it is created with the first account that has a key. */
export class NoPasswordError extends Error {}
export class SecretExportError extends Error {
  constructor(
    readonly accountId: string,
    options?: ErrorOptions
  ) {
    super('Could not export a private key.', options)
  }
}

/** Reveals the private keys of accounts in the unlocked active profile, only after password confirmation. */
export async function exportProtectedPrivateKeys(
  accountIds: string[],
  confirmation: PasswordConfirmation,
  ports: SecretExportPorts,
  reason?: string
) {
  const before = ports.snapshot()
  const accounts = accountIds.map((accountId) => before.accounts[accountId])
  if (accounts.some((account) => !account)) {
    return undefined
  }
  const identities = (accounts as SecretAccount[]).map((account) => ({
    address: account.address,
    created: account.created,
    signer: account.signer,
    profile: account.profileId
  }))
  if (before.appLock.locked || identities.some(({ profile }) => profile !== before.currentProfile)) {
    throw new Error(lockedRefusal)
  }
  if (!ports.hasPassword()) {
    throw new NoPasswordError('Newframe has no password yet.')
  }
  try {
    await ports.confirmPassword(confirmation, reason)
  } catch {
    throw new PasswordConfirmationError('Password or Touch ID did not match.')
  }
  const secrets = []
  for (const [index, identity] of identities.entries()) {
    try {
      secrets.push(await ports.exportSecret(identity.address))
    } catch (error) {
      throw new SecretExportError(accountIds[index], { cause: error })
    }
  }
  const after = ports.snapshot()
  identities.forEach((identity, index) => {
    const current = after.accounts[accountIds[index]]
    if (
      after.appLock.locked ||
      after.currentProfile !== identity.profile ||
      !current ||
      current.created !== identity.created ||
      current.signer !== identity.signer ||
      current.address !== identity.address ||
      current.profileId !== identity.profile
    ) {
      throw new Error('Account authority changed during private key export.')
    }
  })
  if (secrets.some((secret) => secret.type !== 'privateKey')) {
    throw new Error('Private key was not returned')
  }
  return secrets.map((secret) => secret.value)
}

export async function exportProtectedPrivateKey(
  accountId: string,
  confirmation: PasswordConfirmation,
  ports: SecretExportPorts
) {
  return (await exportProtectedPrivateKeys([accountId], confirmation, ports))?.[0]
}
