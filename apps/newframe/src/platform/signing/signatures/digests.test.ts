import { describe, expect, it } from 'bun:test'

import { SignTypedDataVersion } from '@metamask/eth-sig-util'
import { hexlify, MaxUint256, toUtf8Bytes, TypedDataEncoder } from 'ethers'

import type { TypedMessage } from '../../../features/requests/contract/requests.ts'
import { getCalldataDigest, getEip712Digests, getOriginalMessageDigest } from './digests.ts'

const { V1, V3, V4 } = SignTypedDataVersion
const typed = (data: unknown, version: SignTypedDataVersion = V4) => ({ data, version }) as TypedMessage

// The example of EIP-712, whose hashes are published with it.
const mail = {
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' }
    ],
    Person: [
      { name: 'name', type: 'string' },
      { name: 'wallet', type: 'address' }
    ],
    Mail: [
      { name: 'from', type: 'Person' },
      { name: 'to', type: 'Person' },
      { name: 'contents', type: 'string' }
    ]
  },
  primaryType: 'Mail',
  domain: {
    name: 'Ether Mail',
    version: '1',
    chainId: 1,
    verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC'
  },
  message: {
    from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' },
    to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' },
    contents: 'Hello, Bob!'
  }
}
const digest = '0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2'

describe('typed data', () => {
  it.each([V3, V4])('hashes to the values EIP-712 publishes (%s)', (version) => {
    expect(getEip712Digests(typed(mail, version))).toEqual({
      eip712Digest: digest,
      domainHash: '0xf2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090f',
      messageHash: '0xc52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e'
    })
    expect(getOriginalMessageDigest(typed(mail, version))).toBe(digest)
  })

  it('with nested arrays, empty arrays and extreme numbers hashes as ethers hashes it', () => {
    const types = {
      Leg: [
        { name: 'route', type: 'address[2][]' },
        { name: 'delta', type: 'int256' }
      ],
      Order: [
        { name: 'legs', type: 'Leg[]' },
        { name: 'amount', type: 'uint256' },
        { name: 'data', type: 'bytes' },
        { name: 'salt', type: 'bytes32' },
        { name: 'partial', type: 'bool' },
        { name: 'empty', type: 'uint8[]' }
      ]
    }
    const domain = { salt: `0x${'ab'.repeat(32)}` }
    const address = mail.message.to.wallet
    const message = {
      legs: [
        { route: [[address, address]], delta: '-1' },
        { route: [], delta: String(-(2n ** 255n)) }
      ],
      amount: MaxUint256.toString(),
      data: '0x00ff',
      salt: `0x${'01'.repeat(32)}`,
      partial: false,
      empty: []
    }
    const EIP712Domain = [{ name: 'salt', type: 'bytes32' }]
    const data = { types: { ...types, EIP712Domain }, primaryType: 'Order', domain, message }
    expect(getEip712Digests(typed(data))).toEqual({
      eip712Digest: TypedDataEncoder.hash(domain, types, message),
      domainHash: TypedDataEncoder.hashDomain(domain),
      messageHash: TypedDataEncoder.from(types).hash(message)
    })
  })

  it.each([
    ['of the first version, which has none', typed([{ type: 'string', name: 'a', value: 'b' }], V1)],
    ['that only signs its domain', typed({ ...mail, primaryType: 'EIP712Domain' })],
    ['without its primary type', typed({ ...mail, primaryType: 'Letter' })],
    ['missing a field', typed({ ...mail, message: { contents: 'Hello, Bob!', from: { name: 'Cow' } } })],
    [
      'with a number its type cannot hold',
      typed({ ...mail, domain: { ...mail.domain, chainId: `0x1${'0'.repeat(64)}` } })
    ]
  ])('%s shows no digest', (_why, message) => {
    expect(getEip712Digests(message)).toBeUndefined()
  })

  it('of the first version hashes to the value eth-sig-util publishes', () => {
    const data = [{ type: 'string', name: 'message', value: 'Hi, Alice!' }]
    expect(getOriginalMessageDigest(typed(data, V1))).toBe(
      '0x14b9f24872e28cc49e72dc104d7380d8e0ba84a3fe2e712704bcac66a5702bd5'
    )
  })

  it.each([
    ['V1', mail],
    ['V3', [{ type: 'string', name: 'a', value: 'b' }]],
    ['V5', mail]
  ])('that is not what its version %s says is refused', (version, data) => {
    expect(() => getOriginalMessageDigest(typed(data, version as SignTypedDataVersion))).toThrow()
  })
})

it('a personal message hashes to its known EIP-191 digest, given as text or as bytes', () => {
  const text = 'hello world'
  for (const message of [text, hexlify(toUtf8Bytes(text))]) {
    expect(getOriginalMessageDigest(message)).toBe(
      '0xd9eba16ed0ecae432b71fe008c98cc872bb4cc214d3220a36f365326cf807d68'
    )
  }
})

it('calldata hashes with its length, as ERC-8213 defines', () => {
  expect(
    getCalldataDigest(
      '0xa9059cbb0000000000000000000000004675c7e5baafbffbca748158becba61ef3b0a2630000000000000000000000000000000000000000000000000de0b6b3a7640000'
    )
  ).toBe('0x812cee5d9cc7461c04bbcd7b70af9c28b243ac5d74d3453b008b93b7dac69985')
})
