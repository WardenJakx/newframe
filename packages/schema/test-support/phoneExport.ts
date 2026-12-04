import { createCipheriv, randomBytes, scrypt } from 'node:crypto'

import type { PhoneExportScrypt, VaultLock } from '../src/phoneExport.ts'

const VAULT_KDF = { N: 32768, r: 8, p: 1 } as const
// 128 · r · N bytes of work memory, over Node's 32 MiB default.
const maxmem = 64 * 1024 * 1024

/** Node only, for tests and the harnesses: scrypt for `openPhoneExport` where Node's crypto runs. */
export const nodeScrypt: PhoneExportScrypt = (password, salt, { N, r, p }) =>
  new Promise((resolve, reject) =>
    scrypt(password, salt, 32, { N, r, p, maxmem }, (error, key) => (error ? reject(error) : resolve(key)))
  )

/** A new vault key locked under the password as the desktop's vault.json locks it: codes made outside a desktop. */
export async function lockedVault(password: string): Promise<{ key: string; lock: VaultLock }> {
  const key = randomBytes(32)
  const salt = randomBytes(16)
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', await nodeScrypt(password, salt, VAULT_KDF), iv)
  return {
    key: key.toString('hex'),
    lock: {
      kdf: { algorithm: 'scrypt', salt: salt.toString('hex'), ...VAULT_KDF },
      iv: iv.toString('hex'),
      encryptedKey: Buffer.concat([cipher.update(key), cipher.final()]).toString('hex')
    }
  }
}
