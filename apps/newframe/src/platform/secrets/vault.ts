import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

import { VaultLockSchema } from '@newframe/schema/phoneExport'
import { app } from 'electron'
import log from 'electron-log'

import zxcvbn from '../../features/security/domain/passwordStrength.ts'

// Mock user data dir during tests
const electronApp = app as typeof app | undefined
const USER_DATA = electronApp
  ? electronApp.getPath('userData')
  : path.resolve(import.meta.dirname, '../../../.userData')
const VAULT_PATH = path.resolve(USER_DATA, 'vault.json')

const KDF_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 36000000 }

interface VaultFile {
  version: number
  salt: string
  iv: string
  encryptedKey: string
  keyHash: string
  kdf: { N: number; r: number; p: number }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isVaultFile(value: unknown): value is VaultFile {
  if (!isRecord(value) || !isRecord(value.kdf)) {
    return false
  }

  return (
    typeof value.version === 'number' &&
    typeof value.salt === 'string' &&
    typeof value.iv === 'string' &&
    typeof value.encryptedKey === 'string' &&
    typeof value.keyHash === 'string' &&
    typeof value.kdf.N === 'number' &&
    typeof value.kdf.r === 'number' &&
    typeof value.kdf.p === 'number'
  )
}

const validatePassword = (password: string) => {
  if (!password) {
    return new Error('Password required')
  }
  if (password.length < 12) {
    return new Error('Password is too short, must be 12 or more characters')
  }
  if (zxcvbn(password).score < 3) {
    return new Error('Password is too weak')
  }
}

const deriveKey = (password: string, salt: Buffer) => crypto.scryptSync(password, salt, 32, KDF_PARAMS)

const hashKey = (key: Buffer) => crypto.createHash('sha256').update(key).digest('hex')

// The vault holds a single random key used to encrypt all hot signer secrets.
// The key is wrapped with a key derived from the user's master password, so
// changing the password only re-wraps the vault key
class Vault {
  private key: string | null = null

  exists() {
    return fs.existsSync(VAULT_PATH)
  }

  isUnlocked() {
    return this.key !== null
  }

  getKey() {
    return this.key
  }

  create(password: string) {
    if (this.exists()) {
      throw new Error('Vault already exists')
    }

    const err = validatePassword(password)
    if (err) {
      throw err
    }

    const vaultKey = crypto.randomBytes(32)
    this.write(vaultKey, password)
    this.key = vaultKey.toString('hex')

    log.info('Vault created')
    return this.key
  }

  unlock(password: string) {
    this.key = this.decryptKey(password).toString('hex')
    log.info('Vault unlocked')
    return this.key
  }

  confirm(password: string) {
    if (!this.isUnlocked()) {
      throw new Error('Vault is locked')
    }
    this.decryptKey(password)
  }

  confirmKey(vaultKeyHex: string) {
    if (!this.isUnlocked()) {
      throw new Error('Vault is locked')
    }
    this.checkKey(vaultKeyHex)
  }

  private decryptKey(password: string) {
    if (!password) {
      throw new Error('Password required')
    }

    const vault = this.read()
    const derivedKey = deriveKey(password, Buffer.from(vault.salt, 'hex'))

    let vaultKey
    try {
      const decipher = crypto.createDecipheriv('aes-256-cbc', derivedKey, Buffer.from(vault.iv, 'hex'))
      vaultKey = Buffer.concat([decipher.update(Buffer.from(vault.encryptedKey, 'hex')), decipher.final()])
    } catch (e) {
      throw new Error('Incorrect password', { cause: e })
    }

    // CBC padding can occasionally pass with the wrong key, verify against stored hash
    if (hashKey(vaultKey) !== vault.keyHash) {
      throw new Error('Incorrect password')
    }

    return vaultKey
  }

  unlockWithKey(vaultKeyHex: string) {
    this.key = this.checkKey(vaultKeyHex).toString('hex')
    log.info('Vault unlocked')
    return this.key
  }

  private checkKey(vaultKeyHex: string) {
    if (!vaultKeyHex) {
      throw new Error('Vault key required')
    }

    const vaultKey = Buffer.from(vaultKeyHex, 'hex')
    if (vaultKey.length !== 32) {
      throw new Error('Invalid vault key')
    }

    const vault = this.read()
    if (hashKey(vaultKey) !== vault.keyHash) {
      throw new Error('Biometric credential does not match this vault')
    }

    return vaultKey
  }

  /**
   * The unlocked vault key and the lock vault.json keeps it under, for a Move to phone code: the phone opens the lock
   * with the password, as this vault does.
   */
  exportLock() {
    if (!this.key) {
      throw new Error('Vault is locked')
    }
    const vault = this.read()
    return {
      key: this.key,
      lock: VaultLockSchema.parse({
        kdf: { algorithm: 'scrypt', salt: vault.salt, ...vault.kdf },
        iv: vault.iv,
        encryptedKey: vault.encryptedKey
      })
    }
  }

  lock() {
    this.key = null
    log.info('Vault locked')
  }

  discardCreated(vaultKeyHex: string) {
    if (this.exists() && this.read().keyHash === hashKey(Buffer.from(vaultKeyHex, 'hex'))) {
      fs.rmSync(VAULT_PATH)
      this.key = null
    }
  }

  // Returns the vault key, creating or unlocking the vault with the given
  // password as needed
  acquireKey(password?: string) {
    if (this.isUnlocked()) {
      return this.key as string
    }
    if (this.exists()) {
      return this.unlock(password ?? '')
    }
    return this.create(password ?? '')
  }

  changePassword(oldPassword: string, newPassword: string) {
    const err = validatePassword(newPassword)
    if (err) {
      throw err
    }

    const vaultKey = Buffer.from(this.unlock(oldPassword), 'hex')
    this.write(vaultKey, newPassword)

    log.info('Vault password changed')
  }

  summary() {
    return { exists: this.exists(), unlocked: this.isUnlocked() }
  }

  private write(vaultKey: Buffer, password: string) {
    const salt = crypto.randomBytes(16)
    const iv = crypto.randomBytes(16)
    const derivedKey = deriveKey(password, salt)

    const cipher = crypto.createCipheriv('aes-256-cbc', derivedKey, iv)
    const encryptedKey = Buffer.concat([cipher.update(vaultKey), cipher.final()])

    const vault: VaultFile = {
      version: 1,
      salt: salt.toString('hex'),
      iv: iv.toString('hex'),
      encryptedKey: encryptedKey.toString('hex'),
      keyHash: hashKey(vaultKey),
      kdf: { N: KDF_PARAMS.N, r: KDF_PARAMS.r, p: KDF_PARAMS.p }
    }

    fs.mkdirSync(USER_DATA, { recursive: true })
    fs.writeFileSync(VAULT_PATH, JSON.stringify(vault), { mode: 0o600 })
  }

  private read(): VaultFile {
    if (!this.exists()) {
      throw new Error('No vault found')
    }
    const parsed: unknown = JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8'))
    if (!isVaultFile(parsed)) {
      throw new Error('Invalid vault file')
    }
    return parsed
  }
}

export default new Vault()
