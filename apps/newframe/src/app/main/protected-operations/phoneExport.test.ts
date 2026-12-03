import { expect, it } from 'bun:test'

import { createPhoneExportReceiver, openPhoneExport } from '@newframe/schema/phoneExport'
import { getAddress, Wallet } from 'ethers'

import { exportForPhone } from './phoneExport.ts'

const hot = Wallet.createRandom()
const watch = '0x000000000000000000000000000000000000dEaD'
const safe = '0x5afe000000000000000000000000000000000001'
const account = (address: string, lastSignerType: string, extra = {}) => ({
  address,
  created: 'created',
  signer: lastSignerType === 'ring' ? 'signer' : '',
  profileId: 'profile',
  name: `${lastSignerType} account`,
  lastSignerType,
  ...extra
})
const state = {
  currentProfile: 'profile',
  appLock: { locked: false },
  accounts: {
    [hot.address.toLowerCase()]: account(hot.address.toLowerCase(), 'ring'),
    [watch.toLowerCase()]: account(watch.toLowerCase(), 'address'),
    [safe]: account(safe, 'address', { safe: { 1: {} } }),
    other: account('0x0000000000000000000000000000000000000002', 'ledger')
  },
  addressBook: { profile: { '0x70997970c51812dc3a010c7d01b50e0d17dc79c8': 'Ops Co-owner' }, other: {} }
}

function ports(password: string) {
  return {
    snapshot: () => state,
    confirmPassword: async (confirmation: { method: string; password?: string }) => {
      if (confirmation.method !== 'password' || confirmation.password !== password) {
        throw new Error('Incorrect password')
      }
    },
    exportSecret: async () => ({ type: 'privateKey', value: hot.privateKey.slice(2) })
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
  const chosen = [hot.address.toLowerCase(), watch.toLowerCase(), safe]
  const frames = await exportForPhone(chosen, 'desktop password', ports('desktop password'))
  const opened = await openPhoneExport(receive(frames ?? []), 'desktop password')
  expect(opened).toEqual({
    version: 1,
    accounts: [
      { type: 'hot', address: hot.address, name: 'ring account', privateKey: hot.privateKey },
      { type: 'watch', address: watch, name: 'address account' },
      { type: 'safe', address: getAddress(safe), name: 'address account' }
    ],
    addressBook: { '0x70997970c51812dc3a010c7d01b50e0d17dc79c8': 'Ops Co-owner' }
  })
  expect(new Wallet(opened.accounts[0].type === 'hot' ? opened.accounts[0].privateKey : '').address).toBe(
    hot.address
  )
})

it('builds nothing without the Newframe password', async () => {
  expect(exportForPhone([watch.toLowerCase()], 'wrong', ports('desktop password'))).rejects.toThrow(
    'Password or Touch ID did not match.'
  )
  expect(await exportForPhone(['missing'], 'desktop password', ports('desktop password'))).toBeUndefined()
})
