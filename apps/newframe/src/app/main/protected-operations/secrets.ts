import type { PasswordConfirmation } from '../../contracts/operations.ts'

type SecretAccount = { address: string; created: string; signer: string; profileId: string }
export interface SecretPorts {
  exportSecret(address: string): Promise<{ type: string; value: string }>
  confirmPassword(confirmation: PasswordConfirmation): Promise<void>
}
interface SecretExportPorts extends SecretPorts {
  snapshot(): {
    currentProfile: string
    appLock: { locked: boolean }
    accounts: Record<string, SecretAccount | undefined>
  }
}

export class PasswordConfirmationError extends Error {}

/** Reveals the private keys of accounts in the unlocked active profile, only after password confirmation. */
export async function exportProtectedPrivateKeys(
  accountIds: string[],
  confirmation: PasswordConfirmation,
  ports: SecretExportPorts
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
    throw new Error('Unlock the active profile before exporting a private key.')
  }
  try {
    await ports.confirmPassword(confirmation)
  } catch {
    throw new PasswordConfirmationError('Password or Touch ID did not match.')
  }
  const secrets = []
  for (const identity of identities) {
    secrets.push(await ports.exportSecret(identity.address))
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
