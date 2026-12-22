import { expect, it } from 'bun:test'

import { openSecret, sealSecret } from './secret.ts'

// Test case 14 of the AES-GCM specification McGrew and Viega submitted to NIST.
const key = '00'.repeat(32)
const envelope = {
  algorithm: 'aes-256-gcm',
  iv: '00'.repeat(12),
  ciphertext: 'cea7403d4d606b6e074ec5d3baf39d18',
  authTag: 'd0d1c8a799996bf0265b98b5d48ab919'
} as const

it('an envelope opens to the plaintext the specification publishes', () => {
  expect(openSecret(envelope, key)).toEqual(Buffer.alloc(16))
})

it.each([
  ['its ciphertext is altered', { ciphertext: 'ce'.repeat(16) }],
  ['its ciphertext is cut short', { ciphertext: envelope.ciphertext.slice(2) }],
  ['its tag is altered', { authTag: '00'.repeat(16) }],
  // Node accepts a tag of 4 bytes, which can be guessed.
  ['its tag is cut short', { authTag: envelope.authTag.slice(0, 8) }],
  ['its IV is altered', { iv: '01'.repeat(12) }],
  ['its IV has another length', { iv: '00'.repeat(16) }],
  ['it is not hex', { ciphertext: 'zz' }],
  ['it names another algorithm', { algorithm: 'aes-256-ctr' }],
  ['it has no tag', { authTag: undefined }]
])('an envelope does not open when %s', (_why, change) => {
  expect(() => openSecret({ ...envelope, ...change } as typeof envelope, key)).toThrow()
})

it.each(['01'.repeat(32), '00'.repeat(16), 'zz'.repeat(32), ''])(
  'an envelope does not open with key %s',
  (wrong) => {
    expect(() => openSecret(envelope, wrong)).toThrow()
    if (wrong.length !== 64 || wrong.startsWith('z')) {
      expect(() => sealSecret(Buffer.alloc(32), wrong)).toThrow()
    }
  }
)

it('a sealed secret opens with an independent AES-GCM, and never reuses an IV', async () => {
  const secret = Buffer.from('ab'.repeat(32), 'hex')
  const [first, second] = [sealSecret(secret, key), sealSecret(secret, key)]
  expect(first.iv).not.toBe(second.iv)
  const cryptoKey = await crypto.subtle.importKey('raw', Buffer.from(key, 'hex'), 'AES-GCM', false, [
    'decrypt'
  ])
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(first.iv, 'hex') },
    cryptoKey,
    Buffer.from(first.ciphertext + first.authTag, 'hex')
  )
  expect(Buffer.from(opened)).toEqual(secret)
})
