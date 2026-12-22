import { describe, expect, it } from 'bun:test'

import { encrypt } from '@metamask/browser-passworder'
import { HDNodeWallet } from 'ethers'

import { decodeRabbySnapshot } from './format.ts'

const phrase = 'test test test test test test test test test test test junk'
const password = 'Rabby password'
const one = `0x${'11'.repeat(20)}`
const two = `0x${'22'.repeat(20)}`
const base = "m/44'/60'/0'/0"
const account = HDNodeWallet.fromPhrase(phrase, '', `${base}/3`)

/** What Rabby writes: its keyrings, encrypted by the library Rabby itself uses. */
async function seal(keyrings: unknown, rest: object = {}, vault: object = {}) {
  const sealed = await encrypt(password, keyrings, undefined, undefined, {
    algorithm: 'PBKDF2',
    params: { iterations: 10_000 }
  })
  return JSON.stringify({ vault: { ...(JSON.parse(sealed) as object), ...vault }, ...rest })
}
const watch = { type: 'Watch Address', data: { accounts: [one] } }
const seed = (accountDetails: object, extra: object = {}) => ({
  type: 'HD Key Tree',
  data: { mnemonic: phrase, accountDetails, ...extra }
})

describe('a Rabby export', () => {
  it('names accounts by their alias, and says what is left behind', async () => {
    const data = await seal([watch, { type: 'Watch Address', data: { accounts: [two] } }], {
      alianNames: [
        { address: one, name: 'Savings' },
        { address: account.address, name: 'Not exported' }
      ],
      whitelist: [two]
    })
    const { accounts, unsupportedMetadata } = await decodeRabbySnapshot(data, password)
    expect(accounts.map(({ name }) => name)).toEqual(['Savings', 'Rabby Watch Account'])
    expect(unsupportedMetadata).toEqual(['Recipient whitelist'])
  })

  // Each hardware keyring of Rabby records the path of an account in its own way.
  it.each<[string, object, string | undefined]>([
    ['Ledger Hardware', { accountDetails: { [one]: { hdPath: `${base}/8`, index: 8 } } }, `${base}/8`],
    ['Trezor Hardware', { hdPath: base, paths: { [one]: 4 } }, `${base}/4`],
    ['Onekey Hardware', { hdPath: base, paths: { [one]: 5 }, accountDetails: {} }, `${base}/5`],
    [
      'QR Hardware Wallet Device',
      { hdPath: "m/44'/60'/0'", keyringMode: 'hd', indexes: { [one]: 6 }, childrenPath: '0/*' },
      `${base}/6`
    ],
    [
      'QR Hardware Wallet Device',
      { hdPath: '', keyringMode: 'pubkey', paths: { [one]: `${base}/7` } },
      `${base}/7`
    ],
    ['QR Hardware Wallet Device', { hdPath: '', keyringMode: 'hd' }, undefined]
  ])('keeps the path of a %s account, which can only be watched', async (type, record, derivationPath) => {
    const data = await seal([{ type, data: { accounts: [one], ...record } }])
    const [imported] = (await decodeRabbySnapshot(data, password)).accounts
    expect(imported).toMatchObject({ address: one, kind: 'hardware' })
    expect(imported.source?.derivationPath).toBe(derivationPath)
    expect(imported.secret).toBeUndefined()
  })

  it('joins the networks of one Safe wallet', async () => {
    const on = (chain: string) => ({
      type: 'Gnosis',
      data: { accounts: [one], networkIdsMap: { [one]: [chain, '1'] } }
    })
    const { accounts } = await decodeRabbySnapshot(await seal([on('137'), on('10')]), password)
    expect(accounts.map(({ chainIds }) => chainIds)).toEqual([[137, 1, 10]])
  })

  it('that Rabby encrypted before it wrote down its key derivation still opens', async () => {
    const old = JSON.parse(await seal([watch])) as { vault: { keyMetadata?: object } }
    delete old.vault.keyMetadata
    const { accounts } = await decodeRabbySnapshot(JSON.stringify(old), password)
    expect(accounts.map(({ address }) => address)).toEqual([one])
  })

  it.each<[string, unknown, object?, object?]>([
    ['an address its seed phrase does not give', [seed({ [one]: { hdPath: base, index: 3 } })]],
    [
      'a public key its seed phrase does not give',
      [seed({ [account.address]: { hdPath: base, index: 3 } }, { publicKey: account.publicKey })]
    ],
    [
      'a seed phrase that is none',
      [seed({ [account.address]: { hdPath: base, index: 3 } }, { mnemonic: 'test' })]
    ],
    ['a seed phrase without accounts', [seed({})]],
    ['an index outside BIP-32', [seed({ [account.address]: { hdPath: base, index: 2 ** 31 } })]],
    ['a path that is none', [seed({ [account.address]: { hdPath: `${base}/x`, index: 3 } })]],
    ['a private key that is none', [{ type: 'Simple Key Pair', data: ['11'.repeat(31)] }]],
    ['a private key of zero', [{ type: 'Simple Key Pair', data: ['00'.repeat(32)] }]],
    ['the same account twice', [watch, watch]],
    ['an address that is none', [{ type: 'Watch Address', data: { accounts: ['0x1234'] } }]],
    ['a Safe wallet on no network', [{ type: 'Gnosis', data: { accounts: [one] } }]],
    [
      'a Safe wallet on a network that is none',
      [{ type: 'Gnosis', data: { accounts: [one], networkIdMap: { [one]: '-1' } } }]
    ],
    ['a kind of wallet we do not know', [watch, { type: 'Smart Wallet', data: {} }]],
    ['no wallets', []],
    ['something other than wallets', { type: 'Watch Address' }],
    [
      'a key derivation made to hang us',
      [watch],
      {},
      { keyMetadata: { algorithm: 'PBKDF2', params: { iterations: 100_000_000 } } }
    ],
    ['a salt too short', [watch], {}, { salt: 'AAAA' }],
    ['an IV too short', [watch], {}, { iv: 'AAAA' }],
    ['a changed ciphertext', [watch], {}, { data: Buffer.alloc(64).toString('base64') }],
    ['an alias too long to show', [watch], { alianNames: [{ address: one, name: 'a'.repeat(129) }] }]
  ])('with %s is refused whole', async (...[, keyrings, rest, vault]) => {
    await expect(decodeRabbySnapshot(await seal(keyrings, rest, vault), password)).rejects.toThrow(
      'Rabby export'
    )
  })

  it.each([
    ['nothing', ''],
    ['no JSON', '{'],
    ['no vault', '{}'],
    ['more than it may hold', JSON.stringify({ padding: 'x'.repeat(2_000_000) })]
  ])('that is %s is refused', async (_what, data) => {
    await expect(decodeRabbySnapshot(data, password)).rejects.toThrow('Rabby export')
  })

  it('does not open with another password', async () => {
    const data = await seal([watch])
    for (const guess of ['', 'Rabby Password', `${password} `]) {
      await expect(decodeRabbySnapshot(data, guess)).rejects.toThrow('Rabby export')
    }
  })
})
