import { describe, expect, it, mock } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FLASH_USDC_ASSET, FLASH_WETH_ASSET } from '@newframe/flash/assets'

import { NewframeClient } from './client.ts'
import { saveSession } from './storage.ts'

const account = '0x0000000000000000000000000000000000000001'
const otherRecipient = '0x0000000000000000000000000000000000000002'

describe('NewframeClient recipient', () => {
  it('refuses a quote or submit that names a recipient other than the session account', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'newframe-cli-'))
    try {
      await saveSession(
        { sessionId: 'session-1', sessionToken: 'token', account, expiresAt: Date.now() + 60_000 },
        stateDir
      )
      const fetcher = mock(async () => Response.json({}))
      const client = new NewframeClient({
        stateDir,
        rpcUrl: 'http://127.0.0.1:9',
        flashUrl: 'http://127.0.0.1:9/v1',
        fetch: fetcher as unknown as typeof fetch
      })
      const request = {
        accountAddress: account,
        recipientAddress: otherRecipient,
        contraAsset: FLASH_USDC_ASSET,
        targetAsset: FLASH_WETH_ASSET,
        side: 'sell' as const,
        qty: '1'
      }

      expect(client.quote(request)).rejects.toThrow(
        'Quote recipient does not match the approved session account'
      )
      expect(client.submit({ request, quote: {}, flash: null })).rejects.toThrow(
        'Quote recipient does not match the approved session account'
      )
      expect(client.quote({ ...request, recipientAddress: '' })).rejects.toThrow('Invalid recipient address')
      expect(fetcher).not.toHaveBeenCalled()
    } finally {
      await rm(stateDir, { recursive: true, force: true })
    }
  })
})
