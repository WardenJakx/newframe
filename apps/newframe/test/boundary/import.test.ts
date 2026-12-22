import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { encrypt } from '@metamask/browser-passworder'
import { HDNodeWallet, Wallet } from 'ethers'

import { PASSWORD, startCore } from '../core/index.ts'

const core = await startCore()
afterAll(() => core.stop())
beforeEach(() => core.rest())
const { tray } = core

/** Runs a command that reports through an operation, and returns how the operation ended. */
async function run(command: Record<string, unknown>) {
  const operationId = crypto.randomUUID()
  expect(await tray.command({ ...command, operationId })).toEqual({ ok: true })
  return tray.until(({ operations }) =>
    Object.values(operations).find(({ id, status }) => id === operationId && status !== 'pending')
  )
}
const exportKey = (address: string) =>
  tray.query({ type: 'account.private-key-export', accountId: address.toLowerCase() })
/** Everything an import may leave behind. */
const kept = () => {
  const signers = path.join(core.desktop.userData, 'signers')
  const state = tray.state()
  return {
    accounts: Object.keys(state.accounts),
    profiles: state.profiles.map(({ id }) => id),
    signers: Object.keys(state.signers),
    files: existsSync(signers) ? readdirSync(signers) : []
  }
}

const phrase = 'test test test test test test test test test test test junk'

describe('a keystore', () => {
  // The PBKDF2 test vector of the Web3 Secret Storage definition.
  const keystore = {
    version: 3,
    id: '3198bc9c-6672-5ab3-d995-4942343ae5b6',
    crypto: {
      cipher: 'aes-128-ctr',
      cipherparams: { iv: '6087dab2f9fdbbfaddc31a909735c1e6' },
      ciphertext: '5318b4d5bcd28de64ee5559e671353e16f075ecae9f99c7a79a38af5f869aa46',
      kdf: 'pbkdf2',
      kdfparams: {
        c: 262_144,
        dklen: 32,
        prf: 'hmac-sha256',
        salt: 'ae3cd4e7013836a3df6bd7241b12db061dbe2c6785853cce422d148a624ce0bd'
      },
      mac: '517ead924a9d0dc3124507e3393d175ce3ff7c1e96529c6c555ce9e51205e9b2'
    }
  }
  const add = (contents: object, keystorePassword = 'testpassword') =>
    run({
      type: 'signer.import',
      source: 'keystore',
      keystore: contents,
      keystorePassword,
      framePassword: PASSWORD
    })

  it('that is tampered with, or opened with the wrong password, adds nothing', async () => {
    const before = kept()
    const { crypto } = keystore
    for (const [contents, password] of [
      [keystore, 'testpassword '],
      [{ ...keystore, crypto: { ...crypto, ciphertext: crypto.ciphertext.replace('5', '4') } }],
      [{ ...keystore, crypto: { ...crypto, mac: crypto.mac.replace('5', '4') } }],
      [{ ...keystore, address: '11'.repeat(20) }]
    ] as const) {
      expect(await add(contents, password)).toMatchObject({ status: 'failed' })
    }
    expect(kept()).toEqual(before)
  })

  it('adds the key it holds', async () => {
    expect(await add(keystore)).toMatchObject({ status: 'succeeded' })
    expect(await exportKey('0x008aeeda4d805471df9b2a5b0f38a0c3bcba786b')).toEqual({
      ok: true,
      privateKey: '0x7a28b5ba57c53603b0b07b56bba752f7784bf506fa95edc395f5cf6c7514fe9d'
    })
  })
})

describe('a seed phrase', () => {
  const add = (words: string) =>
    run({ type: 'signer.import', source: 'phrase', phrase: words, framePassword: PASSWORD })

  it('with a wrong checksum adds nothing', async () => {
    const before = kept()
    expect(await add(phrase.replace('junk', 'test'))).toMatchObject({ status: 'failed' })
    expect(kept()).toEqual(before)
  })

  it('gives each account the key at its own BIP-44 path', async () => {
    const { entityRefs } = await add(phrase)
    const signerId = entityRefs?.find(({ type }) => type === 'signer')?.id
    for (const index of [0, 99]) {
      const { address, privateKey } = HDNodeWallet.fromPhrase(phrase, '', `m/44'/60'/0'/0/${index}`)
      await run({ type: 'account.create', source: 'signer', signerId, address })
      expect(await exportKey(address)).toEqual({ ok: true, privateKey })
    }
  })
})

describe('a Rabby export', () => {
  const password = 'Rabby password'
  const loose = new Wallet(`0x${'11'.repeat(32)}`)
  const child = (derivation: string) => HDNodeWallet.fromPhrase(phrase, '', derivation)
  const ledgerLive = child("m/44'/60'/7'/0/0")
  const custom = child("m/44'/60'/3'/0/23")
  const safe = '0x3333333333333333333333333333333333333333'
  const keys = { type: 'Simple Key Pair', data: [loose.privateKey] }
  const seeds = {
    type: 'HD Key Tree',
    data: {
      mnemonic: phrase,
      accountDetails: {
        [ledgerLive.address]: { hdPath: "m/44'/60'/0'/0/0", index: 7 },
        [custom.address]: { hdPath: "m/44'/60'/3'/0", index: 23 }
      }
    }
  }
  const seal = async (keyrings: object[], iterations = 10_000) =>
    JSON.stringify({
      vault: JSON.parse(
        await encrypt(password, keyrings, undefined, undefined, {
          algorithm: 'PBKDF2',
          params: { iterations }
        })
      ) as object
    })

  it('that names a Safe wallet its network does not know adds nothing, not even the other accounts', async () => {
    const before = kept()
    const data = await seal([
      keys,
      { type: 'Gnosis', data: { accounts: [safe], networkIdMap: { [safe]: '1' } } }
    ])
    expect(await run({ type: 'rabby.import', data, password })).toMatchObject({
      status: 'failed',
      error: { code: 'safe_validation_failed' }
    })
    expect(kept()).toEqual(before)
  })

  it('adds nothing if Newframe locks while it is read, even if it is unlocked again', async () => {
    const data = await seal([keys], 1_000_000)
    const before = kept()
    const operationId = crypto.randomUUID()
    await tray.command({ type: 'rabby.import', data, password, operationId })
    core.desktop.powerMonitor.emit('lock-screen')
    await run({ type: 'security.unlock', method: 'password', password: PASSWORD })
    const ended = await tray.until(({ operations }) =>
      Object.values(operations).find(({ id, status }) => id === operationId && status !== 'pending')
    )
    expect(ended).toMatchObject({ status: 'failed', error: { code: 'wallet_locked' } })
    expect(kept()).toEqual(before)
  })

  it('previews without a secret, then adds each account with the key at the path Rabby used', async () => {
    const data = await seal([keys, seeds])
    const preview = JSON.stringify(await tray.query({ type: 'rabby.preview', data, password }))
    expect(preview).toContain(custom.address)
    expect(preview).not.toContain('11'.repeat(32))
    expect(preview).not.toContain(phrase)

    expect(await run({ type: 'rabby.import', data, password })).toMatchObject({
      phase: 'imported_3_skipped_0'
    })
    for (const { address, privateKey } of [loose, ledgerLive, custom]) {
      expect(await exportKey(address)).toEqual({ ok: true, privateKey })
    }
    expect(await run({ type: 'rabby.import', data, password })).toMatchObject({
      phase: 'imported_0_skipped_3'
    })
  })
})
