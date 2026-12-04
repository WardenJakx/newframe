import { describe, expect, it } from 'bun:test'

import type { PhoneExport } from '@newframe/schema/phoneExport'
import { HDNodeWallet, Mnemonic, Wallet } from 'ethers'

import { verifyAccounts } from './verify.ts'

const key = Wallet.createRandom()
const phrase = Mnemonic.fromPhrase('test test test test test test test test test test test junk')
const root = HDNodeWallet.fromMnemonic(phrase, 'm')
const account = root.derivePath("44'/60'/0'")
const airgap = {
  type: 'airgap' as const,
  name: 'AirGap vault',
  address: account.deriveChild(0).deriveChild(3).address,
  publicKey: account.publicKey.slice(2),
  chainCode: account.chainCode.slice(2),
  originPath: "m/44'/60'/0'",
  sourceFingerprint: root.fingerprint.slice(2)
}
const payload = (accounts: PhoneExport['accounts']): PhoneExport => ({
  version: 1,
  accounts,
  addressBook: {}
})

describe('the phone derives every imported address again', () => {
  it('accepts keys and AirGap accounts whose addresses it derives itself', () => {
    expect(() =>
      verifyAccounts(
        payload([{ type: 'hot', name: 'Main', address: key.address, privateKey: key.privateKey }, airgap])
      )
    ).not.toThrow()
  })

  it('refuses the whole import when one address does not match', () => {
    const other = Wallet.createRandom().address
    expect(() =>
      verifyAccounts(payload([{ type: 'hot', name: 'Main', address: other, privateKey: key.privateKey }]))
    ).toThrow('Nothing was imported')
    expect(() => verifyAccounts(payload([{ ...airgap, address: other }]))).toThrow('Nothing was imported')
  })
})
