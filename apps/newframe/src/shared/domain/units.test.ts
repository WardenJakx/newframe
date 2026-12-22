import { describe, expect, it } from 'bun:test'

import { formatUnits as ethersFormat, MaxUint256, parseUnits as ethersParse } from 'ethers'

import { formatUnits, isUnlimited, parseUnits, toBigInt } from './units.ts'

describe('an amount the human types', () => {
  it.each([
    ['1', 18],
    ['0.000001', 6],
    ['123456789.123456789012345678', 18],
    ['.5', 2],
    ['7', 0],
    ['-1.25', 2]
  ] as const)('%s with %i decimals is read as ethers reads it', (amount, decimals) => {
    expect(parseUnits(amount, decimals)).toBe(ethersParse(amount, decimals))
  })

  it('never becomes more than was typed', () => {
    expect(parseUnits('0.0000019', 6)).toBe(1n)
    expect(parseUnits('9.99', 0)).toBe(9n)
    expect(parseUnits('1e-7', 6)).toBe(0n)
  })

  it('reads the exponents JavaScript prints for very large and very small numbers', () => {
    expect(parseUnits(1.5e21, 2)).toBe(15n * 10n ** 22n)
    expect(parseUnits(2.5e-7, 9)).toBe(250n)
  })

  it.each([
    '',
    '.',
    ' ',
    '1,5',
    '1.2.3',
    '0x',
    '0xzz',
    '--1',
    '1 000',
    'NaN',
    'Infinity',
    '１',
    undefined,
    null
  ])('is refused, not guessed, when it is %p', (amount) => {
    expect(parseUnits(amount, 18)).toBeUndefined()
  })
})

it.each([
  [0n, 18],
  [1n, 18],
  [10n ** 18n, 18],
  [1_500_000n, 6],
  [-1_050n, 3],
  [MaxUint256, 18],
  [42n, 0]
] as const)('%i base units with %i decimals are shown exactly', (value, decimals) => {
  // ethers always keeps one digit after the point.
  expect(formatUnits(value, decimals)).toBe(ethersFormat(value, decimals).replace(/\.0$/, ''))
})

it('only the whole uint256 range is unlimited, however it is written', () => {
  expect(isUnlimited(MaxUint256.toString())).toBe(true)
  expect(isUnlimited(`0x${MaxUint256.toString(16)}`)).toBe(true)
  expect(isUnlimited(`0x${MaxUint256.toString(16).toUpperCase()}`)).toBe(true)
  expect(isUnlimited((MaxUint256 - 1n).toString())).toBe(false)
  expect(toBigInt('0x10')).toBe(16n)
})
