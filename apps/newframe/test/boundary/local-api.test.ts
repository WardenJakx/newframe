import { afterAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { once } from 'node:events'

import { MAX_RPC_REQUEST_BYTES } from '@newframe/desktop-api/protocol'
import WebSocket from 'ws'

import { EXTENSION_ORIGIN, HOT, startCore } from '../core/index.ts'

const core = await startCore()
afterAll(() => core.stop())

const post = (body: string, headers: Record<string, string> = {}, path = '/') =>
  fetch(core.url + path, { method: 'POST', body, headers })
const chainId = JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'eth_chainId', params: [] })

async function upgrade(origin: string | undefined, query = '') {
  const socket = new WebSocket(`${core.url.replace('http', 'ws')}/${query}`, { origin })
  const outcome = await new Promise((resolve) => {
    socket.on('open', () => resolve('admitted'))
    socket.on('error', () => resolve('refused'))
  })
  socket.terminate()
  return outcome
}

beforeEach(() => core.rest())

describe('who may connect', () => {
  const identity = '?identity=newframe-extension'

  it.each([
    ['a web page', 'https://dapp.example', 403],
    ['an insecure web page', 'http://localhost:3000', 403],
    ['an opaque origin', 'null', 403],
    ['the extension, which has no business on HTTP', EXTENSION_ORIGIN, 403],
    ['a local tool', undefined, 200],
    ['a local tool that labels itself', 'my-script', 200]
  ])('answers %s over HTTP with %#', async (_who, origin, status) => {
    const headers: Record<string, string> = origin ? { origin } : {}
    expect((await post(chainId, headers)).status).toBe(status)
    // The typed API is the same door.
    const typed = await post('{"method":"eth_chainId","params":[]}', headers, '/trpc/rpc')
    expect(typed.status === 403).toBe(status === 403)
  })

  it.each([
    ['a web page', 'https://dapp.example', identity, 'refused'],
    ['an opaque origin', 'null', identity, 'refused'],
    ['another extension that does not identify itself', 'chrome-extension://other', '', 'refused'],
    ['a Safari extension outside development', 'safari-web-extension://any', identity, 'refused'],
    ['the published extension', EXTENSION_ORIGIN, '', 'admitted'],
    ['a Firefox build of the extension', 'moz-extension://build', identity, 'admitted'],
    ['a local tool', undefined, '', 'admitted']
  ])('leaves %s over WebSocket %#', async (_who, origin, query, outcome) => {
    expect(await upgrade(origin, query)).toBe(outcome)
  })
})

describe('malformed messages', () => {
  const valid = { id: 1, jsonrpc: '2.0', method: 'eth_chainId', params: [] }

  it.each([
    ['not JSON', '{'],
    ['not an object', '"eth_chainId"'],
    ['null', 'null'],
    ['a batch', JSON.stringify([valid])],
    ['no id', JSON.stringify({ ...valid, id: undefined })],
    ['an object id', JSON.stringify({ ...valid, id: {} })],
    ['no method', JSON.stringify({ ...valid, method: undefined })],
    ['another protocol version', JSON.stringify({ ...valid, jsonrpc: '1.0' })],
    ['null params', JSON.stringify({ ...valid, params: null })],
    ['scalar params', JSON.stringify({ ...valid, params: 'latest' })],
    ['an unknown field', JSON.stringify({ ...valid, _origin: 'forged' })],
    ['a relay field, which HTTP has no use for', JSON.stringify({ ...valid, __dappOrigin: 'https://a.b' })]
  ])('refuses %s', async (_what, body) => {
    const response = await post(body)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Invalid Payload' })
  })

  it('refuses anything but POST', async () => {
    expect((await fetch(core.url)).status).toBe(401)
  })

  it('refuses a message larger than the limit, and hangs up on a socket that sends one', async () => {
    const oversized = 'x'.repeat(MAX_RPC_REQUEST_BYTES + 1)
    expect((await post(oversized)).status).toBe(413)

    const { socket } = await core.connect({ origin: '', query: '' })
    socket.send(oversized)
    const [code] = (await once(socket, 'close')) as [number]
    expect(code).toBe(1009)
  })

  it('refuses a chain ID that is not one', async () => {
    const response = await post(chainId, { 'x-newframe-chain-id': 'mainnet' })
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      error: { message: expect.stringContaining('Invalid chain id') as string }
    })
  })
})

it('refuses messages past the rate limit, and admits them again as time passes', async () => {
  core.rest()
  const burst = await Promise.all(Array.from({ length: 41 }, () => post(chainId)))
  const refused = burst.filter(({ status }) => status === 429)
  // The app's own balance worker shares the allowance, so it may take one of the 40.
  expect(refused).not.toBeEmpty()
  expect(refused.length).toBeLessThan(burst.length)
  expect(await refused[0].json()).toMatchObject({ error: { code: -32005 } })

  core.rest()
  expect((await post(chainId)).status).toBe(200)
})

describe('an extension the human has not approved', () => {
  const origin = 'moz-extension://unapproved'
  const answer = (approved: boolean) =>
    core.tray.command({ type: 'extension.respond', extensionId: 'unapproved', approved })

  it('gets nothing until the human answers, is refused if declined, and must be asked for again', async () => {
    const dapp = await core.connect({ origin })
    const waiting = dapp.send('eth_chainId', [], { __dappOrigin: 'https://dapp.example' })
    await core.tray.until((state) => state.view.notify === 'extensionConnect')
    expect(core.tray.state().view.notifyData).toMatchObject({ id: 'unapproved' })
    await answer(false)
    expect((await waiting).error?.code).toBe(4001)

    // Declined is remembered: neither its dapps nor its own ordinary traffic can raise the prompt again.
    expect((await dapp.send('eth_chainId', [], { __dappOrigin: 'https://dapp.example' })).error?.code).toBe(
      4001
    )
    expect((await dapp.send('newframe_requestExtensionApproval')).error?.code).toBe(4001)
    expect(core.tray.state().view.notify).toBe('')

    // Only the human, from the extension's own panel, can ask again.
    const panel = await core.connect({ origin, query: 'identity=newframe-extension&scope=internal' })
    const retried = panel.send('newframe_requestExtensionApproval')
    await core.tray.until((state) => state.view.notify === 'extensionConnect')
    await answer(true)
    expect((await retried).error).toBeUndefined()
    expect((await dapp.send('eth_chainId', [], { __dappOrigin: 'https://dapp.example' })).result).toBe('0x1')
  })
})

describe('who a message is from', () => {
  it('ignores a dapp origin claimed by a client that is not the extension', async () => {
    const client = await core.connect({ origin: 'my-script', query: '' })
    await client.send('eth_chainId', [], { __dappOrigin: 'https://trusted.example' })
    const names = Object.values(core.tray.state().origins).map(({ name }) => name)
    expect(names).toContain('my-script')
    expect(names).not.toContain('trusted.example')
  })

  it("keeps the extension's own controls from dapps, unscoped sockets and local clients", async () => {
    await core.addHotAccount()
    const extension = await core.trustExtension()
    const relay = await core.connect()
    const client = await core.connect({ origin: 'my-script', query: 'scope=internal' })
    const asDapp = { __dappOrigin: 'https://dapp.example' }

    for (const method of [
      'newframe_summon',
      'newframe_getExtensionAccounts',
      'newframe_requestExtensionAccounts',
      'newframe_requestExtensionApproval'
    ]) {
      expect((await relay.send(method)).error?.code).toBe(4001)
      expect((await extension.send(method, [], asDapp)).error?.code).toBe(4001)
      expect((await client.send(method)).error?.code).toBe(4001)
    }
    expect((await extension.send('newframe_getExtensionAccounts')).result).toMatchObject({
      accounts: [{ name: 'Hot Account' }]
    })
    // Selecting an account it was not given changes nothing, and does not say whether Newframe has it.
    const unseen = '0x1111111111111111111111111111111111111111'
    await core.tray.command({
      type: 'account.create',
      source: 'watch',
      operationId: 'watch',
      addressOrName: unseen
    })
    await core.tray.until((state) => state.accounts[unseen])
    for (const address of [unseen, '0x2222222222222222222222222222222222222222']) {
      expect((await extension.send('newframe_selectExtensionAccount', [address])).result).toMatchObject({
        accounts: [{ address: HOT.address }],
        selected: HOT.address
      })
    }
    await core.tray.command({ type: 'account.select', accountId: HOT.address })
    expect((await extension.send('newframe_selectExtensionAccount', ['not an address'])).error?.code).toBe(
      -32602
    )
  })
})

describe('an AI session credential', () => {
  const connect = async (durationSeconds = 3600) => {
    const pending = core.client().aiSession.connect.mutate({ descriptor: { name: 'Agent' }, durationSeconds })
    const request = await core.tray.until((state) =>
      Object.values(state.accounts[HOT.address].requests).find(({ type }) => type === 'aiSession')
    )
    await core.tray.command({
      type: 'request.ai-session-resolve',
      requestId: request.requestId,
      approved: true
    })
    return pending
  }
  const status = (credential: { sessionId: string; sessionToken: string }) =>
    core.client(credential).aiSession.status.query()
  const enable = (enabled: boolean) =>
    core.tray.command({ type: 'account.update', accountId: HOT.address, enabled })

  it('is only issued for an account the human enabled', async () => {
    await expect(
      core.client().aiSession.connect.mutate({ descriptor: { name: 'Agent' }, durationSeconds: 3600 })
    ).rejects.toThrow('Select an AI-enabled hot wallet')
    // An account Newframe holds no key for cannot be enabled at all.
    const watched = '0x1111111111111111111111111111111111111111'
    expect(
      await core.tray.command({ type: 'account.update', accountId: watched, enabled: true })
    ).toMatchObject({ ok: false })
    expect(core.tray.state().accounts[watched].aiSessionsEnabled).toBeFalsy()
  })

  it('is refused when missing, wrong, expired or revoked', async () => {
    await enable(true)
    const credential = await connect()
    expect(await status(credential)).toEqual({ active: true })

    const refusal = 'Invalid or expired AI session'
    await expect(core.client().aiSession.status.query()).rejects.toThrow(refusal)
    await expect(status({ ...credential, sessionToken: 'guess' })).rejects.toThrow(refusal)
    await expect(status({ ...credential, sessionId: 'guess' })).rejects.toThrow(refusal)
    await expect(status({ ...(await connect()), sessionToken: credential.sessionToken })).rejects.toThrow(
      refusal
    )

    const short = await connect(60)
    setSystemTime(new Date(short.expiresAt - 1))
    expect(await status(short)).toEqual({ active: true })
    setSystemTime(new Date(short.expiresAt))
    await expect(status(short)).rejects.toThrow(refusal)

    await core.client(credential).aiSession.revoke.mutate({ sessionId: credential.sessionId })
    await expect(status(credential)).rejects.toThrow(refusal)
  })

  it('stops working once the human revokes it or turns AI sessions off', async () => {
    const revoked = await connect()
    await core.tray.command({ type: 'account.ai-sessions-revoke', accountId: HOT.address })
    await expect(status(revoked)).rejects.toThrow('Invalid or expired')

    const disabled = await connect()
    await enable(false)
    await enable(true)
    await expect(status(disabled)).rejects.toThrow('Invalid or expired')
  })

  it('is refused from a browser, even a valid one', async () => {
    const { sessionId, sessionToken } = await connect()
    const response = await fetch(`${core.url}/trpc/aiSession.status`, {
      headers: {
        origin: 'labelled',
        authorization: `Bearer ${sessionToken}`,
        'x-newframe-ai-session': sessionId
      }
    })
    expect(response.status).toBe(403)
  })

  it('is not issued when the client leaves before the human answers', async () => {
    const abort = new AbortController()
    const abandoned = core
      .client()
      .aiSession.connect.mutate(
        { descriptor: { name: 'Agent' }, durationSeconds: 3600 },
        { signal: abort.signal }
      )
    const requests = () => Object.values(core.tray.state().accounts[HOT.address].requests)
    const { requestId } = await core.tray.until(() => requests().find(({ type }) => type === 'aiSession'))
    abort.abort()
    await expect(abandoned).rejects.toThrow()
    await core.tray.until(() =>
      requests().every((request) => request.requestId !== requestId || request.status)
    )
    expect(
      await core.tray.command({ type: 'request.ai-session-resolve', requestId, approved: true })
    ).toMatchObject({ ok: false })
  })
})
