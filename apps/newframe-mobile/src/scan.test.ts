import { describe, expect, it } from 'bun:test'

import { FLASH_ANVIL_CHAIN_ID, FLASH_USDC_ADDRESS } from '@newframe/flash/constants'
import { formatRequestCode } from '@newframe/schema/requestCode'
import { getAddress } from 'ethers'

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
  })
})
