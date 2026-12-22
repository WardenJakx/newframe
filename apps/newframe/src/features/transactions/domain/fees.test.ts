import { describe, expect, it } from 'bun:test'

import { parseEther, parseUnits } from 'ethers'

import { applyTransactionAdjustments } from './approval.ts'
import {
  limitTransactionFee,
  maxTotalTransactionFee,
  totalTransactionFee,
  transactionFeePreset,
  type TransactionFeeField,
  type TransactionFeeValues
} from './fees.ts'

const gwei = (value: number) => parseUnits(String(value), 9)
const hex = (value: bigint) => `0x${value.toString(16)}`

describe('the most a transaction may cost', () => {
  it.each([
    [1, '2'],
    ['0x1', '2'],
    ['8453', '2'],
    [42161, '2'],
    ['0xfa', '250'],
    [137, '50'],
    [undefined, '50']
  ])('on chain %p is %s of its native currency', (chainId, limit) => {
    expect(maxTotalTransactionFee(chainId)).toBe(parseEther(limit))
  })

  it('counts the tip, on top of the base fee', () => {
    expect(totalTransactionFee({ gasPrice: gwei(7), gasLimit: 21_000n })).toBe(147_000_000_000_000n)
    expect(totalTransactionFee({ baseFee: gwei(4), priorityFee: gwei(3), gasLimit: 21_000n })).toBe(
      147_000_000_000_000n
    )
  })
})

describe('a fee the human enters', () => {
  const dynamic = { baseFee: gwei(300), priorityFee: gwei(300), gasLimit: 250_000n }
  // On mainnet, 2 ETH over 250,000 gas is 8,000 gwei a unit.
  it.each<[TransactionFeeField, bigint, TransactionFeeValues, number, bigint]>([
    ['baseFee', gwei(7_700), dynamic, 1, gwei(7_700)],
    ['baseFee', gwei(7_701), dynamic, 1, gwei(7_700)],
    ['priorityFee', gwei(9_000), dynamic, 1, gwei(7_700)],
    ['gasPrice', gwei(8_001), { gasPrice: 1n, gasLimit: 250_000n }, 1, gwei(8_000)],
    ['gasPrice', gwei(50_000), { gasPrice: 1n, gasLimit: 21_000n }, 137, gwei(9_999)],
    ['baseFee', gwei(50_000), { baseFee: 0n, gasLimit: 21_000n }, 137, gwei(9_999)],
    ['gasLimit', 9_000_000n, { gasPrice: gwei(1_000), gasLimit: 0n }, 1, 2_000_000n],
    ['gasLimit', 9_000_000n, { baseFee: gwei(600), priorityFee: gwei(400), gasLimit: 0n }, 1, 2_000_000n],
    ['gasLimit', 99_000_000n, { gasPrice: 1n, gasLimit: 0n }, 1, 12_500_000n],
    ['gasLimit', 21_000n, { gasPrice: 0n, gasLimit: 0n }, 1, 21_000n],
    ['baseFee', -1n, dynamic, 1, 0n]
  ])('for %s, of %i, is brought within the limits', (field, requested, current, chainId, allowed) => {
    expect(limitTransactionFee(field, requested, current, chainId)).toBe(allowed)
  })

  it('stays within the limits when a preset is chosen, whatever the node recommends', () => {
    const huge = hex(gwei(1_000_000))
    const recommended = {
      levels: { asap: huge },
      fees: { maxBaseFeePerGas: huge, maxPriorityFeePerGas: huge }
    }
    for (const current of [dynamic, { gasPrice: gwei(1), gasLimit: 250_000n }]) {
      const chosen = transactionFeePreset(current, recommended, 'asap', 1)
      expect(totalTransactionFee(chosen)).toBeLessThanOrEqual(parseEther('2'))
      expect(chosen.gasLimit).toBe(current.gasLimit)
    }
    expect(transactionFeePreset(dynamic, undefined, 'slow')).toEqual({
      ...dynamic,
      baseFee: gwei(255),
      priorityFee: gwei(255)
    })
  })
})

describe('fees sent with an approval', () => {
  const legacy = { chainId: '0x1', type: '0x0', gasLimit: hex(250_000n), gasPrice: hex(gwei(1)) }
  const dynamic = {
    chainId: '0x1',
    type: '0x2',
    gasLimit: hex(250_000n),
    maxFeePerGas: hex(gwei(2)),
    maxPriorityFeePerGas: hex(gwei(1))
  }

  it('are accepted up to the limit, and refused one unit above it', () => {
    const most = { gasPrice: hex(gwei(8_000)) }
    expect(applyTransactionAdjustments(legacy, most)).toEqual({ ...legacy, ...most })
    expect(applyTransactionAdjustments(dynamic, { maxFeePerGas: hex(gwei(8_000)) }).maxFeePerGas).toBe(
      hex(gwei(8_000))
    )
    const polygon = { ...legacy, chainId: '0x89', gasLimit: '0x5208' }
    for (const [transaction, adjustments] of [
      [legacy, { gasPrice: hex(gwei(8_000) + 1n) }],
      [legacy, { gasLimit: hex(12_500_001n) }],
      [polygon, { gasPrice: hex(gwei(9_999) + 1n) }],
      [dynamic, { maxFeePerGas: hex(gwei(8_000) + 1n) }],
      [dynamic, { maxPriorityFeePerGas: hex(gwei(2) + 1n) }]
    ] as const) {
      expect(() => applyTransactionAdjustments(transaction, adjustments)).toThrow('exceed fee limits')
    }
  })

  it('are refused when they belong to another type of transaction', () => {
    for (const [transaction, adjustments] of [
      [legacy, { maxFeePerGas: '0x1' }],
      [legacy, { maxPriorityFeePerGas: '0x1' }],
      [dynamic, { gasPrice: '0x1' }]
    ] as const) {
      expect(() => applyTransactionAdjustments(transaction, adjustments)).toThrow('fee model')
    }
  })
})
