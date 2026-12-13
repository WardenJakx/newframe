import { describe, expect, it } from 'bun:test'

import { FLASH_ANVIL_CHAIN_ID, FLASH_USDC_ADDRESS } from '@newframe/flash/constants'
import { formatRequestCode } from '@newframe/schema/requestCode'
import { getAddress } from 'ethers'

import { parseAmount, payableAmount } from './address.ts'
import { redirectSystemPath } from './app/+native-intent.tsx'
import { readScan } from './scan.ts'

const shop = '0x91d26f0e4a11c07b52e98a3d77b00c4fe1d533bf'
const NOW = 1_800_000_000_000

describe('the scanner', () => {
  it('reads a plain address, a request code and EIP-681 links', () => {
    expect(readScan(shop)).toMatchObject({
      kind: 'request',
      code: { recipient: getAddress(shop), currency: 'USD' }
    })
    const code = formatRequestCode({
      v: 1,
      recipient: shop,
      currency: 'EUR',
      amount: '20.00',
      note: 'Dinner',
      name: 'Corner Coffee'
    })
    expect(readScan(code)).toMatchObject({
      kind: 'request',
      code: { currency: 'EUR', amount: '20.00', note: 'Dinner', name: 'Corner Coffee' }
    })
    expect(readScan(`ethereum:${shop}@${FLASH_ANVIL_CHAIN_ID}?value=10000000000000000`)).toMatchObject({
      kind: 'request',
      code: { currency: 'ETH', amount: '0.01', network: FLASH_ANVIL_CHAIN_ID }
    })
    expect(
      readScan(
        `ethereum:${FLASH_USDC_ADDRESS}@${FLASH_ANVIL_CHAIN_ID}/transfer?address=${shop}&uint256=4500000`
      )
    ).toMatchObject({
      kind: 'request',
      code: { currency: 'USD', amount: '4.5' }
    })
    expect(readScan('ur:bytes/1-3/abc')).toEqual({ kind: 'import' })
  })

  it('refuses rather than half-reads: expired, another network, too exact, malformed', () => {
    const base = { v: 1 as const, recipient: shop, currency: 'USD' as const }
    expect(readScan(formatRequestCode({ ...base, expires: NOW / 1000 - 1 }), NOW).kind).toBe('refused')
    expect(readScan(formatRequestCode({ ...base, network: 10 })).kind).toBe('refused')
    expect(readScan(formatRequestCode({ ...base, amount: '4.505' })).kind).toBe('refused')
    expect(readScan(`newframe:${shop}?v=1&currency=USD&note=%zz`).kind).toBe('refused')
    // EIP-681 without a network means Ethereum, which the harness build does not pay on.
    expect(readScan(`ethereum:${shop}`).kind).toBe('refused')
    expect(readScan('hello').kind).toBe('refused')
    // Anvil has none of the local currencies, so the harness build pays none of them.
    expect(readScan(formatRequestCode({ ...base, currency: 'GBP' }))).toEqual({
      kind: 'refused',
      reason: 'This code asks for British pound, which Newframe does not pay.'
    })
  })
})

describe('addresses and amounts entering the app', () => {
  const badChecksum = '0x91D26f0e4a11c07b52e98a3d77b00c4fe1d533bf'
  const zero = '0x0000000000000000000000000000000000000000'
  it.each([
    ['a plain address with a bad checksum', badChecksum],
    ['the zero address', zero],
    ['a request code to a bad checksum', `newframe:${badChecksum}?v=1&currency=USD`],
    ['an EIP-681 link to a bad checksum', `ethereum:${badChecksum}@${FLASH_ANVIL_CHAIN_ID}`],
    [
      'an EIP-681 transfer to the zero address',
      `ethereum:${FLASH_USDC_ADDRESS}@${FLASH_ANVIL_CHAIN_ID}/transfer?address=${zero}&uint256=1`
    ],
    ['a zero amount', `newframe:${shop}?v=1&currency=USD&amount=0.00`]
  ])('refuses %s instead of throwing', (_case, text) => {
    expect(readScan(text, NOW).kind).toBe('refused')
  })
})

describe('links from other apps', () => {
  it('open only a request code; anything else is ignored and never crashes', () => {
    expect(redirectSystemPath({ path: `newframe:${shop}?v=1&currency=EUR`, initial: false })).toBe(
      `/scan?link=${encodeURIComponent(`newframe:${shop}?v=1&currency=EUR`)}`
    )
    for (const path of ['newframe://request?currency=X', 'newframe://send/review', '/import/password']) {
      expect(redirectSystemPath({ path, initial: false })).toBeNull()
      expect(redirectSystemPath({ path, initial: true })).toBe('/')
    }
  })
})

describe('amounts', () => {
  it('reads “20.” as 20, everywhere the app reads an amount', () => {
    expect(parseAmount('20.')).toBe('20')
    expect(parseAmount('20.00')).toBe('20.00')
    expect(parseAmount('.5')).toBe('0.5')
    expect(parseAmount('007')).toBe('7')
    expect(parseAmount('')).toBeUndefined()
    expect(parseAmount('.')).toBeUndefined()
    expect(parseAmount('1e3')).toBeUndefined()
    expect(payableAmount('20.')).toBe(true)
    expect(payableAmount('0.')).toBe(false)
  })
})
