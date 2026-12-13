import { expect, it } from 'bun:test'

import { createPhoneExportReceiver, openPhoneExport } from '@newframe/schema/phoneExport'
import { lockedVault, nodeScrypt } from '@newframe/schema/test-support/phoneExport'
import { HDKey } from '@scure/bip32'
import { getAddress, Wallet } from 'ethers'

import { deriveAirGapAddresses } from '../../../platform/signing/signers/airgap/protocol.ts'
import { exportForPhone, PhoneExportError } from './phoneExport.ts'
import { lockedRefusal, NoPasswordError, PasswordConfirmationError } from './secrets.ts'

const hot = Wallet.createRandom()
const watch = '0x000000000000000000000000000000000000dEaD'
const safe = '0x5afe000000000000000000000000000000000001'
const ledger = '0x0000000000000000000000000000000000000002'
const root = HDKey.fromMasterSeed(Buffer.alloc(32, 7))
const origin = root.derive("m/44'/60'/0'")
const airgapRecord = {
  publicKey: Buffer.from(origin.publicKey!).toString('hex'),
  chainCode: Buffer.from(origin.chainCode!).toString('hex'),
  originPath: "m/44'/60'/0'",
  sourceFingerprint: root.fingerprint.toString(16).padStart(8, '0'),
  name: 'Vault'
}
const airgap = deriveAirGapAddresses(airgapRecord)[1].toLowerCase()
// The desktop's vault, locked under its password 'pw'.
const vault = await lockedVault('pw')
const password = (password: string) => ({ method: 'password', password }) as const
const touchId = { method: 'native' } as const

const account = (address: string, lastSignerType: string, extra = {}) => ({
  address,
  created: 'created',
  signer: { ring: 'signer', airgap: 'airgap-signer' }[lastSignerType] ?? '',
  profileId: 'profile',
  name: `${lastSignerType} account`,
  lastSignerType,
  ...extra
})

function setup(
  options: { password?: string; hasPassword?: boolean; airgapRecord?: boolean; touchId?: boolean } = {}
) {
  const calls = { confirm: 0, export: 0, reasons: [] as (string | undefined)[] }
  const state = {
    currentProfile: 'profile',
    appLock: { locked: false },
    accounts: {
      [hot.address.toLowerCase()]: account(hot.address.toLowerCase(), 'ring'),
      [watch.toLowerCase()]: account(watch.toLowerCase(), 'address'),
      [safe]: account(safe, 'address', { safe: { 1: {} } }),
      [airgap]: account(airgap, 'airgap'),
      [ledger]: account(ledger, 'ledger', { profileId: 'other' })
    },
    addressBook: {
      profile: {
        '0x70997970c51812dc3a010c7d01b50e0d17dc79c8': 'Ops Co-owner',
        '0xABCDEF0000000000000000000000000000000001': 'Mixed case',
        'apiKey:sk-test': 'Not an address'
      },
      other: { '0x0000000000000000000000000000000000000003': 'Other profile' }
    },
    airgap: options.airgapRecord === false ? {} : { 'airgap-signer': airgapRecord }
  }
  return {
    calls,
    ports: {
      snapshot: () => state,
      hasPassword: () => options.hasPassword ?? true,
      confirmPassword: async (confirmation: { method: string; password?: string }, reason?: string) => {
        calls.confirm++
        calls.reasons.push(reason)
        const confirmed =
          confirmation.method === 'native'
            ? options.touchId === true
            : confirmation.password === (options.password ?? 'pw')
        if (!confirmed) {
          throw new Error('Incorrect password')
        }
      },
      phoneExportVault: () => vault,
      exportSecret: async () => {
        calls.export++
        return { type: 'privateKey', value: hot.privateKey.slice(2) }
      }
    }
  }
}

function receive(frames: string[]) {
  const receiver = createPhoneExportReceiver()
  for (const frame of frames) {
    const result = receiver.receive(frame)
    if (result.complete) {
      return result.data
    }
  }
  throw new Error('incomplete')
}

it('moves the chosen accounts and the address book, keys only for hot accounts', async () => {
  const chosen = [hot.address.toLowerCase(), watch.toLowerCase(), safe, airgap]
  const frames = await exportForPhone(chosen, password('pw'), setup().ports)
  const opened = await openPhoneExport(receive(frames ?? []), 'pw', nodeScrypt)
  expect(opened).toEqual({
    version: 1,
    accounts: [
      { type: 'hot', address: hot.address, name: 'ring account', privateKey: hot.privateKey },
      { type: 'watch', address: watch, name: 'address account' },
      { type: 'safe', address: getAddress(safe), name: 'address account' },
      {
        type: 'airgap',
        address: getAddress(airgap),
        name: 'airgap account',
        publicKey: airgapRecord.publicKey,
        chainCode: airgapRecord.chainCode,
        originPath: airgapRecord.originPath,
        sourceFingerprint: airgapRecord.sourceFingerprint
      }
    ],
    addressBook: {
      '0x70997970c51812dc3a010c7d01b50e0d17dc79c8': 'Ops Co-owner',
      '0xabcdef0000000000000000000000000000000001': 'Mixed case'
    }
  })
  const [hotAccount, , , airgapAccount] = opened.accounts
  expect(hotAccount.type === 'hot' && new Wallet(hotAccount.privateKey).address).toBe(hot.address)
  if (airgapAccount.type !== 'airgap') {
    throw new Error('AirGap account did not cross as airgap')
  }
  const { publicKey, chainCode, originPath, sourceFingerprint } = airgapAccount
  expect(
    deriveAirGapAddresses({ publicKey, chainCode, originPath, sourceFingerprint, name: 'phone' })[1]
  ).toBe(getAddress(airgap))
})

it('refuses accounts outside the active profile and repeated accounts before anything else', async () => {
  const outside = setup()
  expect(exportForPhone([watch.toLowerCase(), ledger], password('pw'), outside.ports)).rejects.toThrow(
    new PhoneExportError('ledger account is not in the active profile.')
  )
  expect(exportForPhone([safe, safe], password('pw'), outside.ports)).rejects.toThrow('chosen twice')
  outside.ports.snapshot().appLock.locked = true
  expect(exportForPhone([watch.toLowerCase()], password('pw'), outside.ports)).rejects.toThrow(lockedRefusal)
  expect(outside.calls).toEqual({ confirm: 0, export: 0, reasons: [] })
})

it('names an AirGap account whose device record is missing, before any key leaves the vault', async () => {
  const missing = setup({ airgapRecord: false })
  expect(exportForPhone([hot.address.toLowerCase(), airgap], password('pw'), missing.ports)).rejects.toThrow(
    'airgap account cannot move: reconnect its AirGap device first.'
  )
  expect(missing.calls).toEqual({ confirm: 0, export: 0, reasons: [] })
})

it('builds nothing without the Newframe password, or when there is none', async () => {
  const wrong = setup({ password: 'desktop password' })
  expect(exportForPhone([watch.toLowerCase()], password('wrong'), wrong.ports)).rejects.toThrow(
    PasswordConfirmationError
  )
  expect(wrong.calls.export).toBe(0)
  const none = setup({ hasPassword: false })
  expect(exportForPhone([watch.toLowerCase()], password('anything'), none.ports)).rejects.toThrow(
    NoPasswordError
  )
  expect(none.calls).toEqual({ confirm: 0, export: 0, reasons: [] })
  expect(await exportForPhone(['missing'], password('pw'), setup().ports)).toBeUndefined()
})

it('with Touch ID, builds a code the phone opens with the password alone, and nothing when Touch ID declines', async () => {
  const approved = setup({ touchId: true })
  const frames = await exportForPhone([hot.address.toLowerCase()], touchId, approved.ports)
  expect(approved.calls.reasons).toEqual(['move accounts to your phone'])
  const data = receive(frames ?? [])
  expect((await openPhoneExport(data, 'pw', nodeScrypt)).accounts[0]).toMatchObject({
    privateKey: hot.privateKey
  })
  expect(openPhoneExport(data, 'wrong', nodeScrypt)).rejects.toThrow('Check your Newframe password')
  const declined = setup()
  expect(exportForPhone([hot.address.toLowerCase()], touchId, declined.ports)).rejects.toThrow(
    PasswordConfirmationError
  )
  expect(declined.calls.export).toBe(0)
})
