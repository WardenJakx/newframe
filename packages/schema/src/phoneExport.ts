import { UR, UREncoder } from '@ngraveio/bc-ur'
import { gzipSync, strToU8 } from 'fflate'
import { z } from 'zod'

import { AddressBookNameSchema } from './addressBook.ts'
import { createQrReceiver } from './qrReceiver.ts'

/** PBKDF2-SHA256 iterations of the first Move to phone codes, which are now refused. */
const PHONE_EXPORT_V1_ITERATIONS = 600_000

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/)
const name = z.string().max(256)
const hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`))

export const PhoneExportAccountSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('hot'),
    address,
    name,
    privateKey: z.string().regex(/^0x[0-9a-f]{64}$/)
  }),
  /** The AirGap device's public account: enough for the phone to re-derive the address and ask the device to sign. */
  z.strictObject({
    type: z.literal('airgap'),
    address,
    name,
    publicKey: hex(33),
    chainCode: hex(32),
    originPath: z.string().regex(/^m\/44'\/60'\/(0|[1-9]\d{0,9})'$/),
    sourceFingerprint: hex(4)
  }),
  z.strictObject({
    type: z.enum(['watch', 'safe', 'ledger', 'trezor', 'gridplus']),
    address,
    name
  })
])
export type PhoneExportAccount = z.infer<typeof PhoneExportAccountSchema>

/** Everything a Move to phone code carries. All of it is inside the encrypted part; beside it, only the vault's lock. */
export const PhoneExportSchema = z.strictObject({
  version: z.literal(1),
  accounts: z.array(PhoneExportAccountSchema).min(1).max(1000),
  addressBook: z.record(z.string().regex(/^0x[0-9a-f]{40}$/), AddressBookNameSchema)
})
export type PhoneExport = z.infer<typeof PhoneExportSchema>

const base64 = z
  .string()
  .max(2_000_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)

/** `@metamask/browser-passworder` output, with nothing beside it. */
export const passworderVaultSchema = (minIterations: number) =>
  z.strictObject({
    data: base64,
    iv: base64,
    salt: base64,
    keyMetadata: z.strictObject({
      algorithm: z.literal('PBKDF2'),
      params: z.strictObject({
        iterations: z.number().int().min(minIterations).max(2_000_000)
      })
    })
  })

/**
 * The desktop vault's lock, as vault.json keeps it: the 32-byte vault key, AES-256-CBC encrypted under
 * scrypt(password, salt). Only the desktop's own scrypt cost is accepted.
 */
export const VaultLockSchema = z.strictObject({
  kdf: z.strictObject({
    algorithm: z.literal('scrypt'),
    salt: hex(16),
    N: z.literal(32768),
    r: z.literal(8),
    p: z.literal(1)
  }),
  iv: hex(16),
  encryptedKey: hex(48)
})
export type VaultLock = z.infer<typeof VaultLockSchema>

/**
 * A Move to phone code: the export sealed with the vault key, beside the vault's lock. The desktop seals it with the
 * vault key it already holds, after Touch ID or the password; the phone derives the lock's key from the typed
 * password, opens the vault key with it, and the export with that. Without the password the code opens nothing.
 */
const PhoneExportEnvelopeSchema = z.strictObject({
  version: z.literal(2),
  lock: VaultLockSchema,
  iv: hex(12),
  data: base64
})

/** The first codes, sealed with PBKDF2 by `@metamask/browser-passworder`; none shipped, and none is opened. */
const PhoneExportV1Schema = passworderVaultSchema(PHONE_EXPORT_V1_ITERATIONS)

/** scrypt with the lock's parameters, 32 bytes: native on each platform (Node's on the desktop, the phone's own). */
export type PhoneExportScrypt = (
  password: string,
  salt: Uint8Array,
  params: { N: number; r: number; p: number }
) => Promise<Uint8Array>

const bytes = (value: string, encoding: 'hex' | 'base64') => new Uint8Array(Buffer.from(value, encoding))

/** The export's own key: the vault key is never used as it is, only through HKDF for this one purpose. */
async function exportKey(vaultKey: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', vaultKey, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: new TextEncoder().encode('Newframe Move to phone v2')
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/** Encrypts the export with the vault key and puts the vault's lock beside it, then gzips it for `ur:bytes` frames. */
export async function sealPhoneExport(payload: PhoneExport, vault: { key: string; lock: VaultLock }) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await exportKey(bytes(vault.key, 'hex')),
    new TextEncoder().encode(JSON.stringify(PhoneExportSchema.parse(payload)))
  )
  const envelope = PhoneExportEnvelopeSchema.parse({
    version: 2,
    lock: vault.lock,
    iv: Buffer.from(iv).toString('hex'),
    data: Buffer.from(data).toString('base64')
  })
  // mtime 0: the gzip header would otherwise carry the export time outside the ciphertext.
  return gzipSync(strToU8(JSON.stringify(envelope)), { mtime: 0 })
}

/** The moving code for a sealed export: fountain-coded `ur:bytes` frames of 200 bytes, two passes, as Rabby shows. */
export function phoneExportFrames(sealed: Uint8Array) {
  const encoder = new UREncoder(new UR(Buffer.from(sealed), 'bytes'), 200)
  return Array.from({ length: encoder.fragmentsLength * 2 }, () => encoder.nextPart())
}

export const createPhoneExportReceiver = () =>
  createQrReceiver(
    {
      invalidQr: 'This is not a Newframe code. On your computer, open Settings, Move to phone.',
      streamTooLarge: 'This code is too large. Choose fewer accounts on your computer and scan again.',
      unreadable: 'Could not read the code. Scan it again.',
      tooLarge: 'This code is too large. Choose fewer accounts on your computer and scan again.',
      invalidExport: 'Could not read the code. Show it again on your computer and scan again.'
    },
    (envelope) =>
      PhoneExportEnvelopeSchema.safeParse(envelope).success ||
      (PhoneExportV1Schema.safeParse(envelope).success &&
        'This code is from an older Newframe. Update Newframe on your computer and show the code again.')
  )

/**
 * Opens what `createPhoneExportReceiver` returned: one scrypt of the password, then the vault key, then the export.
 * Throws, and returns nothing, on a wrong password.
 */
export async function openPhoneExport(
  data: string,
  password: string,
  scrypt: PhoneExportScrypt
): Promise<PhoneExport> {
  const envelope = PhoneExportEnvelopeSchema.parse(JSON.parse(data))
  const { kdf, iv, encryptedKey } = envelope.lock
  let decrypted: unknown
  try {
    const lockKey = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(await scrypt(password, bytes(kdf.salt, 'hex'), { N: kdf.N, r: kdf.r, p: kdf.p })),
      'AES-CBC',
      false,
      ['decrypt']
    )
    const vaultKey = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-CBC', iv: bytes(iv, 'hex') },
        lockKey,
        bytes(encryptedKey, 'hex')
      )
    )
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes(envelope.iv, 'hex') },
      await exportKey(vaultKey),
      bytes(envelope.data, 'base64')
    )
    decrypted = JSON.parse(new TextDecoder().decode(plain))
  } catch {
    throw new Error('Could not open the code. Check your Newframe password.')
  }
  return PhoneExportSchema.parse(decrypted)
}
