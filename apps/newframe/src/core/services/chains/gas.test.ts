import { describe, expect, it } from 'bun:test'

import { parseUnits } from 'ethers'

import { createGasCalculator } from './gas.ts'

const gwei = (value: number) => Number(parseUnits(String(value), 9))
const block = (gasUsedRatio: number, ...tips: number[]) => ({
  baseFee: gwei(8),
  gasUsedRatio,
  rewards: tips.map(gwei)
})
const older = (each: ReturnType<typeof block>) => Array.from({ length: 10 }, () => each)
/** Fee history ends with the base fee of the block to come, which has no tips yet. */
const calculate = (chainId: number, blocks: Array<ReturnType<typeof block>>, nextBaseFee = gwei(8)) => {
  const next = { baseFee: nextBaseFee, rewards: [], gasUsedRatio: undefined as never }
  const fees = createGasCalculator(String(chainId)).calculateGas([...blocks, next])
  return {
    base: Number(fees.maxBaseFeePerGas),
    tip: Number(fees.maxPriorityFeePerGas),
    total: Number(fees.maxFeePerGas)
  }
}

describe('the fee suggested for the next block', () => {
  it('still covers the base fee after two full blocks', () => {
    // EIP-1559: a full block raises the base fee by at most an eighth.
    expect(calculate(1, [block(0.5, 1)], gwei(64))).toEqual({ base: gwei(81), tip: gwei(1), total: gwei(82) })
    expect(calculate(1, [block(0.5, 1)], 182).base).toBe(Math.ceil(182 * 1.125 ** 2))
  })

  it.each([
    ['is the median of recent blocks', [block(0.2, 1), block(0.3, 4), block(0.4, 2)], 2],
    ['is the median by amount, not by digits', [block(0.5, 9), block(0.5, 10), block(0.5, 11)], 10],
    ['ignores blocks that were almost empty or full', [block(0.05, 9), block(0.5, 2), block(0.95, 8)], 2],
    ['uses full blocks when there is nothing else', [block(0.01, 9), block(1, 3)], 3],
    ['looks further back rather than trust empty blocks', [block(0.5, 5), ...older(block(0.02, 1))], 5],
    ['prefers recent blocks', [block(0.5, 9), ...older(block(0.5, 1))], 1],
    ['is what the last block paid when all were empty', [block(0, 0), block(0, 2)], 2]
  ] as Array<[string, Array<ReturnType<typeof block>>, number]>)('has a tip that %s', (_how, blocks, tip) => {
    expect(calculate(1, blocks).tip).toBe(gwei(tip))
  })

  it('never tips less than the 30 gwei Polygon demands', () => {
    expect(calculate(137, [block(0.5, 1)])).toEqual({
      base: gwei(10.125),
      tip: gwei(30),
      total: gwei(40.125)
    })
    expect(calculate(137, [block(0.5, 45)]).tip).toBe(gwei(45))
  })

  it('tips the average of the busier percentile on an OP Stack chain', () => {
    expect(calculate(10, [block(0.5, 1, 2), block(0.5, 1, 6)]).tip).toBe(gwei(4))
  })
})
