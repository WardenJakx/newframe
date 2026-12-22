import { expect, it } from 'bun:test'

import { HDNodeWallet } from 'ethers'

import { Derivation, deriveHDAccounts, getDerivationPath } from './derive.ts'

const phrase = 'test test test test test test test test test test test junk'
const node = (path: string) => HDNodeWallet.fromPhrase(phrase, '', path)

function derive(publicKey: string, chainCode: string) {
  let result: { error?: Error | null; addresses?: string[] } = {}
  deriveHDAccounts(publicKey, chainCode, (error, addresses) => {
    result = { error, addresses }
  })
  return result
}

it.each([
  [Derivation.standard, "44'/60'/0'/0/7"],
  [Derivation.legacy, "44'/60'/0'/7"],
  [Derivation.testnet, "44'/1'/0'/0/7"]
])('the %s accounts of a device are those at their own paths', (derivation, path) => {
  // A device exports the public key at the path without its last index.
  const { publicKey, chainCode } = node(`m/${getDerivationPath(derivation).replace(/\/$/, '')}`)
  const { addresses } = derive(publicKey.slice(2), chainCode.slice(2))
  expect(addresses).toHaveLength(100)
  expect(getDerivationPath(derivation, 7)).toBe(path)
  for (const index of [0, 7, 99]) {
    expect(addresses?.[index]).toBe(node(`m/${getDerivationPath(derivation, index)}`).address)
  }
})

it('a Ledger Live account varies the account, not the address', () => {
  expect(getDerivationPath(Derivation.live, 0)).toBe("44'/60'/0'/0/0")
  expect(getDerivationPath(Derivation.live, 24)).toBe("44'/60'/24'/0/0")
})

it('a public key that is not on the curve gives an error and no addresses', () => {
  const { error, addresses } = derive(`02${'ff'.repeat(32)}`, '00'.repeat(32))
  expect(error).toBeInstanceOf(Error)
  expect(addresses).toBeUndefined()
})
