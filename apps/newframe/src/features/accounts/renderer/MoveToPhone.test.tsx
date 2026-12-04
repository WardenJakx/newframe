import { beforeEach, expect, it, mock } from 'bun:test'

import { act, render, screen } from '../../../../test/support/componentSetup.tsx'
import { registerTestRuntimeFixture } from '../../../../test/support/trayClient.ts'
import { walletState } from '../../../platform/state-sync/renderer/fixtures.test-support.ts'
import {
  createAccountsCapabilityFake,
  type AccountsCapabilityFake
} from './accountsCapability.test-support.ts'
import { MoveToPhone } from './MoveToPhone.tsx'

const fixture = registerTestRuntimeFixture()
const account = {
  id: '0x0000000000000000000000000000000000000001',
  profileId: 'personal',
  address: '0x0000000000000000000000000000000000000001',
  name: 'Primary',
  lastSignerType: 'ring',
  status: 'ok',
  signer: 'signer-1',
  requests: {},
  created: '2026-01-01T00:00:00.000Z'
}
const touchIdSetUp = {
  ok: true,
  locked: false,
  vaultExists: true,
  biometricUnlockEnabled: true,
  biometricAvailable: true,
  biometrics: { enabled: true, method: 'native', nativeAvailable: true }
} as const
let capability: AccountsCapabilityFake

beforeEach(() => {
  capability = createAccountsCapabilityFake()
  capability.getSecurityStatus.mockResolvedValue(touchIdSetUp)
  act(() => {
    fixture.state.reset(
      walletState({
        accounts: { [account.id]: account },
        accountOrder: [account.id],
        currentAccount: account.id,
        currentProfile: 'personal',
        appLock: { locked: false, vaultExists: true }
      })
    )
  })
})

it('approves with Touch ID, and offers the password when Touch ID does not confirm', async () => {
  capability.exportForPhone.mockResolvedValueOnce({
    ok: false,
    error: 'confirmation_failed',
    message: 'Password or Touch ID did not match.'
  })
  capability.exportForPhone.mockResolvedValueOnce({ ok: true, frames: ['ur:bytes/abc'] })
  const { user } = render(<MoveToPhone capability={capability} onBack={mock()} />)

  await screen.findByRole('button', { name: 'Use password instead' })
  expect(screen.queryByLabelText('Newframe password')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show QR code' }))
  await screen.findByText('Touch ID did not confirm. Enter your Newframe password instead.')
  await user.type(screen.getByLabelText('Newframe password'), 'harness password')
  await user.click(screen.getByRole('button', { name: 'Show QR code' }))
  await screen.findByLabelText('Move to phone code')

  expect(capability.exportForPhone.mock.calls.map(([input]) => input.confirmation)).toEqual([
    { method: 'native' },
    { method: 'password', password: 'harness password' }
  ])
})

it('reads Touch ID again when asked, and falls back to the password once it is gone', async () => {
  const { user } = render(<MoveToPhone capability={capability} onBack={mock()} />)
  await screen.findByRole('button', { name: 'Use password instead' })
  capability.getSecurityStatus.mockResolvedValue({
    ...touchIdSetUp,
    biometrics: { ...touchIdSetUp.biometrics, nativeAvailable: false }
  })

  await user.click(screen.getByRole('button', { name: 'Show QR code' }))

  await screen.findByText('Touch ID is not available. Enter your Newframe password.')
  expect(screen.getByLabelText('Newframe password')).toBeDefined()
  expect(capability.exportForPhone).not.toHaveBeenCalled()
})

it('switches between the password and Touch ID without closing', async () => {
  capability.exportForPhone.mockResolvedValueOnce({ ok: true, frames: ['ur:bytes/abc'] })
  const { user } = render(<MoveToPhone capability={capability} onBack={mock()} />)

  await user.click(await screen.findByRole('button', { name: 'Use password instead' }))
  expect(screen.getByLabelText('Newframe password')).toBeDefined()
  await user.click(screen.getByRole('button', { name: 'Use Touch ID' }))
  expect(screen.queryByLabelText('Newframe password')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show QR code' }))
  await screen.findByLabelText('Move to phone code')

  expect(capability.exportForPhone.mock.calls.map(([input]) => input.confirmation)).toEqual([
    { method: 'native' }
  ])
})
