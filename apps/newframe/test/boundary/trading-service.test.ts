import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { getFlashAssetsForChain } from '@newframe/flash/assets'
import {
  getAddress,
  MaxUint256,
  toBeHex,
  verifyTypedData,
  type TypedDataDomain,
  type TypedDataField
} from 'ethers'

import { HOT, startCore } from '../core/index.ts'
import { createVirtualNode } from '../core/node.ts'

type Fields = Record<string, unknown>

// The local trading service reads token allowances from a node of its own.
const settled = createVirtualNode(31337)
settled.answer('eth_call', () => toBeHex(MaxUint256, 32))
const loopback = { hostname: '127.0.0.1', port: 0 }
const nodeServer = Bun.serve({ ...loopback, fetch: (request) => settled.handle(request) })
process.env.ANVIL_RPC_URL = nodeServer.url.href
const { handleLocalTradeRequest } = await import('../../scripts/local-trade/handler.ts')

const submitted: Fields[] = []
const honestly = (body: Fields): unknown => body
/** Changes what the service answers to a quote, an order, or a request for balances. */
let distort = { quote: honestly, order: honestly, balances: honestly }

const server = Bun.serve({
  ...loopback,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/v1/order') {
      submitted.push((await request.clone().json()) as Fields)
    }
    const kind = (['quote', 'order', 'balances'] as const).find((name) => pathname.split('/')[2] === name)
    const response = kind === 'balances' ? Response.json({}) : await handleLocalTradeRequest(request)
    if (!kind) {
      return response
    }
    const reply = distort[kind]((await response.json()) as Fields)
    return reply instanceof Response ? reply : Response.json(reply, { status: response.status })
  }
})
const core = await startCore({ env: { NEWFRAME_FLASH_URL: `${server.url}v1` } })
afterAll(() => {
  core.stop()
  return Promise.all([server.stop(true), nodeServer.stop(true)])
})
await core.addHotAccount()
const tray = await core.openSideTray('trade')
beforeEach(() => {
  distort = { quote: honestly, order: honestly, balances: honestly }
  submitted.length = 0
})

const [usdc, weth] = ['USDC', 'WETH'].map((symbol) =>
  getFlashAssetsForChain(1).find((asset) => asset.symbol === symbol)!
)
/** Asks to buy WETH with 100 USDC, and gives the quote's ID if Newframe takes the answer. */
async function quote() {
  const result = await tray.query({
    type: 'flash.quote',
    request: {
      side: 'buy',
      targetAsset: weth,
      contraAsset: usdc,
      qty: '100',
      inputAmount: '100',
      orderType: 'limit',
      limitNotionalPrice: '2000'
    }
  })
  return 'quoteId' in result ? result.quoteId : undefined
}
let operations = 0
const ended =
  (operationId: string) =>
  <T extends { id: string; status: string }>(state: { operations: Record<string, T> }) =>
    Object.values(state.operations).find(({ id, status }) => id === operationId && status !== 'pending')
const finished = (operationId: string) => tray.until(ended(operationId))
const submit = async (quoteId = '', operationId = `trade-${++operations}`) => {
  const accepted = await tray.command({ type: 'trade.submit', operationId, quoteId })
  return { accepted, operationId }
}
const waiting = () => core.requests().filter(({ status }) => !status)

type TypedDataPayload = {
  domain: TypedDataDomain
  types: Record<string, TypedDataField[]>
  message: Fields
}
type Quoted = Fields & { evm: { orderTypedData: string } }
/** Changes the order the service hands back for signing. */
const order =
  (change: (typed: TypedDataPayload) => unknown) =>
  (body: Fields): unknown => {
    const { evm } = body as Quoted
    const typed = JSON.parse(evm.orderTypedData) as TypedDataPayload
    return { ...body, evm: { ...evm, orderTypedData: JSON.stringify(change(typed)) } }
  }
const elsewhere = order((typed) => ({ ...typed, domain: { ...typed.domain, chainId: 10 } }))

it.each<[string, (body: Fields) => unknown]>([
  ['is not JSON', () => new Response('<html>')],
  ['is an error', (body) => Response.json(body, { status: 500 })],
  ['is a list', (body) => [body]],
  ['names no quote', (body) => ({ ...body, quoteId: '', id: '' })],
  ['has already expired', (body) => ({ ...body, expiresAt: '2029-12-31T23:59:59Z' })]
])('a quote that %s is refused', async (_why, answer) => {
  distort.quote = answer
  expect(await quote()).toBeUndefined()
})

describe('an order', () => {
  it.each<[string, (body: Fields) => unknown]>([
    ['is for another chain', elsewhere],
    ['is missing', (body) => ({ ...body, evm: null })],
    ['is not typed data', order(() => 'sign this')],
    ['has no message', order((typed) => ({ ...typed, message: undefined }))],
    [
      'comes with a permit for another chain',
      (body) => ({
        ...body,
        evm: { ...(body as Quoted).evm, permitTypedData: (elsewhere(body) as Quoted).evm.orderTypedData }
      })
    ]
  ])('is not put to the human or submitted when it %s', async (_why, answer) => {
    distort.quote = answer
    const { operationId } = await submit(await quote())
    expect(await finished(operationId)).toMatchObject({ status: 'failed' })
    expect(waiting()).toEqual([])
    expect(submitted).toEqual([])
  })

  it('is not prepared by a transaction on another chain', async () => {
    distort.quote = (body) => ({
      ...body,
      approval: { evmTx: { chainId: 10, to: usdc.address, data: '0x095ea7b3' } }
    })
    const quoteId = String(await quote())
    await tray.command({ type: 'request.create', operationId: 'approve', quoteId, action: 'approve' })
    expect(await finished('approve')).toMatchObject({ status: 'failed' })
    expect(waiting()).toEqual([])
    const { operationId } = await submit(quoteId)
    expect(await finished(operationId)).toMatchObject({ status: 'failed' })
  })

  it('is prepared one step at a time, each as the service gave it', async () => {
    const wrap = { chainId: 1, to: getAddress(weth.address), data: '0xd0e30db0', value: '0x7' }
    distort.quote = (body) => ({
      ...body,
      wrap: { evmTx: wrap },
      approval: { evmTx: { chainId: 1, to: usdc.address, data: '0x095ea7b3' } }
    })
    const step = async (action: string, quoteId: unknown) => {
      const operationId = `trade-${++operations}`
      await tray.command({ type: 'request.create', operationId, quoteId, action })
      return operationId
    }
    expect(await finished(await step('approve', await quote()))).toMatchObject({ status: 'failed' })
    expect(waiting()).toEqual([])

    const wrapping = await step('wrap', await quote())
    const request = await core.pending('transaction')
    expect(request).toMatchObject({ data: { ...wrap, chainId: '0x1' } })
    await core.tray.command({ type: 'request.reject', requestId: request.requestId })
    expect(await finished(wrapping)).toMatchObject({ status: 'failed' })
  })

  it('is shown to the human as it will be signed, and goes nowhere when they reject it', async () => {
    distort.quote = order((typed) => ({ ...typed, message: { ...typed.message, qty: '1000000' } }))
    const { operationId } = await submit(await quote())
    const request = await core.pending('signTypedData')
    expect(request).toMatchObject({ typedMessage: { data: { message: { qty: '1000000' } } } })
    await core.tray.command({ type: 'request.reject', requestId: request.requestId })
    expect(await finished(operationId)).toMatchObject({ status: 'failed' })
    expect(submitted).toEqual([])
  })

  it('of a quote that is unknown, replaced or expired is not submitted', async () => {
    const replaced = await quote()
    const expired = await quote()
    for (const quoteId of ['unknown', replaced, expired]) {
      if (quoteId === expired) {
        core.rest()
      }
      const { operationId } = await submit(quoteId)
      expect(await finished(operationId)).toMatchObject({ status: 'failed' })
    }
    expect(waiting()).toEqual([])
    expect(submitted).toEqual([])
  })

  it('is not submitted when its quote expires while the human decides', async () => {
    const { operationId } = await submit(await quote())
    const { requestId } = await core.pending('signTypedData')
    core.rest()
    await core.tray.command({ type: 'request.approve', requestId })
    expect(await finished(operationId)).toMatchObject({ status: 'failed' })
    expect(submitted).toEqual([])
  })

  it('is submitted once, however often it is asked for', async () => {
    const quoteId = await quote()
    const { operationId } = await submit(quoteId)
    expect(await submit(quoteId, operationId)).toMatchObject({ accepted: { ok: true } })
    const { requestId } = await core.pending('signTypedData')
    expect(waiting()).toHaveLength(1)
    await core.tray.command({ type: 'request.approve', requestId })
    expect(await finished(operationId)).toMatchObject({ status: 'succeeded' })

    await submit(quoteId, operationId)
    const again = await submit(quoteId)
    expect(await finished(again.operationId)).toMatchObject({ status: 'failed' })
    expect(waiting()).toEqual([])

    expect(submitted).toHaveLength(1)
    const [{ evmOrderTypedData, userSignature }] = submitted
    const { domain, types, message } = JSON.parse(String(evmOrderTypedData)) as TypedDataPayload
    expect(message).toMatchObject({ qty: '100', side: 'buy', orderType: 'limit' })
    expect(
      verifyTypedData(domain, { Order: types.Order }, message, String(userSignature)).toLowerCase()
    ).toBe(HOT.address)
  })

  it('is cancelled only when the human agrees to cancel that order', async () => {
    const { operationId } = await submit(await quote())
    const { requestId } = await core.pending('signTypedData')
    await core.tray.command({ type: 'request.approve', requestId })
    const { entityRefs } = await finished(operationId)
    const orderId = String(entityRefs?.find(({ type }) => type === 'order')?.id)
    const cancel = async (id: string) => {
      const cancelling = `trade-${++operations}`
      await core.tray.command({ type: 'flash.order-cancel', operationId: cancelling, orderId: id })
      return cancelling
    }
    expect(await core.tray.until(ended(await cancel('unknown')))).toMatchObject({ status: 'failed' })
    expect(waiting()).toEqual([])

    for (const [type, status] of [
      ['request.reject', 'failed'],
      ['request.approve', 'succeeded']
    ]) {
      const cancelling = await cancel(orderId)
      const request = await core.pending('sign')
      expect(request).toMatchObject({
        data: { decodedMessage: `Definitive Flash v1 — Cancel Order\nOrder: ${orderId}` }
      })
      await core.tray.command({ type, requestId: request.requestId })
      expect(await core.tray.until(ended(cancelling))).toMatchObject({ status })
    }
  })

  it('is not reported as placed when the service does not say which order it is', async () => {
    distort.order = () => ({ ok: true })
    const { operationId } = await submit(await quote())
    const { requestId } = await core.pending('signTypedData')
    await core.tray.command({ type: 'request.approve', requestId })
    expect(await finished(operationId)).toMatchObject({ status: 'failed' })
  })
})

describe('the balances it reports', () => {
  const token = (last: string, fields: object = {}) => ({
    chain: 'ethereum',
    address: `0x${last.padStart(40, '2')}`,
    symbol: 'TOKEN',
    tokenDecimals: 1,
    balance: '1.5',
    notional: '3',
    priceChange24h: null,
    imageUrl: '',
    isNative: false,
    ...fields
  })
  /** Has the service report these balances, and gives the tokens Newframe learned from it so far. */
  const refresh = async (balances: unknown) => {
    distort.balances = () => ({ balances })
    const operationId = `refresh-${++operations}`
    await core.tray.command({ type: 'portfolio.refresh', operationId })
    const { operations: results, tokens } = core.tray.state()
    expect(results[operationId]).toMatchObject({ status: 'succeeded' })
    return Object.values(tokens.byId).flatMap(({ sources, address }) =>
      sources.includes('portfolio') ? [address.slice(-1)] : []
    )
  }

  it('are not used until the human turns them on', async () => {
    expect(await refresh([token('a')])).toEqual([])
    await core.tray.command({
      type: 'settings.update',
      setting: 'auto-discover-tokens',
      provider: 'flash',
      value: true
    })
    expect(await refresh([token('a')])).toEqual(['a'])
  })

  it('are refused as a whole when they are not what was asked for', async () => {
    for (const nonsense of [
      undefined,
      [token('b'), null],
      [token('b'), token('c', { balance: 2 })],
      [token('b'), token('c', { tokenDecimals: undefined })],
      [token('b'), token('c', { tokenDecimals: -1 })]
    ]) {
      expect(await refresh(nonsense)).toEqual(['a'])
    }
  })

  it('are used without the rows that make no sense', async () => {
    expect(
      await refresh([
        token('b'),
        token('c', { balance: 'many' }),
        token('c', { balance: '-1' }),
        token('c', { balance: '0' }),
        token('c', { chain: 'nowhere' }),
        token('c', { address: '0xc' }),
        token('c', { tokenDecimals: 256 })
      ])
    ).toEqual(['a', 'b'])
  })
})
