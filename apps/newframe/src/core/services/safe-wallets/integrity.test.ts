import { describe, expect, it } from 'bun:test'

import { SignTypedDataVersion } from '@metamask/eth-sig-util'
import { hashMessage, Interface, TypedDataEncoder, Wallet, ZeroHash } from 'ethers'

import type { SafeProposal } from '../../../features/accounts/domain/safe.ts'
import type { OriginalMessage } from '../../../platform/signing/signatures/digests.ts'
import {
  getSafeMessageHash,
  getSafeTypedMessage,
  packSafeSignatures,
  serviceCalldataMismatch,
  verifySafeHash
} from './integrity.ts'

const safe = '0x5afe5afE5afE5afE5afE5aFe5aFe5Afe5Afe5AfE'
const signers = ['12', '34', '56'].map((byte) => new Wallet(`0x${byte.repeat(32)}`))
const max = String(2n ** 256n - 1n)

// https://github.com/safe-global/safe-smart-account/blob/v1.4.1/contracts/Safe.sol: SAFE_TX_TYPEHASH, and
// DOMAIN_SEPARATOR_TYPEHASH, which has had a chain ID since 1.3.0.
const domain = (version: string, chainId: number) =>
  version < '1.3.0' ? { verifyingContract: safe } : { chainId, verifyingContract: safe }
const safeTx = {
  SafeTx: [
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'data', type: 'bytes' },
    { name: 'operation', type: 'uint8' },
    { name: 'safeTxGas', type: 'uint256' },
    { name: 'baseGas', type: 'uint256' },
    { name: 'gasPrice', type: 'uint256' },
    { name: 'gasToken', type: 'address' },
    { name: 'refundReceiver', type: 'address' },
    { name: 'nonce', type: 'uint256' }
  ]
}
// Every field holds its own value, and the numbers do not fit a double.
const proposal: SafeProposal = {
  safeTxHash: ZeroHash,
  safe,
  to: signers[0].address,
  value: max,
  data: '0xabcdef',
  operation: 1,
  safeTxGas: '9007199254740993',
  baseGas: '9007199254740995',
  gasPrice: '9007199254740997',
  gasToken: signers[1].address,
  refundReceiver: signers[2].address,
  nonce: '9007199254740999',
  confirmations: []
}

describe.each(['1.1.1', '1.2.0', '1.3.0', '1.4.1', '1.5.0'])('for Safe %s', (version) => {
  it.each([1, 42161])('hashes a transaction as the contract does on chain %d', (chainId) => {
    const hash = TypedDataEncoder.hash(domain(version, chainId), safeTx, proposal)
    expect(verifySafeHash(proposal, chainId, safe, version)).toMatchObject({
      status: 'mismatch',
      computedHash: hash
    })
    expect(verifySafeHash({ ...proposal, safeTxHash: hash }, chainId, safe, version).status).toBe('matched')
  })

  const mail = {
    domain: { name: 'Mail' },
    types: { Mail: [{ name: 'text', type: 'string' }] },
    message: { text: 'hi' }
  }
  it.each<[string, OriginalMessage, string]>([
    ['text', 'hello', hashMessage('hello')],
    ['bytes', '0x00ff', hashMessage(new Uint8Array([0, 255]))],
    [
      'typed data',
      {
        version: SignTypedDataVersion.V4,
        data: {
          ...mail,
          primaryType: 'Mail',
          types: { ...mail.types, EIP712Domain: [{ name: 'name', type: 'string' }] }
        }
      },
      TypedDataEncoder.hash(mail.domain, mail.types, mail.message)
    ]
  ])('wraps %s as the contract does', (_kind, message, digest) => {
    expect(getSafeMessageHash(message, 10, safe, version)).toBe(
      TypedDataEncoder.hash(
        domain(version, 10),
        { SafeMessage: [{ name: 'message', type: 'bytes' }] },
        { message: digest }
      )
    )
  })
})

it.each<[string, Partial<SafeProposal>, number, string | undefined]>([
  ['the version is unknown', {}, 1, '9.0.0'],
  ['the version is missing', {}, 1, undefined],
  ['the chain ID is not one', {}, 0, '1.4.1'],
  ['a signed field is missing', { baseGas: undefined }, 1, '1.4.1']
])('nothing is offered for signing when %s', (_why, fields, chainId, version) => {
  const incomplete = { ...proposal, ...fields }
  expect(() => getSafeTypedMessage(incomplete, chainId, safe, version)).toThrow()
  expect(verifySafeHash(incomplete, chainId, safe, version).status).toBe('unavailable')
})

describe('signatures for the contract', () => {
  const hash = `0x${'ab'.repeat(32)}`
  const owners = signers.map(({ address }) => address)
  const confirmations = signers.map((signer) => ({ signature: signer.signingKey.sign(hash).serialized }))

  it('are packed in ascending order of their owners, whatever order they came in', () => {
    const ascending = signers
      .toSorted((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1))
      .map((signer) => signer.signingKey.sign(hash).serialized.slice(2))
    expect(packSafeSignatures(hash, owners, confirmations)).toBe(`0x${ascending.join('')}`)
    expect(packSafeSignatures(hash, owners, confirmations.toReversed())).toBe(`0x${ascending.join('')}`)
  })

  it('are refused from anyone but a current owner, and from one owner twice', () => {
    expect(() => packSafeSignatures(hash, owners.slice(1), confirmations)).toThrow()
    expect(() => packSafeSignatures(ZeroHash, owners, confirmations)).toThrow()
    expect(() => packSafeSignatures(hash, owners, [confirmations[0], confirmations[0]])).toThrow()
    expect(() => packSafeSignatures(hash, owners, [{ ...confirmations[0], owner: owners[1] }])).toThrow()
  })
})

it.each<[types: string[], actual: unknown[], claimed: string[], mismatch: boolean]>([
  [['address', 'uint256'], [safe, 2n ** 255n], [safe, String(2n ** 255n)], false],
  [['address', 'uint256'], [safe, 2n], [safe, '1'], true],
  [['bool'], [true], ['true'], false],
  [['bool'], [true], ['false'], true],
  [['bytes32', 'string', 'int8'], [ZeroHash, 'a', -1], [ZeroHash, 'a', '-1'], false],
  // Too vague to compare, so it is no evidence of tampering.
  [['bool'], [true], ['yes'], false],
  [['uint256[]'], [[1n]], ['2'], false],
  [['uint256'], [1n], ['one'], false]
])('a description of call(%p) %p as %p disagrees with its bytes: %p', (types, actual, claimed, mismatch) => {
  const data = new Interface([`function call(${types.join(',')})`]).encodeFunctionData('call', actual)
  const parameters = types.map((type, index) => ({ name: '', type, value: claimed[index] }))
  expect(serviceCalldataMismatch({ ...proposal, data, dataDecoded: { method: 'call', parameters } })).toBe(
    mismatch
  )
})
