import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { hexlify, toUtf8Bytes, Transaction, verifyMessage, verifyTypedData } from 'ethers'

import type { AccountRequest } from '../../src/features/requests/contract/requests.ts'
import { HOT, startCore } from '../core/index.ts'

const ethRate = { usdRate: 3000, source: 'zerion', observedAt: Date.UTC(2030, 0, 1) }
const core = await startCore({ stored: { version: 11, state: { main: { assetRates: { ETH: ethRate } } } } })
afterAll(() => core.stop())
await core.addHotAccount()
await core.trustExtension()
const sideTray = await core.openSideTray()
const dapp = await core.connectDapp()
await core.grantAccess(dapp)
beforeEach(() => core.rest())

const recipient = '0x1111111111111111111111111111111111111111'
const node = core.nodes[1]
const approve = ({ requestId }: AccountRequest, extra: object = {}) =>
  core.tray.command({ type: 'request.approve', requestId, ...extra })
const reject = ({ requestId }: AccountRequest) => core.tray.command({ type: 'request.reject', requestId })
const sign = (message: string) => dapp.ask('personal_sign', [hexlify(toUtf8Bytes(message)), HOT.address])
const send = (transaction: object = {}) =>
  dapp.ask('eth_sendTransaction', [
    { from: HOT.address, to: recipient, value: '0x5', chainId: '0x1', gas: '0x5208', ...transaction }
  ])

describe('a message', () => {
  it('is signed as shown, once, and only when the main tray approves it', async () => {
    const reply = sign('Hello, world')
    const request = await core.pending('sign')
    expect(request).toMatchObject({ data: { decodedMessage: 'Hello, world' } })
    expect(core.tray.state().origins[request.origin].name).toBe('dapp.example')

    const stranger = core.stranger()
    expect(await stranger.command({ type: 'request.approve', requestId: request.requestId })).toMatchObject({
      error: 'unauthorized'
    })
    expect(await sideTray.command({ type: 'request.approve', requestId: request.requestId })).toMatchObject({
      error: 'unauthorized'
    })
    expect(await core.pending('sign')).toEqual(request)

    await Promise.all([approve(request), approve(request)])
    const { result } = await reply
    expect(verifyMessage('Hello, world', String(result)).toLowerCase()).toBe(HOT.address)
  })

  it('is not signed when the human rejects it, even if approved afterwards', async () => {
    const reply = sign('Rejected')
    const request = await core.pending('sign')
    await reject(request)
    expect((await reply).error?.code).toBe(4001)
    expect(await approve(request)).toMatchObject({ ok: false })
  })

  const siwe = (domain: string, address = HOT.address, uri = `https://${domain}`) =>
    `${domain} wants you to sign in with your Ethereum account:\n${address}\n\nSign in\n\n` +
    `URI: ${uri}\nVersion: 1\nChain ID: 1\nNonce: 12345678\nIssued At: 2030-01-01T00:00:00Z`
  const checksummed = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'

  it('that signs in to another site is refused, even if the human approves it', async () => {
    for (const message of [siwe('bank.example', checksummed), siwe('dapp.example', recipient)]) {
      const reply = sign(message)
      await approve(await core.pending('sign'))
      const { error, result } = await reply
      expect(error?.code).toBe(4001)
      expect(result).toBeUndefined()
    }

    const message = siwe('dapp.example', checksummed)
    const reply = sign(message)
    await approve(await core.pending('sign'))
    expect(verifyMessage(message, String((await reply).result))).toBe(checksummed)
  })
})

describe('typed data', () => {
  const domain = { name: 'Dapp', chainId: 1 }
  const types = { Note: [{ name: 'text', type: 'string' }] }
  const message = { text: 'hello' }
  const typed = (extra: object = {}) =>
    JSON.stringify({
      domain,
      message,
      primaryType: 'Note',
      types: {
        ...types,
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'chainId', type: 'uint256' }
        ]
      },
      ...extra
    })

  it('is signed as shown', async () => {
    const reply = dapp.ask('eth_signTypedData_v4', [HOT.address, typed()])
    const request = await core.pending('signTypedData')
    expect(request).toMatchObject({ typedMessage: { data: { message } } })
    await approve(request)
    expect(verifyTypedData(domain, types, message, String((await reply).result)).toLowerCase()).toBe(
      HOT.address
    )
  })

  it.each([
    ['is not JSON', '{'],
    ['has no message', typed({ message: undefined })]
  ])('is refused without asking the human when it %s', async (_why, data) => {
    expect((await dapp.ask('eth_signTypedData_v4', [HOT.address, data])).error).toBeDefined()
    expect(core.requests().filter(({ status }) => !status)).toEqual([])
  })
})

describe('a transaction', () => {
  it('is broadcast as shown, with only the fees, gas and nonce the human set', async () => {
    const reply = send()
    const request = await core.pending('transaction')
    const adjustments = {
      gasLimit: '0x7530',
      maxFeePerGas: '0xb2d05e00',
      maxPriorityFeePerGas: '0x3b9aca00',
      nonce: '0x9'
    }
    for (const forged of [{ to: recipient }, { value: '0x0' }, { data: '0x' }, { chainId: '0x2' }]) {
      expect(await approve(request, { adjustments: { ...adjustments, ...forged } })).toEqual({
        ok: false,
        error: 'invalid_command'
      })
    }
    // Fees no transaction needs, a tip above the total, and the fee field of another transaction type.
    for (const refused of [
      { maxFeePerGas: '0xffffffffffffffff' },
      { gasLimit: '0xffffffffff' },
      { maxPriorityFeePerGas: '0xb2d05e01' },
      { gasPrice: '0x1' }
    ]) {
      expect(await approve(request, { adjustments: { ...adjustments, ...refused } })).toMatchObject({
        ok: false
      })
    }
    expect(node.broadcast).toEqual([])

    await Promise.all([approve(request, { adjustments }), approve(request, { adjustments })])
    const { result } = await reply
    expect(node.broadcast).toHaveLength(1)
    const sent = Transaction.from(node.broadcast[0])
    expect(sent.hash).toBe(String(result))
    expect(sent.from?.toLowerCase()).toBe(HOT.address)
    expect({ ...sent.toJSON(), sig: null }).toMatchObject({
      to: recipient,
      value: '5',
      data: '0x',
      chainId: '1',
      gasLimit: '30000',
      maxFeePerGas: '3000000000',
      maxPriorityFeePerGas: '1000000000',
      nonce: 9
    })
  })

  it('for another chain than the dapp is asking about is refused without asking the human', async () => {
    const reply = await dapp.ask(
      'eth_sendTransaction',
      [{ from: HOT.address, to: recipient, chainId: '0xa' }],
      { chainId: '0x1' }
    )
    expect(reply.error).toBeDefined()
    expect(core.requests().filter(({ status }) => !status)).toEqual([])
  })

  it('with a fee over $50 is only broadcast once the human confirms that fee', async () => {
    const sent = node.broadcast.length
    // 21,000 gas at 1,000 gwei is 0.021 ETH: $63.
    const reply = send({ maxFeePerGas: '0xe8d4a51000', maxPriorityFeePerGas: '0x1', nonce: '0x10' })
    const { requestId } = await core.pending('transaction')
    const gate = () => core.requests().find((request) => request.requestId === requestId)?.approvalGate
    const confirm = (kind: string) =>
      core.tray.command({ type: 'request.warning-confirm', requestId, gate: kind })
    expect(await confirm('gas-fee')).toMatchObject({ ok: false })
    await core.tray.command({ type: 'request.approve', requestId })
    await core.tray.command({ type: 'request.approve', requestId })
    expect(gate()).toMatchObject({ type: 'gas-fee', feeUSD: expect.stringMatching(/^63\.0/) as string })
    expect(await confirm('signer-compatibility')).toMatchObject({ ok: false })
    expect(node.broadcast).toHaveLength(sent)
    expect(await confirm('gas-fee')).toEqual({ ok: true })
    expect((await reply).error).toBeUndefined()
    expect(node.broadcast).toHaveLength(sent + 1)
  })

  it('that the human rejects is never broadcast', async () => {
    const sent = node.broadcast.length
    const reply = send()
    await reject(await core.pending('transaction'))
    expect((await reply).error?.code).toBe(4001)
    expect(node.broadcast).toHaveLength(sent)
  })

  it('that the node refuses is reported to the dapp', async () => {
    node.answer('eth_sendRawTransaction', () => {
      throw new Error('nonce too low')
    })
    const reply = send()
    await approve(await core.pending('transaction'))
    expect((await reply).error?.message).toContain('nonce too low')
  })
})

// Last: Newframe stays locked.
it('nothing is signed once Newframe locks, though it was already waiting', async () => {
  const reply = sign('Too late')
  const request = await core.pending('sign')
  await core.tray.command({ type: 'wallet.lock', operationId: 'lock' })
  await core.tray.until((state) => state.appLock.locked)
  await approve(request)
  const { error, result } = await reply
  expect(result).toBeUndefined()
  expect(error).toBeDefined()
})
