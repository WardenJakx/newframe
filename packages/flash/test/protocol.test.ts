import { describe, expect, it } from 'bun:test'

import { FLASH_USDC_ASSET, FLASH_WETH_ASSET } from '../src/assets.ts'
import { buildFlashQuoteBody } from '../src/protocol.ts'

const request = {
  accountAddress: '0x0000000000000000000000000000000000000001',
  targetAsset: FLASH_WETH_ASSET,
  contraAsset: FLASH_USDC_ASSET,
  side: 'buy' as const,
  qty: '25',
  orderType: 'market' as const,
  slippage: '0.5'
}
/** The quote body the desktop and CLI send, byte for byte, as it was before the phone's flag existed. */
const DESKTOP_BODY =
  '{"funderAddress":"0x0000000000000000000000000000000000000001","recipientAddress":"0x0000000000000000000000000000000000000001","targetChain":"anvil","contraChain":"anvil","targetAsset":"0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2","contraAsset":"0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48","side":"buy","qty":"25","orderType":"market","maxSlippage":"0.005"}'

describe('Flash quote body', () => {
  it('stays byte-identical for callers that do not set evmUsePermit2', () => {
    expect(JSON.stringify(buildFlashQuoteBody(request, { isDev: true }))).toBe(DESKTOP_BODY)
  })

  it('adds only evmUsePermit2 when a caller sets it', () => {
    expect(JSON.stringify(buildFlashQuoteBody({ ...request, evmUsePermit2: false }, { isDev: true }))).toBe(
      `${DESKTOP_BODY.slice(0, -1)},"evmUsePermit2":false}`
    )
  })

  it('writes a small tolerance as a plain decimal, never in exponent form', () => {
    const body = (slippage: string) =>
      (buildFlashQuoteBody({ ...request, slippage }, { isDev: true }) as { maxSlippage?: string }).maxSlippage
    expect(body('0.0001')).toBe('0.000001')
    expect(body('0.0000000000000001')).toBe('0.000000000000000001')
    expect(body('0.01')).toBe('0.0001')
    expect(body('50')).toBe('0.5')
    expect(body('0.7')).toBe('0.007')
  })
})
