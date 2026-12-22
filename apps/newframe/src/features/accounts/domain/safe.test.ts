import { describe, expect, it } from 'bun:test'

import { concat, Interface, solidityPacked } from 'ethers'

import { unpackMultiSend } from './safe.ts'

// MultiSendCallOnly v1.3.0 (canonical) and MultiSend v1.4.1, from safe-global/safe-deployments.
const callOnly = '0x40A2aCCbd92BCA938b02010E17A5b8929b49130D'
const multiSend = '0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526'
const [first, second] = [
  '0xE217abF1077eC4772E4E78Ca0802046A974cba90',
  '0x92d4Ba061336C223f774A23f9a385B7eAdFA64A6'
]

const action = (operation: number, to: string, value: bigint, data: string, length = data.length / 2 - 1) =>
  solidityPacked(['uint8', 'address', 'uint256', 'uint256', 'bytes'], [operation, to, value, length, data])
const batch = (...actions: string[]) =>
  new Interface(['function multiSend(bytes transactions)']).encodeFunctionData('multiSend', [concat(actions)])
const unpack = (data: string, to = callOnly, operation: 0 | 1 = 1) => unpackMultiSend({ to, operation, data })

describe('a batched Safe proposal', () => {
  it('is split into exactly the calls the official contract makes', () => {
    const data = batch(action(0, first, 5n, '0x'), action(1, second, 2n ** 200n, '0xa9059cbb00'))
    const calls: ReturnType<typeof unpack> = [
      { operation: 0, to: first, value: '5', data: '0x' },
      { operation: 1, to: second, value: (2n ** 200n).toString(), data: '0xa9059cbb00' }
    ]
    expect(unpack(data)).toEqual(calls)
    expect(unpack(data, multiSend.toLowerCase())).toEqual(calls)
  })

  it('is not split when it may do something other than it seems', () => {
    const honest = action(0, first, 0n, '0x1234')
    expect(unpack(batch(honest), first)).toBeUndefined()
    expect(unpack(batch(honest), callOnly, 0)).toBeUndefined()
    expect(unpack(`0xdeadbeef${batch(honest).slice(10)}`)).toBeUndefined()
    for (const packed of [
      ['0x'],
      [honest, '0x00'],
      [action(2, first, 0n, '0x')],
      [honest, action(0, second, 0n, '0x12', 2)],
      [action(0, first, 0n, '0x12', Number.MAX_SAFE_INTEGER)]
    ]) {
      expect(unpack(batch(...packed))).toBeUndefined()
    }
    expect(unpack(batch(honest).slice(0, -128))).toBeUndefined()
  })
})
