import { expect, it, mock } from 'bun:test'

import { exportProtectedPrivateKey, PasswordConfirmationError } from './secrets.ts'

const password = { method: 'password', password: 'harness password' } as const

function ports(state: {
  currentProfile: string
  appLock: { locked: boolean }
  accounts: Record<string, { address: string; created: string; signer: string; profileId: string }>
}) {
  const calls = { confirm: 0, export: 0 }
  let confirmed = true
  return {
    calls,
    refuse: () => {
      confirmed = false
    },
    ports: {
      snapshot: () => state,
      hasPassword: () => true,
      phoneExportVault: mock(),
      confirmPassword: async () => {
        calls.confirm++
        if (!confirmed) {
          throw new Error('Incorrect password')
        }
      },
      exportSecret: async () => {
        calls.export++
        return { type: 'privateKey', value: 'secret' }
      }
    }
  }
}

it('reveals a key only after password confirmation', async () => {
  const account = { address: 'account', created: 'created', signer: 'signer', profileId: 'profile' }
  const harness = ports({ currentProfile: 'profile', appLock: { locked: false }, accounts: { account } })
  harness.refuse()
  expect(exportProtectedPrivateKey('account', password, harness.ports)).rejects.toThrow(
    PasswordConfirmationError
  )
  expect(exportProtectedPrivateKey('account', { method: 'native' }, harness.ports)).rejects.toThrow(
    'Password or Touch ID did not match.'
  )
  expect(harness.calls).toEqual({ confirm: 2, export: 0 })

  const confirmed = ports({ currentProfile: 'profile', appLock: { locked: false }, accounts: { account } })
  expect(await exportProtectedPrivateKey('account', password, confirmed.ports)).toBe('secret')
  expect(confirmed.calls).toEqual({ confirm: 1, export: 1 })
})

it('exports only an account in the unlocked active profile', async () => {
  const account = { address: 'account', created: 'created', signer: 'signer', profileId: 'profile' }
  const state = { currentProfile: 'profile', appLock: { locked: true }, accounts: { account } }
  const harness = ports(state)
  expect(exportProtectedPrivateKey('account', password, harness.ports)).rejects.toThrow('Unlock')
  state.appLock.locked = false
  state.currentProfile = 'other'
  expect(exportProtectedPrivateKey('account', password, harness.ports)).rejects.toThrow('active profile')
  expect(await exportProtectedPrivateKey('missing', password, harness.ports)).toBeUndefined()
  expect(harness.calls).toEqual({ confirm: 0, export: 0 })
  state.currentProfile = 'profile'
  expect(await exportProtectedPrivateKey('account', password, harness.ports)).toBe('secret')
  expect(harness.calls).toEqual({ confirm: 1, export: 1 })
})

it.each(['lock', 'profile', 'signer', 'account'] as const)(
  'discards an exported key when %s authority changes during decryption',
  async (change) => {
    const account = { address: 'account', created: 'created', signer: 'signer', profileId: 'profile' }
    const state = { currentProfile: 'profile', appLock: { locked: false }, accounts: { account } }
    let complete!: (value: { type: string; value: string }) => void
    let started!: () => void
    const exporting = new Promise<void>((resolve) => {
      started = resolve
    })
    const result = exportProtectedPrivateKey('account', password, {
      snapshot: () => state,
      hasPassword: () => true,
      phoneExportVault: mock(),
      confirmPassword: async () => {},
      exportSecret: () =>
        new Promise((resolve) => {
          complete = resolve
          started()
        })
    })
    const rejection = result.catch((error: unknown) => error)
    await exporting
    if (change === 'lock') {
      state.appLock.locked = true
    }
    if (change === 'profile') {
      state.currentProfile = 'other'
    }
    if (change === 'signer') {
      account.signer = 'replacement'
    }
    if (change === 'account') {
      account.created = 'replacement'
    }
    complete({ type: 'privateKey', value: 'secret' })
    expect(await rejection).toEqual(new Error('Account authority changed during private key export.'))
  }
)
