import { describe, expect, it } from 'bun:test'

import { parseUnits } from 'ethers'

import { displayValueData } from './displayValue.ts'

const text = ({
  approximationSymbol = '',
  displayValue,
  displayUnit
}: {
  approximationSymbol?: string
  displayValue: string
  displayUnit?: { shortName: string }
}) => `${approximationSymbol}${displayValue}${displayUnit?.shortName ?? ''}`

describe('an amount shown for approval', () => {
  it.each([
    ['0', '0'],
    ['1', '1'],
    ['1234.5', '1,234.5'],
    ['0.0000009', '<0.000001'],
    ['0.99999999', '0.999999'],
    ['9.99999999', '9.99999'],
    ['999999.9', '999,999'],
    ['1000000', '1M'],
    ['35625900', '35.62M'],
    ['999999999.99', '999.99M'],
    ['1000000000', '1B'],
    ['2500000000000', '2.5T'],
    ['7000000000000000', '7Q'],
    ['999999000000000000000', '>999,999Q']
  ])('of %s reads %s, never rounded up', (amount, shown) => {
    expect(text(displayValueData(parseUnits(amount, 18)).ether())).toBe(shown)
  })

  it('uses the decimals of its token', () => {
    expect(text(displayValueData(1_500_000n, { decimals: 6 }).ether())).toBe('1.5')
    expect(text(displayValueData('0x5', { decimals: 0 }).ether())).toBe('5')
  })

  it.each([
    ['0', 3000, '0.00'],
    ['0.000001', 3000, '<0.01'],
    ['1.5', 3000, '4,500.00'],
    ['0.333333', 3, '0.99'],
    ['1', 1_234_567.89, '1.23M']
  ])('of %s at $%d is worth %s', (amount, usdRate, shown) => {
    expect(text(displayValueData(parseUnits(amount, 18), { currencyRate: { usdRate } }).fiat())).toBe(shown)
  })

  it('claims no worth without a price, on a testnet, or when it is not a number', () => {
    const unknown = [
      displayValueData(1n).fiat(),
      displayValueData(1n, { currencyRate: { usdRate: 1 }, isTestnet: true }).fiat(),
      displayValueData('junk', { currencyRate: { usdRate: 1 } }).fiat(),
      displayValueData('junk').ether(),
      displayValueData('junk').gwei(),
      displayValueData('junk').wei()
    ]
    expect(new Set(unknown.map(({ displayValue }) => displayValue))).toEqual(new Set(['?']))
  })
})
