import { expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'

import { UR, UREncoder } from '@ngraveio/bc-ur'
import { gzipSync, strFromU8, gunzipSync, strToU8 } from 'fflate'

import { lockedVault, nodeScrypt as scrypt } from './phoneExport.test-support.ts'
import {
  createPhoneExportReceiver,
  openPhoneExport,
  sealPhoneExport,
  type PhoneExport,
  type VaultLock
} from './phoneExport.ts'

const payload: PhoneExport = {
  version: 1,
  accounts: [
    {
      type: 'hot',
      address: '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A',
      name: 'Main',
      privateKey: `0x${'1'.repeat(64)}`
    },
    { type: 'watch', address: '0x000000000000000000000000000000000000dEaD', name: 'Watched' }
  ],
  addressBook: { '0x70997970c51812dc3a010c7d01b50e0d17dc79c8': 'Ops Co-owner' }
}

const password = 'correct horse battery staple'
const vault = await lockedVault(password)

/** Seals any value as the desktop would but without the payload schema: what a hostile code could carry. */
async function sealRaw(value: unknown) {
  const material = await crypto.subtle.importKey('raw', Buffer.from(vault.key, 'hex'), 'HKDF', false, [
    'deriveKey'
  ])
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: new TextEncoder().encode('Newframe Move to phone v2')
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  )
  const iv = randomBytes(12)
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(value))
  )
  return JSON.stringify({
    version: 2,
    lock: vault.lock,
    iv: iv.toString('hex'),
    data: Buffer.from(data).toString('base64')
  })
}
const unzip = (bytes: Uint8Array) => JSON.parse(strFromU8(gunzipSync(bytes))) as Record<string, unknown>
const zip = (envelope: unknown) => gzipSync(strToU8(JSON.stringify(envelope)))

function receive(bytes: Uint8Array) {
  const encoder = new UREncoder(new UR(Buffer.from(bytes), 'bytes'), 200)
  const receiver = createPhoneExportReceiver()
  for (let index = 0; index < encoder.fragmentsLength * 2; index += 1) {
    const result = receiver.receive(encoder.nextPart())
    if (result.complete) {
      return result.data
    }
  }
  throw new Error('incomplete')
}

it('opens with the password alone what the vault key sealed, and nothing without it', async () => {
  const sealed = await sealPhoneExport(payload, vault)
  const data = receive(sealed)
  expect(Object.keys(unzip(sealed)).sort()).toEqual(['data', 'iv', 'lock', 'version'])
  for (const readable of ['Watched', 'Ops Co-owner', '19e7e376e7c213b7', '70997970c51812dc', vault.key]) {
    expect(data.toLowerCase()).not.toContain(readable.toLowerCase())
  }
  expect(await openPhoneExport(data, password, scrypt)).toEqual(payload)
  expect(openPhoneExport(data, 'wrong password', scrypt)).rejects.toThrow('Check your Newframe password')
})

it('refuses a weaker scrypt, extra envelope fields, the first codes, and fields outside the payload schema', async () => {
  const sealed = unzip(await sealPhoneExport(payload, vault))
  const lock = sealed.lock as VaultLock
  expect(() => receive(zip({ ...sealed, lock: { ...lock, kdf: { ...lock.kdf, N: 16384 } } }))).toThrow(
    'Could not read the code'
  )
  expect(() => receive(zip({ ...sealed, names: ['Main'] }))).toThrow('Could not read the code')
  const first = {
    data: 'AAAA',
    iv: 'AAAA',
    salt: 'AAAA',
    keyMetadata: { algorithm: 'PBKDF2', params: { iterations: 600_000 } }
  }
  expect(() => receive(zip(first))).toThrow('from an older Newframe')
  expect(sealPhoneExport({ ...payload, vaultKey: 'secret' } as PhoneExport, vault)).rejects.toThrow()
  expect(
    openPhoneExport(await sealRaw({ ...payload, vaultKey: 'secret' }), password, scrypt)
  ).rejects.toThrow()
})

it('writes no export time into the gzip header', async () => {
  const [first, second] = await Promise.all([
    sealPhoneExport(payload, vault),
    sealPhoneExport(payload, vault)
  ])
  for (const sealed of [first, second]) {
    expect([...sealed.subarray(0, 3)]).toEqual([0x1f, 0x8b, 8])
    expect([...sealed.subarray(4, 8)]).toEqual([0, 0, 0, 0])
  }
})

it('carries what an AirGap account needs to sign, and only address keys in the address book', async () => {
  const airgap = {
    type: 'airgap',
    address: '0x000000000000000000000000000000000000bEEF',
    name: 'Vault',
    publicKey: `02${'a'.repeat(64)}`,
    chainCode: 'b'.repeat(64),
    originPath: "m/44'/60'/0'",
    sourceFingerprint: '0a1b2c3d'
  } as const
  const withAirgap = { ...payload, accounts: [...payload.accounts, airgap] }
  expect(await openPhoneExport(receive(await sealPhoneExport(withAirgap, vault)), password, scrypt)).toEqual(
    withAirgap
  )
  const unsealable = { ...payload, addressBook: { 'apiKey:sk-test': 'secret' } }
  expect(sealPhoneExport(unsealable, vault)).rejects.toThrow()
  expect(openPhoneExport(await sealRaw(unsealable), password, scrypt)).rejects.toThrow()
  const lattice = { ...payload, accounts: [{ type: 'lattice', address: airgap.address, name: 'Lattice' }] }
  expect(openPhoneExport(await sealRaw(lattice), password, scrypt)).rejects.toThrow()
})
