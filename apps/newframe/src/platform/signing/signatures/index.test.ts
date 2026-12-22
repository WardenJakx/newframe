import { expect, it } from 'bun:test'

import { SignTypedDataVersion } from '@metamask/eth-sig-util'

import type { TypedMessage } from '../../../features/requests/contract/requests.ts'
import { identify } from './index.ts'

const Permit = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' }
]
const address = `0x${'11'.repeat(20)}`
const permit = {
  types: { Permit },
  primaryType: 'Permit',
  domain: { chainId: 1, verifyingContract: address },
  message: { owner: address, spender: address, value: '0', nonce: 0, deadline: 0 }
}
const kindOf = (data: object) =>
  identify({ data, version: SignTypedDataVersion.V4 } as unknown as TypedMessage<SignTypedDataVersion>)

it('typed data of the first version is not shown as a token permit', () => {
  expect(kindOf([{ name: 'spender', type: 'address', value: address }])).toBe('signTypedData')
})

it('typed data is shown as a token permit when it is an EIP-2612 permit', () => {
  expect(kindOf(permit)).toBe('signErc20Permit')
})

it.each([
  ['its domain names no chain', { domain: { verifyingContract: address } }],
  ['its domain names no token', { domain: { chainId: 1 } }],
  ['it lacks a field', { types: { Permit: Permit.slice(1) } }],
  ['it has a field more', { types: { Permit: [...Permit, { name: 'fee', type: 'uint256' }] } }],
  ['a field has another type', { types: { Permit: [...Permit.slice(1), { name: 'owner', type: 'bytes' }] } }],
  [
    'a field has another name',
    {
      types: {
        Permit: Permit.map((field) => (field.name === 'spender' ? { ...field, name: 'relayer' } : field))
      }
    }
  ],
  ['a field has no value', { message: { ...permit.message, value: undefined } }],
  ['it defines another type', { types: { Order: Permit } }],
  [
    'a permit is defined, but something else is signed',
    { types: { Permit, Order: Permit }, primaryType: 'Order' }
  ]
])('typed data is not shown as a token permit when %s', (_why, change) => {
  expect(kindOf({ ...permit, ...change })).toBe('signTypedData')
})
