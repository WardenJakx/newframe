import { afterAll, expect, it } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { FLASH_USDC_ASSET, FLASH_WETH_ASSET } from '@newframe/flash/assets'

import type { NewframeClient } from './client.ts'
import { run } from './index.ts'

const scratch = await mkdtemp(path.join(tmpdir(), 'newframe-cli-quote-'))
afterAll(() => rm(scratch, { recursive: true, force: true }))

it('quotes a request file without the phone’s Permit2 opt-out, as before it existed', async () => {
  const file = path.join(scratch, 'request.json')
  const request = {
    accountAddress: '0x0000000000000000000000000000000000000001',
    targetAsset: FLASH_WETH_ASSET,
    contraAsset: FLASH_USDC_ASSET,
    side: 'buy',
    qty: '25',
    orderType: 'market'
  }
  await writeFile(file, JSON.stringify({ ...request, evmUsePermit2: false }))
  let quoted: unknown
  const client = {
    quote: async (input: unknown) => {
      quoted = input
      throw new Error('stop here')
    }
  } as unknown as NewframeClient
  const failure = await run(['flash', 'quote', '--request', file], client).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(Error)
  expect(quoted).toEqual(request)
})
