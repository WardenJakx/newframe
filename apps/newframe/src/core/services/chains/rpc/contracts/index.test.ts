import { describe, expect, it } from 'bun:test'

import { Interface } from 'ethers'

import { decodeCallData, decodeCallDataWithSignature } from './index.ts'

const recipient = '0x1111111111111111111111111111111111111111'
const contract = new Interface([
  'function transfer(address to, uint256 value)',
  'function run((address to, bytes data)[] calls, bool strict)'
])
const transfer = contract.encodeFunctionData('transfer', [recipient, 2n ** 255n])
const both = (data: string) => [
  decodeCallData(data, contract.formatJson()),
  decodeCallDataWithSignature(data, 'transfer(address to,uint256 value)')
]

describe('a call is described', () => {
  it('by the values in its bytes', () => {
    for (const described of both(transfer)) {
      expect(described).toEqual({
        selector: '0xa9059cbb',
        signature: 'transfer(address,uint256)',
        method: 'transfer',
        args: [
          { name: 'to', type: 'address', value: recipient },
          { name: 'value', type: 'uint256', value: String(2n ** 255n) }
        ]
      })
    }
    const nested = contract.encodeFunctionData('run', [[[recipient, '0x12']], true])
    expect(decodeCallData(nested, contract.formatJson())?.args.map(({ value }) => value)).toEqual([
      `${recipient},0x12`,
      'true'
    ])
  })

  // Each would show the human less than what the bytes hold.
  it.each([
    ['its bytes hold more than the description shows', `${transfer}00`],
    ['its bytes stop short', transfer.slice(0, -2)],
    [
      'an address is padded with something other than zeros',
      transfer.replace('0xa9059cbb00', '0xa9059cbbff')
    ],
    ['it calls another function', `0xdeadbeef${transfer.slice(10)}`],
    ['it is too short to name a function', '0xa9059c']
  ])('by nothing at all when %s', (_why, data) => {
    expect(both(data)).toEqual([undefined, undefined])
  })

  it.each(['not json', '[]', '{"abi":1}', '[{"type":"function"}]'])(
    'by nothing when the source gives %p',
    (abi) => {
      expect(decodeCallData(transfer, abi)).toBeUndefined()
      expect(decodeCallDataWithSignature(transfer, abi)).toBeUndefined()
    }
  )
})
