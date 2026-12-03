import { decrypt, encrypt } from '@metamask/browser-passworder'
import { UR, UREncoder } from '@ngraveio/bc-ur'
import { gzipSync, strToU8 } from 'fflate'
import { z } from 'zod'

import { AddressBookNameSchema } from './addressBook.ts'
import { createQrReceiver } from './qrReceiver.ts'

/** PBKDF2-SHA256 iterations for a Move to phone export. The envelope records it; fewer are refused. */
export const PHONE_EXPORT_ITERATIONS = 600_000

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

/** Everything a Move to phone code carries. All of it is inside the encrypted part. */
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

const PhoneExportEnvelopeSchema = passworderVaultSchema(PHONE_EXPORT_ITERATIONS)

/** Encrypts the export with the password, then gzips it for `ur:bytes` frames. */
export async function sealPhoneExport(payload: PhoneExport, password: string) {
  const envelope = await encrypt(password, PhoneExportSchema.parse(payload), undefined, undefined, {
    algorithm: 'PBKDF2',
    params: { iterations: PHONE_EXPORT_ITERATIONS }
  })
  // mtime 0: the gzip header would otherwise carry the export time outside the ciphertext.
  return gzipSync(strToU8(envelope), { mtime: 0 })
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
    (envelope) => PhoneExportEnvelopeSchema.safeParse(envelope).success
  )

/** Opens what `createPhoneExportReceiver` returned. Throws, and returns nothing, on a wrong password. */
export async function openPhoneExport(data: string, password: string): Promise<PhoneExport> {
  const envelope = PhoneExportEnvelopeSchema.parse(JSON.parse(data))
  let decrypted: unknown
  try {
    decrypted = await decrypt(password, JSON.stringify(envelope))
  } catch {
    throw new Error('Could not open the code. Check your Newframe password.')
  }
  return PhoneExportSchema.parse(decrypted)
}
