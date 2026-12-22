import { describe, expect, it } from 'bun:test'

import { SignTypedDataVersion } from '@metamask/eth-sig-util'
import { MaxUint256, TypedDataEncoder } from 'ethers'

import type { TypedMessage } from '../../../features/requests/contract/requests.ts'
import {
  formatErc7730TypedData,
  getEip712EncodeType,
  getEip712EncodeTypeHash,
  type Erc7730Descriptor
} from './erc7730.ts'

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const router = '0x1111111254EEB25477B68fb85Ed929f73A960582'
const owner = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

const permit = {
  types: {
    Permit: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
      { name: 'deadline', type: 'uint256' }
    ]
  },
  primaryType: 'Permit',
  domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: usdc.toLowerCase() },
  message: { owner, spender: router.toLowerCase(), value: '1500000', nonce: 1, deadline: 1_700_000_000 }
}
const permitKey = 'Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)'
const token = { name: 'USD Coin', ticker: 'USDC', decimals: 6 }
type Fields = NonNullable<NonNullable<NonNullable<Erc7730Descriptor['display']>['formats']>[string]['fields']>

const fields: Fields = [
  { path: 'spender', label: 'Spender', format: 'addressName' },
  { path: 'value', label: 'Amount', format: 'tokenAmount' },
  { path: 'deadline', label: 'Expires', format: 'date', params: { encoding: 'timestamp' } }
]
const describePermit = (
  shown = fields,
  rest: Erc7730Descriptor = {},
  key = permitKey
): Erc7730Descriptor => ({
  context: { eip712: { domain: { name: 'USD Coin' }, deployments: [{ chainId: 1, address: usdc }] } },
  metadata: { token },
  display: {
    formats: {
      [key]: {
        intent: 'Permit token spend',
        interpolatedIntent: 'Permit {spender} to spend {value}',
        fields: shown
      }
    }
  },
  ...rest
})
const show = (descriptor: Erc7730Descriptor, data: object = permit, version = SignTypedDataVersion.V4) =>
  formatErc7730TypedData({ data, version } as unknown as TypedMessage, descriptor)
/** What one field reads as, for a permit of `value`. */
const reads = (field: Fields[number], value: unknown, rest: Erc7730Descriptor = {}) =>
  show(describePermit([{ path: 'value', ...field }], rest), {
    ...permit,
    message: { ...permit.message, value }
  })?.rows.map((row) => row.value)

describe('an ERC-7730 description', () => {
  it('reads as the descriptor says, with the values that are signed', () => {
    const display = show(describePermit())
    expect(display?.title).toBe('Permit token spend')
    expect(display?.summary).toBe(`Permit ${router} to spend 1.5 USDC`)
    expect(display?.rows.map(({ label, value }) => [label, value])).toEqual([
      ['Spender', router],
      ['Amount', '1.5 USDC'],
      ['Expires', '2023-11-14T22:13:20.000Z']
    ])
  })

  const domain = (change: object) => ({ data: { ...permit, domain: { ...permit.domain, ...change } } })
  it.each<[string, { descriptor?: Erc7730Descriptor; data?: object; version?: SignTypedDataVersion }]>([
    ['another chain', domain({ chainId: 10 })],
    ['another contract', domain({ verifyingContract: router })],
    ['no contract', domain({ verifyingContract: undefined })],
    ['another domain name', domain({ name: 'USD C0in' })],
    // The descriptor says `value` where the contract would read `nonce`.
    [
      'fields in another order',
      {
        descriptor: describePermit(
          fields,
          {},
          permitKey.replace('uint256 value,uint256 nonce', 'uint256 nonce,uint256 value')
        )
      }
    ],
    [
      'a field with another type',
      { descriptor: describePermit(fields, {}, permitKey.replace('uint256 value', 'uint128 value')) }
    ],
    [
      'another primary type',
      { descriptor: describePermit(fields, {}, permitKey.replace('Permit', 'Allow')) }
    ],
    [
      'a field the data does not have',
      { descriptor: describePermit([...fields, { path: 'fee', label: 'Fee' }]) }
    ],
    [
      'a value the descriptor does not allow',
      { descriptor: describePermit([...fields, { path: 'nonce', visible: { mustMatch: [0] } }]) }
    ],
    [
      'data of the first version',
      { data: [{ type: 'string', name: 'a', value: 'b' }], version: SignTypedDataVersion.V1 }
    ]
  ])('is not shown for %s', (_why, { descriptor = describePermit(), data, version }) => {
    expect(show(descriptor, data, version)).toBeUndefined()
  })

  it('falls back to its title when the summary names a value that is not shown', () => {
    const display = show(describePermit([fields[0]]))
    expect(display).toMatchObject({ title: 'Permit token spend' })
    expect(display?.summary).toBeUndefined()
  })

  it.each<[string, Fields[number], unknown, string]>([
    [
      'a token amount',
      { format: 'tokenAmount' },
      MaxUint256.toString(),
      `${MaxUint256.toString().slice(0, -6)}.${MaxUint256.toString().slice(-6)} USDC`
    ],
    [
      'an amount at the threshold',
      { format: 'tokenAmount', params: { threshold: '0x64', message: 'All' } },
      '100',
      'All USDC'
    ],
    [
      'an amount below the threshold',
      { format: 'tokenAmount', params: { threshold: '0x64', message: 'All' } },
      '99',
      '0.000099 USDC'
    ],
    ['a duration', { format: 'duration' }, 8250, '02:17:30'],
    ['a unit', { format: 'unit', params: { base: 'h', decimals: 1 } }, 36, '3.6 h'],
    ['a block height', { format: 'date', params: { encoding: 'blockheight' } }, 19332140, 'Block 19332140'],
    ['a moment too far away to name', { format: 'date' }, MaxUint256.toString(), MaxUint256.toString()],
    ['a raw value', { format: 'raw' }, '7', '7']
  ])('reads %s as the ERC defines', (_what, field, value, expected) => {
    expect(reads(field, value)).toEqual([expected])
  })

  it('names an enum value, and shows the value itself when the enum lacks it', () => {
    const rest = { metadata: { enums: { rate: { 1: 'stable', 2: 'variable' } } } }
    const field = { format: 'enum', params: { $ref: '$.metadata.enums.rate' } }
    expect(reads(field, '2', rest)).toEqual(['variable'])
    expect(reads(field, '3', rest)).toEqual(['3'])
  })

  it('shows every item of a list, and hides only what the rules hide', () => {
    const data = {
      types: {
        Batch: [{ name: 'items', type: 'Item[]' }],
        Item: [
          { name: 'to', type: 'address' },
          { name: 'fee', type: 'uint256' }
        ]
      },
      primaryType: 'Batch',
      domain: {},
      message: {
        items: [
          { to: router, fee: 0 },
          { to: owner, fee: 5 }
        ]
      }
    }
    const descriptor = {
      display: {
        definitions: { to: { label: 'To', format: 'addressName' } },
        formats: {
          'Batch(Item[] items)Item(address to,uint256 fee)': {
            intent: 'Batch',
            fields: [
              {
                path: 'items',
                fields: [
                  { path: 'to', $ref: '$.display.definitions.to' },
                  { path: 'fee', label: 'Fee', visible: { ifNotIn: [0] } }
                ]
              },
              { path: 'items.[].to', label: 'All' },
              { path: 'items.[0].to', label: 'First' },
              { path: 'items.[-1].to', label: 'Last' }
            ]
          }
        }
      }
    }
    expect(show(descriptor, data)?.rows.map(({ label, value }) => [label, value])).toEqual([
      ['To', router],
      ['To', owner],
      ['Fee', '5'],
      ['All', `${router}, ${owner}`],
      ['First', router],
      ['Last', owner]
    ])
  })
})

it('a type is encoded as EIP-712 says: the primary type first, then what it uses by name', () => {
  const types = {
    Order: [
      { name: 'legs', type: 'Zebra[2][]' },
      { name: 'maker', type: 'Apple' }
    ],
    Zebra: [{ name: 'core', type: 'Core' }],
    Core: [{ name: 'id', type: 'uint256' }],
    Apple: [{ name: 'core', type: 'Core' }]
  }
  const expected = TypedDataEncoder.from(types).encodeType('Order')
  const received = { ...types, EIP712Domain: [], Unused: [] }
  expect(getEip712EncodeType(received, 'Order')).toBe(expected)
  // The permit type hash every EIP-2612 token carries.
  expect(getEip712EncodeTypeHash(permit.types, 'Permit')).toBe(
    '0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9'
  )
})
