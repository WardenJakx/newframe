import { expect, it } from 'bun:test'

import { encrypt } from '@metamask/browser-passworder'
import { UR, UREncoder } from '@ngraveio/bc-ur'
import { gzipSync, strFromU8, gunzipSync, strToU8 } from 'fflate'

import {
  createPhoneExportReceiver,
  openPhoneExport,
  PHONE_EXPORT_ITERATIONS,
  sealPhoneExport,
  type PhoneExport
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

const unzip = (bytes: Uint8Array) =>
  JSON.parse(strFromU8(gunzipSync(bytes))) as {
    keyMetadata: { algorithm: 'PBKDF2'; params: { iterations: number } }
  }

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

it('opens a sealed export with the password and nothing without it', async () => {
  const sealed = await sealPhoneExport(payload, 'correct horse battery staple')
  const data = receive(sealed)
  const envelope = unzip(sealed)
  expect(Object.keys(envelope).sort()).toEqual(['data', 'iv', 'keyMetadata', 'salt'])
  expect(envelope.keyMetadata).toEqual({
    algorithm: 'PBKDF2',
    params: { iterations: PHONE_EXPORT_ITERATIONS }
  })
  for (const readable of ['Watched', 'Ops Co-owner', '19e7e376e7c213b7', '70997970c51812dc']) {
    expect(data.toLowerCase()).not.toContain(readable.toLowerCase())
  }
  expect(await openPhoneExport(data, 'correct horse battery staple')).toEqual(payload)
  expect(openPhoneExport(data, 'wrong password')).rejects.toThrow('Check your Newframe password')
})

it('refuses fewer iterations, extra envelope fields, and fields outside the payload schema', async () => {
  const weak = await encrypt('pw', payload, undefined, undefined, {
    algorithm: 'PBKDF2',
    params: { iterations: 10_000 }
  })
  expect(() => receive(gzipSync(strToU8(weak)))).toThrow('Could not read the code')
  const sealed = unzip(await sealPhoneExport(payload, 'pw'))
  expect(() => receive(gzipSync(strToU8(JSON.stringify({ ...sealed, names: ['Main'] }))))).toThrow()
  const extra = await encrypt(
    'pw',
    { ...payload, vaultKey: 'secret' },
    undefined,
    undefined,
    sealed.keyMetadata
  )
  expect(openPhoneExport(extra, 'pw')).rejects.toThrow()
})

it('writes no export time into the gzip header', async () => {
  const [first, second] = await Promise.all([sealPhoneExport(payload, 'pw'), sealPhoneExport(payload, 'pw')])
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
  expect(await openPhoneExport(receive(await sealPhoneExport(withAirgap, 'pw')), 'pw')).toEqual(withAirgap)
  const unsealable = { ...payload, addressBook: { 'apiKey:sk-test': 'secret' } }
  expect(sealPhoneExport(unsealable, 'pw')).rejects.toThrow()
  const hostile = await encrypt('pw', unsealable, undefined, undefined, {
    algorithm: 'PBKDF2',
    params: { iterations: PHONE_EXPORT_ITERATIONS }
  })
  expect(openPhoneExport(hostile, 'pw')).rejects.toThrow()
  const lattice = await encrypt(
    'pw',
    { ...payload, accounts: [{ type: 'lattice', address: airgap.address, name: 'Lattice' }] },
    undefined,
    undefined,
    { algorithm: 'PBKDF2', params: { iterations: PHONE_EXPORT_ITERATIONS } }
  )
  expect(openPhoneExport(lattice, 'pw')).rejects.toThrow()
})
