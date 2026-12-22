import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { HOT, PASSWORD, startCore } from '../core/index.ts'

const core = await startCore()
afterAll(() => core.stop())
beforeEach(() => core.rest())

const { tray } = core
const vaultFile = path.join(core.desktop.userData, 'vault.json')

/** Runs a command that reports through an operation, and returns how the operation ended. */
async function run(command: Record<string, unknown>) {
  const operationId = crypto.randomUUID()
  expect(await tray.command({ ...command, operationId })).toEqual({ ok: true })
  return tray.until(({ operations }) =>
    Object.values(operations).find(({ id, status }) => id === operationId && status !== 'pending')
  )
}
const lock = () => run({ type: 'wallet.lock' })
const unlock = (password: string) => run({ type: 'security.unlock', method: 'password', password })
const locked = () => tray.state().appLock.locked
const exportKey = (accountId = HOT.address) => tray.query({ type: 'account.private-key-export', accountId })

describe('a password', () => {
  it.each([
    ['is empty', ''],
    ['is short', 'Tr0ub4dor&3'],
    ['is easily guessed', 'passwordpassword']
  ])('cannot create a vault when it %s', async (_why, framePassword) => {
    const { status } = await run({
      type: 'signer.import',
      source: 'private-key',
      privateKey: HOT.privateKey,
      framePassword
    })
    expect(status).toBe('failed')
    expect(readdirSync(core.desktop.userData)).not.toContain('vault.json')
    expect(tray.state().accounts).toEqual({})
  })

  it('is the only one that unlocks the vault it created', async () => {
    await core.addHotAccount()
    await lock()
    expect(locked()).toBe(true)
    for (const guess of [PASSWORD.toUpperCase(), `${PASSWORD} `, 'another strong password 7']) {
      expect(await unlock(guess)).toMatchObject({ status: 'failed', error: { code: 'incorrect_password' } })
      expect(locked()).toBe(true)
    }
    expect(await unlock(PASSWORD)).toMatchObject({ status: 'succeeded' })
    expect(locked()).toBe(false)
  })
})

describe('a private key', () => {
  it('is released only while unlocked, and only for an account of the active profile', async () => {
    expect(await exportKey()).toEqual({ ok: true, privateKey: `0x${HOT.privateKey}` })
    expect(await exportKey('0x1111111111111111111111111111111111111111')).toMatchObject({
      error: 'account_not_found'
    })

    await lock()
    expect(await exportKey()).toMatchObject({ ok: false, error: 'export_failed' })
    await unlock(PASSWORD)

    const home = tray.state().currentProfile
    await run({ type: 'profile.create', name: 'Other' })
    const other = tray.state().profiles.find(({ name }) => name === 'Other')
    await run({ type: 'profile.select', profileId: other?.id })
    expect(await exportKey()).toMatchObject({ ok: false })
    await run({ type: 'profile.select', profileId: home })
    expect(await exportKey()).toMatchObject({ ok: true })
  })

  it('is on disk only encrypted, in files no other user can read', () => {
    const files = readdirSync(core.desktop.userData, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
    expect(files.map((file) => path.basename(path.dirname(file)))).toContain('signers')
    for (const file of files) {
      const contents = readFileSync(file, 'utf8').toLowerCase()
      expect(contents).not.toContain(HOT.privateKey)
      expect(contents).not.toContain(PASSWORD)
      expect(statSync(file).mode & 0o077).toBe(0)
    }
  })
})

describe('the lock', () => {
  it('engages when the computer locks or sleeps, and only the human releases it', async () => {
    for (const [locks, wakes] of [
      ['lock-screen', 'unlock-screen'],
      ['suspend', 'resume']
    ]) {
      core.desktop.powerMonitor.emit(locks)
      expect((await tray.query({ type: 'security.status' })) as object).toMatchObject({ locked: true })
      core.desktop.powerMonitor.emit(wakes)
      expect((await tray.query({ type: 'security.status' })) as object).toMatchObject({ locked: true })
      await unlock(PASSWORD)
    }
  })

  it('closes the internet: nothing leaves, whatever asks for it', async () => {
    await lock()
    const sent = () => Object.values(core.nodes).reduce((total, node) => total + node.requests.length, 0)
    const [requests, refused] = [sent(), core.desktop.refused.length]
    await run({ type: 'portfolio.refresh' })
    await tray.query({ type: 'name.resolve', name: 'vitalik.eth' })
    await tray.query({ type: 'token.lookup', address: HOT.address, chainId: 1 })
    expect(sent()).toBe(requests)
    expect(core.desktop.refused).toHaveLength(refused)
    await unlock(PASSWORD)
  })
})

describe('a biometric', () => {
  const secret = 'ab'.repeat(32)
  const withBiometric = (guess: string) => run({ type: 'security.unlock', method: 'webauthn', secret: guess })
  const enroll = () =>
    run({
      type: 'security.configure',
      mode: 'best-available',
      browser: {
        status: 'enrolled',
        credential: { version: 1, credentialId: 'c1', salt: 'cd'.repeat(32) },
        secret
      }
    })

  it('unlocks only once enrolled, only with the enrolled secret, and not after it is turned off', async () => {
    await lock()
    expect(await withBiometric(secret)).toMatchObject({ status: 'failed' })
    expect(await enroll()).toMatchObject({ status: 'failed', error: { code: 'wallet_locked' } })

    await unlock(PASSWORD)
    expect(await enroll()).toMatchObject({ status: 'succeeded' })
    await lock()
    expect(await withBiometric('ab'.repeat(31) + 'ac')).toMatchObject({
      status: 'failed',
      error: { code: 'biometric_authentication_failed' }
    })
    expect(await run({ type: 'security.unlock', method: 'native' })).toMatchObject({ status: 'failed' })
    expect(locked()).toBe(true)
    expect(await withBiometric(secret)).toMatchObject({ status: 'succeeded' })

    await run({ type: 'security.configure', mode: 'disabled' })
    await lock()
    expect(await withBiometric(secret)).toMatchObject({ status: 'failed' })
    expect(locked()).toBe(true)
  })
})

it('resetting saved data keeps the accounts and their keys', async () => {
  await unlock(PASSWORD)
  await run({ type: 'wallet.reset', scope: 'saved-data' })
  expect(await exportKey()).toMatchObject({ ok: true })
})

// Last: the vault is unusable afterwards.
it('a tampered or damaged vault file stays locked', async () => {
  await lock()
  const vault = JSON.parse(readFileSync(vaultFile, 'utf8')) as Record<string, string>
  for (const damaged of [
    { ...vault, keyHash: '00'.repeat(32) },
    { ...vault, encryptedKey: '00'.repeat(48) },
    { ...vault, salt: '00'.repeat(16) },
    { ...vault, kdf: undefined },
    {}
  ]) {
    writeFileSync(vaultFile, JSON.stringify(damaged))
    expect(await unlock(PASSWORD)).toMatchObject({ status: 'failed' })
    expect(locked()).toBe(true)
  }
})

it('resetting everything leaves no trace of the accounts in stored state', async () => {
  await tray.command({ type: 'wallet.reset', operationId: 'reset', scope: 'all-settings-data' })
  const stored = () => readFileSync(path.join(core.desktop.userData, 'config.json'), 'utf8')
  await tray.until(() => !stored().includes(HOT.address))
  // Quitting saves state; it must not bring them back.
  core.stop()
  expect(stored()).not.toContain(HOT.address)
})
