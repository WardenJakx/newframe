import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rm } from 'fs/promises'
import path from 'path'

import { openPhoneExport, sealPhoneExport, type PhoneExport } from '@newframe/schema/phoneExport'
import { nodeScrypt } from '@newframe/schema/test-support/phoneExport'
import { gunzipSync, strFromU8 } from 'fflate'

import { electronMock } from '../../../test/support/electron.mock.ts'

const PASSWORD = 'fr@///3_password'
const NEW_PASSWORD = 'an0ther-g00d-p@ssword'
const VAULT_PATH = path.resolve(import.meta.dirname, '../../../.userData/vault.json')

const clean = () => rm(VAULT_PATH, { recursive: true, force: true })

let vault: typeof import('./vault.ts').default

function currentKey() {
  const key = vault.getKey()
  if (!key) {
    throw new Error('Expected an unlocked vault key')
  }
  return key
}

describe('Vault', () => {
  beforeAll(async () => {
    electronMock.app.getPath.mockReturnValue(path.resolve(import.meta.dirname, '../../../.userData'))
    await clean()
    vault = (await import('./vault.ts')).default
  })

  afterAll(async () => {
    await clean()
  })

  test('No vault exists initially', () => {
    expect(vault.exists()).toBe(false)
    expect(vault.isUnlocked()).toBe(false)
  })

  test('Create rejects a weak password', () => {
    expect(() => {
      vault.create('weak')
    }).toThrow()
    expect(vault.exists()).toBe(false)
  })

  test('Create', () => {
    const key = vault.create(PASSWORD)
    expect(key).toHaveLength(64)
    expect(vault.exists()).toBe(true)
    expect(vault.isUnlocked()).toBe(true)
    expect(vault.getKey()).toBe(key)
  })

  test('Create fails when vault already exists', () => {
    expect(() => {
      vault.create(PASSWORD)
    }).toThrow('Vault already exists')
  })

  test('Lock', () => {
    vault.lock()
    expect(vault.isUnlocked()).toBe(false)
    expect(vault.getKey()).toBe(null)
  })

  test('Unlock with wrong password', () => {
    expect(() => {
      vault.unlock('wrong password')
    }).toThrow('Incorrect password')
    expect(vault.isUnlocked()).toBe(false)
  })

  test('Unlock', () => {
    const key = vault.unlock(PASSWORD)
    expect(key).toHaveLength(64)
    expect(vault.isUnlocked()).toBe(true)
  })

  test('Unlock returns the same key created', () => {
    const key = currentKey()
    vault.lock()
    expect(vault.unlock(PASSWORD)).toBe(key)
  })

  test('Unlock with vault key', () => {
    const key = currentKey()
    vault.lock()
    expect(vault.unlockWithKey(key)).toBe(key)
  })

  test('Confirm checks the password or key without changing the lock', () => {
    const key = currentKey()
    expect(() => vault.confirm('wrong password')).toThrow('Incorrect password')
    expect(() => vault.confirm('')).toThrow('Password required')
    expect(() => vault.confirmKey('00'.repeat(32))).toThrow('does not match')
    vault.confirm(PASSWORD)
    vault.confirmKey(key)
    expect(vault.getKey()).toBe(key)
    vault.lock()
    expect(() => vault.confirm(PASSWORD)).toThrow('Vault is locked')
    expect(vault.isUnlocked()).toBe(false)
    vault.unlock(PASSWORD)
  })

  test('Acquire key uses the session when unlocked', () => {
    expect(vault.acquireKey('any password, ignored')).toBe(currentKey())
  })

  test('Change password keeps the same vault key', () => {
    const key = currentKey()
    vault.changePassword(PASSWORD, NEW_PASSWORD)
    vault.lock()
    expect(() => {
      vault.unlock(PASSWORD)
    }).toThrow('Incorrect password')
    expect(vault.unlock(NEW_PASSWORD)).toBe(key)
  })

  test('Change password rejects a weak new password', () => {
    expect(() => {
      vault.changePassword(NEW_PASSWORD, 'weak')
    }).toThrow()
  })

  test('A Move to phone code sealed with the vault key opens with the password alone', async () => {
    const payload: PhoneExport = {
      version: 1,
      accounts: [{ type: 'watch', address: `0x${'1'.repeat(40)}`, name: 'W' }],
      addressBook: {}
    }
    const data = strFromU8(gunzipSync(await sealPhoneExport(payload, vault.exportLock())))
    expect(await openPhoneExport(data, NEW_PASSWORD, nodeScrypt)).toEqual(payload)
    expect(openPhoneExport(data, PASSWORD, nodeScrypt)).rejects.toThrow('Check your Newframe password')
    vault.lock()
    expect(() => vault.exportLock()).toThrow('Vault is locked')
  })
})
