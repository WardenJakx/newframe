import { afterEach, beforeEach, describe, expect, it, jest as timers, mock } from 'bun:test'
import { EventEmitter } from 'node:events'

import { flashBaseUrl, flashHeaders, flashWebSocketUrl } from '@newframe/flash/api'
import {
  FLASH_NATIVE_ETH_ASSET,
  FLASH_USDC_ASSET,
  FLASH_WETH_ASSET,
  getFlashAssetsForChain
} from '@newframe/flash/assets'
import {
  FLASH_BASE_USDC_ADDRESS,
  FLASH_BASE_WETH_ADDRESS,
  FLASH_LIMIT_ORDER_TYPE,
  FLASH_MARKET_ORDER_TYPE,
  FLASH_TAKE_PROFIT_ORDER_TYPE,
  FLASH_TWAP_ORDER_TYPE
} from '@newframe/flash/constants'
import type { FlashBoundQuoteRequest } from '@newframe/flash/contracts'
import {
  buildFlashQuoteBody,
  buildFlashSubmitBody,
  normalizeFlashQuoteResponse
} from '@newframe/flash/protocol'
import WebSocket from 'ws'

import { NATIVE_CURRENCY } from '../../../features/tokens/domain/constants.ts'
import { createInternet } from '../../internet/index.ts'
import createCanonicalStore from '../../state/store/createCanonicalStore.ts'
import store from '../../state/store/index.ts'
import { createFlashService } from './index.ts'

interface TestQuoteRaw {
  evm: {
    orderTypedData: unknown
    orderTypedDataRaw?: string
  }
}

const testQuoteRaw = (raw: unknown) => raw as TestQuoteRaw
const parseOrderTypedData = (raw: string) => JSON.parse(raw) as { message: { toToken: string } }
const originalEnv = { ...process.env }
const originalFetch = globalThis.fetch
const assetRateService = { observe: mock() }
const accountAddress = '0x0000000000000000000000000000000000000001'
const services: ReturnType<typeof createFlashService>[] = []
const baseWireFields = {
  funderAddress: accountAddress,
  targetChain: 'anvil',
  contraChain: 'anvil',
  targetAsset: FLASH_WETH_ASSET.address.toLowerCase(),
  contraAsset: FLASH_USDC_ASSET.address.toLowerCase(),
  side: 'sell',
  qty: '1',
  orderType: 'market',
  maxSlippage: '0.005'
}
const jsonHeaders = { 'content-type': 'application/json' }
const jsonResponse = (payload: unknown, status = 200, statusText?: string) =>
  new Response(JSON.stringify(payload), { status, statusText, headers: jsonHeaders })
const queuedJsonResponses = (payloads: unknown[]) => {
  return async () => {
    const payload = payloads.shift()
    if (payload === undefined) {
      throw new Error('Unexpected Flash request')
    }
    return jsonResponse(payload)
  }
}
type FetchImplementation = (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>
async function flushMicrotasks() {
  for (let turn = 0; turn < 20; turn++) {
    await Promise.resolve()
  }
}
function openInternet() {
  const internet = createInternet((input, init) => fetch(input, init))
  internet.setOpen(true)
  return internet
}
function installFetch(implementation: FetchImplementation) {
  const fetchMock = mock(implementation)
  globalThis.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}
function flashWithFetch(implementation: FetchImplementation, overrides: Record<string, unknown> = {}) {
  const fetchMock = installFetch(implementation)
  const flash = createFlashService({ assetRateService, internet: openInternet(), store, ...overrides })
  services.push(flash)
  return { fetchMock, flash }
}
function fetchUrl(input: Parameters<typeof fetch>[0] | undefined) {
  if (typeof input === 'string') {
    return input
  }
  if (input instanceof URL) {
    return input.href
  }
  if (input instanceof Request) {
    return input.url
  }
  throw new Error('Expected a fetch URL')
}
// Matches the `ws` package's WHATWG surface: text frames arrive as strings, binary frames as bytes.
class FakeFlashWebSocket extends EventEmitter {
  readyState: number = WebSocket.CONNECTING
  addEventListener(type: string, listener: (event?: unknown) => void) {
    this.on(type, listener)
  }
  open() {
    this.readyState = WebSocket.OPEN
    this.emit('open')
  }
  receive(payload: unknown, encoding: 'array-buffer' | 'buffer' | 'text' = 'text') {
    const text = JSON.stringify(payload)
    const bytes = Buffer.from(text)
    if (encoding === 'array-buffer') {
      this.emit('message', { data: Uint8Array.from(bytes).buffer })
    } else if (encoding === 'buffer') {
      this.emit('message', { data: bytes })
    } else {
      this.emit('message', { data: text })
    }
  }
  send(_message: string) {
    // Tests inject server frames directly.
  }
  close() {
    if (this.readyState >= WebSocket.CLOSING) {
      return
    }
    this.readyState = WebSocket.CLOSED
    this.emit('close')
  }
  terminate() {
    this.close()
  }
}
const quoteRequest = () =>
  ({
    accountAddress,
    chainId: 31337,
    contraAsset: FLASH_USDC_ASSET,
    inputAmount: '1',
    orderType: FLASH_MARKET_ORDER_TYPE,
    qty: '1',
    side: 'sell' as const,
    slippage: '0.50',
    targetAsset: FLASH_WETH_ASSET
  }) satisfies FlashBoundQuoteRequest
const quoteResponse = (overrides: Record<string, unknown> = {}) => ({
  quoteId: 'quote-1',
  from: { asset: 'target', amount: '1', notional: '2400' },
  to: { asset: 'contra', amount: '2398.08', notional: '2398.08' },
  fees: { estimatedFeeNotional: '1.92' },
  ...overrides
})
const rateResponse = (targetAmount: string, targetNotional: string, contraNotional: string) => ({
  from: { asset: 'target', amount: targetAmount, notional: targetNotional },
  to: { asset: 'contra', amount: '1200', notional: contraNotional }
})
const normalizedQuote = (
  response: Record<string, unknown> = {},
  request: FlashBoundQuoteRequest = quoteRequest()
) => normalizeFlashQuoteResponse(quoteResponse(response), request)
function submitFixture(
  requestOverrides: Partial<FlashBoundQuoteRequest>,
  responseOverrides: Record<string, unknown>,
  submitOverrides: Record<string, unknown> = {}
) {
  const request = { ...quoteRequest(), ...requestOverrides } as FlashBoundQuoteRequest
  const quote = normalizedQuote(responseOverrides, request)
  return {
    body: buildFlashSubmitBody({ ...request, orderSignature: '0xsignature', quote, ...submitOverrides }),
    quote
  }
}
const orderTypedData = (quoteId?: string) =>
  quoteId
    ? { domain: { chainId: 31337 }, primaryType: 'Order', types: { Order: [] }, message: { quoteId } }
    : { domain: { chainId: 31337 }, types: {}, message: {} }
const officialAssetRef = (address: string, id: string, name: string, ticker: string) => ({
  id,
  name,
  address,
  ticker,
  chain: { id: 'eip155:8453', name: 'base', namespace: 'eip155' }
})
const officialFill = (
  targetAmount = '1',
  contraAmount = '2398.08',
  averagePrice = contraAmount,
  averageNotionalPrice = '2400'
) => ({ targetAmount, contraAmount, averagePrice, averageNotionalPrice })
const officialOrder = (overrides: Record<string, unknown> = {}) => ({
  orderId: '00000000-0000-4000-8000-000000000001',
  orderType: 'limit',
  side: 'sell',
  status: 'ORDER_STATUS_PARTIALLY_FILLED',
  funderAddress: accountAddress,
  targetAsset: officialAssetRef(FLASH_BASE_WETH_ADDRESS, 'flash-base-weth', 'Wrapped Ether', 'WETH'),
  contraAsset: officialAssetRef(FLASH_BASE_USDC_ADDRESS, 'flash-base-usdc', 'USD Coin', 'USDC'),
  qty: '1',
  filled: officialFill(),
  placedAt: '2026-07-14T08:00:00.000Z',
  acceptedAt: '2026-07-14T08:01:00.000Z',
  closedAt: null,
  ...overrides
})
const canonicalToken = (
  asset: { address: string; decimals: number; name: string; symbol: string },
  chainId: number
) => ({
  address: asset.address.toLowerCase(),
  chainId,
  decimals: asset.decimals,
  name: asset.name,
  symbol: asset.symbol
})
const canonicalAsset = (address: string, symbol: string, decimals: number) => ({
  id: `8453:${address.toLowerCase()}`,
  symbol,
  decimals,
  chainId: 8453
})
const sendOrders = (socket: FakeFlashWebSocket, type: 'snapshot' | 'update', ...orders: unknown[]) =>
  socket.receive({ channel: 'orders', type, orders })
const sendOfficialOrder = (
  socket: FakeFlashWebSocket,
  type: 'snapshot' | 'update',
  order: Record<string, unknown>
) => sendOrders(socket, type, officialOrder(order))

const startAiSession = (
  flash: ReturnType<typeof createFlashService>,
  accountAddress: string,
  sessionId: string,
  ttl = 60_000
) => flash.startAiSession({ accountAddress, expiresAt: Date.now() + ttl, sessionId })
describe('main Flash facade helpers', () => {
  beforeEach(() => {
    assetRateService.observe.mockClear()
    process.env.FRAME_PROFILE = 'dev'
  })
  afterEach(() => {
    for (const flash of services.splice(0)) {
      flash.dispose()
    }
    timers.useRealTimers()
    globalThis.fetch = originalFetch
    process.env = { ...originalEnv }
  })
  it.each([
    ['dev', 'http://127.0.0.1:8422/v1', 'ws://127.0.0.1:8422/v1/ws', undefined],
    [
      'prod',
      'https://flash.definitive.fi/v1',
      'wss://flash.definitive.fi/v1/ws',
      'dpka_513a2bd7_57a2_46d2_927b_2a3857fe271b'
    ]
  ])('uses %s endpoints and packaged auth', (profile, baseUrl, webSocketUrl, apiKey) => {
    Object.assign(process.env, { FRAME_PROFILE: profile })
    expect(flashBaseUrl()).toBe(baseUrl)
    expect(flashWebSocketUrl()).toBe(webSocketUrl)
    expect(flashHeaders()['x-definitive-api-key'] || undefined).toBe(apiKey)
  })
  it('maps app quote payloads to Flash REST quote bodies', () => {
    const body = buildFlashQuoteBody(quoteRequest())
    expect(body).toMatchObject(baseWireFields)
    expect(body).not.toHaveProperty('inputAmount')
    expect(body).not.toHaveProperty('slippage')
  })
  it('maps advanced fields and trigger schema while preserving protection omission semantics', () => {
    const triggerBody = buildFlashQuoteBody({
      ...quoteRequest(),
      expireTime: '2026-08-01T00:00:00Z',
      limitNotionalPrice: '1700',
      maxPriceImpact: '5',
      orderType: 'stop-loss',
      stopLossNotionalPrice: '1750'
    })
    expect(triggerBody).toMatchObject({
      expireTime: '2026-08-01T00:00:00Z',
      limitNotionalPrice: '1700',
      maxPriceImpact: '0.05',
      triggers: [{ notionalPrice: '1750', triggerType: 'lower' }]
    })
    expect(triggerBody).not.toHaveProperty('stopLossNotionalPrice')
    const twapBody = buildFlashQuoteBody({
      ...quoteRequest(),
      durationSeconds: '300',
      limitNotionalPrice: '1700',
      maxPriceImpact: '2.5',
      orderType: 'twap',
      startTime: '2099-08-01T00:00:00Z',
      twapBucketCount: '12'
    })
    expect(twapBody).toMatchObject({
      durationSeconds: 300,
      limitNotionalPrice: '1700',
      maxPriceImpact: '0.025',
      startTime: '2099-08-01T00:00:00Z',
      twapBucketCount: 12
    })
    const omitted = buildFlashQuoteBody({
      ...quoteRequest(),
      limitNotionalPrice: '2500',
      maxPriceImpact: undefined,
      orderType: 'limit',
      slippage: undefined
    })
    const zero = buildFlashQuoteBody({
      ...quoteRequest(),
      maxPriceImpact: '0',
      slippage: '0'
    })
    expect(omitted).not.toHaveProperty('maxSlippage')
    expect(omitted).not.toHaveProperty('maxPriceImpact')
    expect(zero).toMatchObject({ maxSlippage: '0', maxPriceImpact: '0' })
  })
  it('uses string fallbacks instead of object stringification in quote responses', () => {
    const quote = normalizedQuote({
      quoteId: { value: 'quote-object' },
      from: { asset: {}, amount: {}, notional: {} },
      to: { asset: {}, amount: {}, notional: {} }
    })

    expect(quote).toMatchObject({
      id: '',
      inputAmount: '',
      inputNotional: '',
      outputAmount: '0',
      outputNotional: '',
      from: { asset: 'target' },
      to: { asset: 'contra' }
    })
  })
  it('accepts mainnet when the packaged runtime has no explicit environment', () => {
    delete (process.env as Partial<NodeJS.ProcessEnv>).NODE_ENV
    delete (process.env as Partial<NodeJS.ProcessEnv>).FRAME_PROFILE
    const request: FlashBoundQuoteRequest = quoteRequest()
    request.chainId = 1
    request.targetAsset = { ...FLASH_WETH_ASSET, chainId: 1, id: `1:${FLASH_WETH_ASSET.address}` }
    request.contraAsset = { ...FLASH_USDC_ASSET, chainId: 1, id: `1:${FLASH_USDC_ASSET.address}` }
    expect(buildFlashQuoteBody(request)).toMatchObject({
      targetChain: 'ethereum',
      contraChain: 'ethereum'
    })
  })
  it('maps native assets to the Flash 0xeeee sentinel', () => {
    const body = buildFlashQuoteBody({
      ...quoteRequest(),
      targetAsset: FLASH_NATIVE_ETH_ASSET
    })
    expect(body.targetAsset).toBe('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
  })
  it.each([
    ['Base USDC -> Ethereum WETH', 8453, 1],
    ['Ethereum USDC -> Base WETH', 1, 8453]
  ])(
    'preserves the live %s cross-chain quote and submit contract',
    (_label, sourceChainId, targetChainId) => {
      Object.assign(process.env, { FRAME_PROFILE: 'prod' })
      const contraAsset = getFlashAssetsForChain(sourceChainId).find((asset) => asset.symbol === 'USDC')!
      const targetAsset = getFlashAssetsForChain(targetChainId).find((asset) => asset.symbol === 'WETH')!
      const bridgeQuoteId = `bridge-${sourceChainId}-${targetChainId}`
      const bridgeSentinel = '0x000000000000000000000000000000000DEFdeaD'
      const typedData = {
        domain: { chainId: sourceChainId },
        primaryType: 'Order',
        types: { Order: [] },
        message: { toToken: bridgeSentinel }
      }
      const request = {
        accountAddress,
        contraAsset,
        inputAmount: '100',
        orderType: FLASH_MARKET_ORDER_TYPE,
        qty: '100',
        side: 'buy' as const,
        targetAsset
      } satisfies FlashBoundQuoteRequest
      const raw = quoteResponse({
        quoteId: '',
        bridgeQuoteId,
        targetAsset: targetAsset.address,
        contraAsset: contraAsset.address,
        from: { asset: 'contra', amount: '100', notional: '100' },
        to: { asset: 'target', amount: '0.04', notional: '99' },
        evm: {
          approval: {
            amount: '100',
            amountRaw: '100000000',
            evmTx: {
              chainId: sourceChainId,
              to: contraAsset.address,
              data: '0x095ea7b3'
            }
          },
          orderTypedData: JSON.stringify(typedData)
        }
      })
      const quote = normalizeFlashQuoteResponse(
        sourceChainId === 8453 ? { quote: raw, bridgeQuoteId } : raw,
        request
      )
      expect(quote.id).toBe('')
      expect(quote.actions?.approval?.tx.chainId).toBe(sourceChainId)
      const submittedTypedData = JSON.stringify(testQuoteRaw(quote.raw).evm.orderTypedData)
      expect(parseOrderTypedData(submittedTypedData).message.toToken).toBe(bridgeSentinel)

      const body = buildFlashSubmitBody({
        ...request,
        bridgeQuoteId,
        evmOrderTypedData: JSON.stringify(typedData),
        orderSignature: '0xcrosschainsignature',
        quote
      })
      expect(body).toEqual({
        funderAddress: accountAddress,
        recipientAddress: accountAddress,
        targetChain: targetChainId === 1 ? 'ethereum' : 'base',
        contraChain: sourceChainId === 1 ? 'ethereum' : 'base',
        targetAsset: targetAsset.address,
        contraAsset: contraAsset.address,
        side: 'buy',
        qty: '100',
        orderType: 'market',
        bridgeQuoteId,
        userSignature: '0xcrosschainsignature',
        evmOrderTypedData: JSON.stringify(typedData)
      })
      expect(body).not.toHaveProperty('quoteId')
      expect(parseOrderTypedData(body.evmOrderTypedData!).message.toToken).not.toBe(body.targetAsset)
    }
  )
  it('rejects cross-chain advanced orders before contacting Flash', () => {
    Object.assign(process.env, { FRAME_PROFILE: 'prod' })
    const targetAsset = getFlashAssetsForChain(1).find((asset) => asset.symbol === 'WETH')!
    const contraAsset = getFlashAssetsForChain(8453).find((asset) => asset.symbol === 'USDC')!
    expect(() =>
      buildFlashQuoteBody({
        accountAddress,
        targetAsset,
        contraAsset,
        inputAmount: '100',
        qty: '100',
        side: 'buy',
        orderType: 'limit'
      })
    ).toThrow('market orders only')
  })
  it('normalizes quote responses and preserves serialized typed data through submission', () => {
    const typedData = orderTypedData('quote-1')
    const quote = normalizedQuote({
      evm: {
        approveTx: { to: FLASH_WETH_ASSET.address, data: '0x095ea7b3' },
        orderTypedData: JSON.stringify(typedData)
      }
    })
    expect(quote.id).toBe('quote-1')
    expect(quote.spentAsset.symbol).toBe('WETH')
    expect(quote.receiveAsset.symbol).toBe('USDC')
    expect(quote.inputAmount).toBe('1')
    expect(quote.inputNotional).toBe('2400')
    expect(quote.outputAmount).toBe('2398.08')
    expect(quote.outputNotional).toBe('2398.08')
    expect(quote.fees).toEqual([{ label: 'Estimated fee (USD)', amount: '1.92' }])
    expect(quote.actions?.approval?.tx.to).toBe(FLASH_WETH_ASSET.address)
    expect(quote.steps.map((step) => step.kind)).toEqual(['approve', 'sign', 'submit'])
    expect(testQuoteRaw(quote.raw).evm.orderTypedData).toEqual(typedData)
    expect(testQuoteRaw(quote.raw).evm.orderTypedDataRaw).toBe(JSON.stringify(typedData))
    const submitTypedData = orderTypedData('submit-quote')
    const orderTypedDataRaw = ` ${JSON.stringify(submitTypedData)} `
    const permitTypedDataRaw = `\n${JSON.stringify({ ...submitTypedData, primaryType: 'Permit' })}\n`
    const { body } = submitFixture(
      {},
      {
        quoteId: 'submit-quote',
        evm: { orderTypedData: orderTypedDataRaw, permitTypedData: permitTypedDataRaw }
      },
      { evmPermitSignature: '0xpermit' }
    )
    expect(body).toMatchObject({
      ...baseWireFields,
      quoteId: 'submit-quote',
      userSignature: '0xsignature',
      evmOrderTypedData: orderTypedDataRaw,
      evmPermitTypedData: permitTypedDataRaw,
      evmPermitSignature: '0xpermit'
    })
    expect(body).not.toHaveProperty('rawQuote')
    expect(body).not.toHaveProperty('inputAmount')
  })
  it('omits quote-only expiry fields from limit and TWAP submits', () => {
    const typedData = JSON.stringify(orderTypedData())
    const limitRequest = {
      ...quoteRequest(),
      expireTime: '2030-01-02T03:04:05.000Z',
      limitNotionalPrice: '2500',
      orderType: 'limit' as const
    }
    const twapRequest = {
      ...quoteRequest(),
      durationSeconds: 300,
      limitNotionalPrice: '2300',
      maxPriceImpact: '5',
      orderType: 'twap' as const,
      startTime: '2099-08-01T00:00:00Z',
      twapBucketCount: 12
    }
    const response = quoteResponse({
      quoteId: 'advanced-submit-quote',
      evm: { orderTypedData: typedData }
    })
    const limitBody = submitFixture(limitRequest, response, { orderSignature: '0xlimit' }).body
    const twapBody = submitFixture(twapRequest, response, { orderSignature: '0xtwap' }).body
    expect(limitBody).not.toHaveProperty('expireTime')
    expect(twapBody).not.toHaveProperty('durationSeconds')
    expect(twapBody).toMatchObject({
      limitNotionalPrice: '2300',
      maxPriceImpact: '0.05',
      startTime: '2099-08-01T00:00:00Z',
      twapBucketCount: 12
    })
  })
  it('submits the wrapped asset when the quote spends native ETH', () => {
    const { body, quote } = submitFixture(
      { targetAsset: FLASH_NATIVE_ETH_ASSET },
      {
        quoteId: 'native-submit-quote',
        targetAsset: FLASH_WETH_ASSET.address,
        contraAsset: FLASH_USDC_ASSET.address,
        wrap: {
          nativeAsset: FLASH_NATIVE_ETH_ASSET.address,
          wrappedAsset: FLASH_WETH_ASSET.address,
          evmTx: { to: FLASH_WETH_ASSET.address, data: '0xd0e30db0', value: '0xde0b6b3a7640000' }
        },
        evm: {
          approveTx: { to: FLASH_WETH_ASSET.address, data: '0x095ea7b3' },
          orderTypedData: JSON.stringify(orderTypedData())
        }
      }
    )
    expect(body.targetAsset).toBe(FLASH_WETH_ASSET.address)
    expect(body.targetAsset).not.toBe(FLASH_NATIVE_ETH_ASSET.address)
    expect(body.contraAsset).toBe(FLASH_USDC_ASSET.address)
    expect(quote.actions?.approval?.asset.symbol).toBe('WETH')
    expect(quote.actions?.approval?.label).toBe('Approve WETH')
  })
  it('includes the complete structured Flash error response in request errors', async () => {
    const payload = {
      error: {
        code: 'invalid_quote',
        details: [{ field: 'qty', issue: 'must be greater than zero' }],
        message: 'Quote validation failed'
      },
      requestId: 'request-123'
    }
    const { flash } = flashWithFetch(async () => jsonResponse(payload, 400, 'Bad Request'))
    expect(flash.quote(quoteRequest())).rejects.toThrow(
      `Flash API 400 Bad Request: ${JSON.stringify(payload)}`
    )
  })
  it('forwards every available normalized quote-leg rate in one canonical batch', async () => {
    const observe = mock()
    const responses = [
      rateResponse('2', '4800', '1200'),
      rateResponse('2', '4800', ''),
      rateResponse('0', '4800', '1200'),
      rateResponse('NaN', '4800', '-1')
    ]
    const nativeRate = { chainId: 31337, address: NATIVE_CURRENCY, usdRate: 2400 }
    const usdcRate = { chainId: 31337, address: FLASH_USDC_ASSET.address.toLowerCase(), usdRate: 1 }
    const { flash } = flashWithFetch(queuedJsonResponses(responses), { assetRateService: { observe } })
    const request = { ...quoteRequest(), targetAsset: FLASH_NATIVE_ETH_ASSET }
    await flash.quote(request)
    await flash.quote(request)
    await flash.quote(request)
    const invalidQuote = await flash.quote(request)
    expect(observe).toHaveBeenNthCalledWith(1, 'flash', [nativeRate, usdcRate])
    expect(observe).toHaveBeenNthCalledWith(2, 'flash', [nativeRate])
    expect(observe).toHaveBeenNthCalledWith(3, 'flash', [usdcRate])
    expect(observe).toHaveBeenCalledTimes(3)
    expect(invalidQuote.quote.inputAmount).toBe('NaN')
  })
  it('only forwards quote-leg rates from orders priced at the market', async () => {
    const observe = mock()
    const { flash } = flashWithFetch(async () => jsonResponse(rateResponse('2', '4800', '1200')), {
      assetRateService: { observe }
    })
    const priced = [
      { orderType: FLASH_LIMIT_ORDER_TYPE, limitNotionalPrice: '2400' },
      { orderType: FLASH_TWAP_ORDER_TYPE, durationSeconds: 3600, limitNotionalPrice: '2400' },
      { orderType: FLASH_TAKE_PROFIT_ORDER_TYPE, triggers: [{ notionalPrice: '2400', triggerType: 'upper' }] }
    ] satisfies Partial<FlashBoundQuoteRequest>[]
    for (const overrides of priced) {
      await flash.quote({ ...quoteRequest(), ...overrides })
    }
    expect(observe).not.toHaveBeenCalled()

    await flash.quote({ ...quoteRequest(), orderType: FLASH_TWAP_ORDER_TYPE, durationSeconds: 3600 })
    expect(observe).toHaveBeenCalledTimes(1)
  })
  it('does not fail a successful quote when rate observation is discarded', async () => {
    const observe = mock(() => {
      throw new Error('discarded observation')
    })
    const { flash } = flashWithFetch(
      async () => jsonResponse(quoteResponse({ quoteId: 'best-effort-rate' })),
      {
        assetRateService: { observe }
      }
    )
    const result = await flash.quote(quoteRequest())
    expect(result.quote.id).toBe('best-effort-rate')
    expect(observe).toHaveBeenCalledTimes(1)
  })
  it('normalizes official root order assets, qty, fills, and timestamps from list responses', async () => {
    const { flash, fetchMock } = flashWithFetch(async () => jsonResponse({ orders: [officialOrder()] }))
    const result = await flash.listOrders({
      accountAddress,
      pageSize: 250,
      status: ['partially-filled', 'ORDER_STATUS_CANCELLED']
    })
    const order = result.orders[0]
    const url = new URL(fetchUrl(fetchMock.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/v1/orders')
    expect(url.searchParams.get('funderAddress')).toBe(accountAddress)
    expect(url.searchParams.get('statuses')).toBe('ORDER_STATUS_PARTIALLY_FILLED,ORDER_STATUS_CANCELLED')
    expect(url.searchParams.get('pageSize')).toBe('200')
    expect(url.searchParams.has('chain')).toBe(false)
    expect(order).toMatchObject({
      status: 'partially-filled',
      qty: '1',
      spentAmount: '1',
      outputAmount: '2398.08',
      filledOutputAmount: '2398.08',
      averageFillPrice: '2400',
      createdAt: Date.parse('2026-07-14T08:00:00.000Z'),
      updatedAt: Date.parse('2026-07-14T08:01:00.000Z'),
      targetAsset: canonicalAsset(FLASH_BASE_WETH_ADDRESS, 'WETH', 18),
      contraAsset: canonicalAsset(FLASH_BASE_USDC_ADDRESS, 'USDC', 6),
      spentAsset: { symbol: 'WETH' },
      receiveAsset: { symbol: 'USDC' }
    })
    expect(order).not.toHaveProperty('chainId')
  })
  it('resolves order assets by chain and address, not Flash names', async () => {
    const { flash } = flashWithFetch(async () =>
      jsonResponse({
        orders: [
          officialOrder({
            status: 'ORDER_STATUS_FILLED',
            contraAsset: officialAssetRef(FLASH_BASE_USDC_ADDRESS, 'flash-base-usdc', '', 'USDC')
          })
        ]
      })
    )
    const { orders } = await flash.listOrders({ accountAddress })
    expect(orders[0]).toMatchObject({ status: 'filled', contraAsset: { symbol: 'USDC', name: 'USD Coin' } })
  })

  it('keeps persisted orders and notifications isolated across real Flash service graphs', async () => {
    const memoryStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
    const firstStore = createCanonicalStore(memoryStorage).store
    const secondStore = createCanonicalStore(memoryStorage).store
    const firstOrderId = '00000000-0000-4000-8000-000000000011'
    const secondOrderId = '00000000-0000-4000-8000-000000000022'
    const responses = [
      officialOrder({
        orderId: firstOrderId,
        status: 'ORDER_STATUS_FILLED',
        closedAt: '2026-07-14T08:02:00.000Z'
      }),
      officialOrder({
        orderId: secondOrderId,
        funderAddress: '0x0000000000000000000000000000000000000002',
        status: 'ORDER_STATUS_REJECTED',
        closedAt: '2026-07-14T08:03:00.000Z'
      })
    ]
    installFetch(queuedJsonResponses(responses.map((order) => ({ orders: [order] }))))
    const firstFlash = createFlashService({ assetRateService, internet: openInternet(), store: firstStore })
    const secondFlash = createFlashService({ assetRateService, internet: openInternet(), store: secondStore })
    services.push(firstFlash, secondFlash)
    await firstFlash.listOrders({ accountAddress })
    await secondFlash.listOrders({ accountAddress: '0x0000000000000000000000000000000000000002' })
    for (const [ownStore, ownId, ownState, status, foreignId] of [
      [firstStore, firstOrderId, 'completed', 'filled', secondOrderId],
      [secondStore, secondOrderId, 'failed', 'rejected', firstOrderId]
    ] as const) {
      expect(Object.keys(ownStore.getState().main.orders)).toEqual([ownId])
      expect(ownStore.getState().view.notifications[`flash-order:${ownId}`]).toMatchObject({
        state: ownState,
        metadata: { orderId: ownId, status }
      })
      expect(ownStore.getState().view.notifications[`flash-order:${foreignId}`]).toBeUndefined()
    }
  })
  it('treats every undocumented non-open Flash status as terminal', async () => {
    const order = officialOrder({
      orderId: 'unknown-terminal-status',
      status: 'ORDER_STATUS_SETTLED',
      closedAt: '2026-07-14T08:02:00.000Z'
    })
    const { flash } = flashWithFetch(async () => jsonResponse({ orders: [order] }))
    const result = await flash.listOrders({ accountAddress })
    expect(result.orders[0]).toMatchObject({
      status: 'terminated',
      rawStatus: 'ORDER_STATUS_SETTLED',
      open: false
    })
  })
  it('keeps a terminal order when a stale read reports it open again', async () => {
    const orderId = 'stale-read-order'
    const order = (status: string) =>
      officialOrder({
        orderId,
        status,
        filled: null,
        closedAt: status === 'ORDER_STATUS_FILLED' ? '2026-07-14T08:02:00.000Z' : null
      })
    const { flash } = flashWithFetch(
      queuedJsonResponses([
        { order: order('ORDER_STATUS_FILLED') },
        { order: order('ORDER_STATUS_ACCEPTED') }
      ])
    )
    await flash.getOrder({ accountAddress, orderId })
    const stale = await flash.getOrder({ accountAddress, orderId })

    expect(stale.order).toMatchObject({ status: 'filled', open: false })
    expect(store.getState().main.orders[orderId]).toMatchObject({
      status: 'filled',
      terminalAt: expect.any(Number) as unknown
    })
    expect(store.getState().view.notifications[`flash-order:${orderId}`]).toMatchObject({
      state: 'completed'
    })
  })
  it('treats object-valued statuses as terminated and missing statuses as accepted', async () => {
    const orders = [
      officialOrder({ orderId: 'object-status', status: {} }),
      officialOrder({ orderId: 'missing-status', status: undefined })
    ]
    const { flash } = flashWithFetch(async () => jsonResponse({ orders }))
    const result = await flash.listOrders({ accountAddress })

    expect(Object.fromEntries(result.orders.map(({ orderId, status }) => [orderId, status]))).toEqual({
      'missing-status': 'accepted',
      'object-status': 'terminated'
    })
  })
  it('uses official get and cancel request shapes with root order responses', async () => {
    const orderId = '00000000-0000-4000-8000-000000000002'
    const accountAddress = '0x0000000000000000000000000000000000000002'
    const responses = [
      {
        order: officialOrder({
          orderId,
          funderAddress: accountAddress,
          side: 'buy',
          qty: '100',
          filled: officialFill('0.041', '100', '2439.02439', '2439.02')
        }),
        fills: []
      },
      { ok: true }
    ]
    const { flash, fetchMock } = flashWithFetch(queuedJsonResponses(responses))
    const detail = await flash.getOrder({ accountAddress, orderId })
    const getUrl = new URL(fetchUrl(fetchMock.mock.calls[0]?.[0]))
    expect(getUrl.pathname).toBe(`/v1/orders/${orderId}`)
    expect(getUrl.searchParams.get('funderAddress')).toBe(accountAddress)
    expect(detail.order).toMatchObject({
      side: 'buy',
      qty: '100',
      spentAmount: '100',
      filledOutputAmount: '0.041',
      averageFillPrice: '2439.02',
      spentAsset: { symbol: 'USDC' },
      receiveAsset: { symbol: 'WETH' }
    })
    const cancelled = await flash.cancelOrder({ orderId, signature: '0xcancel-signature' })
    const cancelUrl = new URL(fetchUrl(fetchMock.mock.calls[1]?.[0]))
    const cancelInit = fetchMock.mock.calls[1]?.[1] as RequestInit
    if (typeof cancelInit.body !== 'string') {
      throw new Error('Expected a JSON request body')
    }
    expect(cancelUrl.pathname).toBe(`/v1/orders/${orderId}/cancel`)
    expect(JSON.parse(cancelInit.body)).toEqual({
      cancelMessage: `Definitive Flash v1 — Cancel Order\nOrder: ${orderId}`,
      userSignature: '0xcancel-signature'
    })
    expect(cancelled.order.status).toBe('cancelled')
  })
  it('tracks submitted order assets and refreshes positions on partial fills and terminal states', async () => {
    const request = { ...quoteRequest(), orderType: 'limit' as const }
    const quote = normalizeFlashQuoteResponse(
      {
        quoteId: 'position-quote',
        inputAmount: '1',
        outputAmount: '2398.08',
        evm: { orderTypedData: { domain: { chainId: 31337 }, types: {}, message: {} } }
      },
      request
    )
    const orderId = 'position-order'
    const orderQuote = { ...quote, quoteId: quote.id }
    const orderResponse = (status: string, filledOutputAmount?: string) => ({
      orderId,
      status,
      filledOutputAmount,
      quote: orderQuote
    })
    const responses = [
      { orderId, status: 'accepted' },
      orderResponse('partially_filled', '1000'),
      orderResponse('partially_filled', '1000'),
      orderResponse('partially_filled', '1500'),
      orderResponse('cancelled', '1500')
    ]
    const track = mock()
    const refresh = mock((_update: { chainId: number }) => {})
    const { flash, fetchMock } = flashWithFetch(queuedJsonResponses(responses), {
      positionSync: { track, refresh }
    })
    await flash.submitOrder({
      ...request,
      quote,
      quoteId: quote.id,
      idempotencyKey: quote.id,
      signature: '0xsignature'
    })
    const submitInit = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(submitInit.headers).get('Idempotency-Key') ?? undefined).toBe(quote.id)
    expect(new Headers(submitInit.headers).get('content-type')).toBe('application/json')
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith({
      address: request.accountAddress,
      chainId: 31337,
      tokens: [canonicalToken(FLASH_WETH_ASSET, 31337), canonicalToken(FLASH_USDC_ASSET, 31337)]
    })
    expect(refresh).not.toHaveBeenCalled()
    for (const expectedRefreshes of [1, 1, 2, 3]) {
      await flash.getOrder({ orderId })
      expect(refresh).toHaveBeenCalledTimes(expectedRefreshes)
    }
    expect(refresh).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: request.accountAddress, chainId: 31337 })
    )
  })
  it('syncs each participating chain once and attributes filled notifications to the receive chain', async () => {
    const socket = new FakeFlashWebSocket()
    const track = mock()
    const refresh = mock((_update: { chainId: number }) => {})
    const funderAddress = '0x00000000000000000000000000000000000000c1'
    const orderId = 'cross-chain-order'
    const targetAsset = { ...FLASH_WETH_ASSET, id: `1:${FLASH_WETH_ASSET.address}`, chainId: 1 }
    const contraAsset = { ...FLASH_USDC_ASSET, id: `8453:${FLASH_USDC_ASSET.address}`, chainId: 8453 }
    const flash = createFlashService({
      assetRateService,
      internet: openInternet(),
      store,
      createWebSocket: () => socket as unknown as WebSocket,
      positionSync: { track, refresh }
    })
    services.push(flash)
    expect(startAiSession(flash, funderAddress, 'cross-chain-session')).toBe(true)
    socket.open()

    sendOrders(
      socket,
      'snapshot',
      officialOrder({
        orderId,
        funderAddress,
        status: 'ORDER_STATUS_ACCEPTED',
        targetAsset,
        contraAsset,
        filled: null
      })
    )
    await Bun.sleep(0)

    const notification = () => store.getState().view.notifications[`flash-order:${orderId}`]
    expect(track.mock.calls).toHaveLength(2)
    expect(track).toHaveBeenNthCalledWith(1, {
      address: funderAddress,
      chainId: 1,
      tokens: [canonicalToken(targetAsset, 1)]
    })
    expect(track).toHaveBeenNthCalledWith(2, {
      address: funderAddress,
      chainId: 8453,
      tokens: [canonicalToken(contraAsset, 8453)]
    })
    expect(notification()).toMatchObject({
      state: 'pending',
      leadingIcon: { chainId: 1 },
      target: { chainId: 1 }
    })

    sendOrders(
      socket,
      'update',
      officialOrder({
        orderId,
        funderAddress,
        status: 'ORDER_STATUS_FILLED',
        targetAsset,
        contraAsset,
        closedAt: '2026-07-14T08:02:00.000Z'
      })
    )
    await Bun.sleep(0)

    expect(refresh.mock.calls).toHaveLength(2)
    expect(refresh.mock.calls.map(([update]) => update.chainId)).toEqual([1, 8453])
    expect(notification()).toMatchObject({
      state: 'completed',
      detail: 'Filled 1 WETH -> 2398.08 USDC',
      leadingIcon: { chainId: 8453 },
      target: { chainId: 8453 }
    })
  })
  it('hydrates external WebSocket orders through the canonical order, notification, and position path', async () => {
    const sockets: FakeFlashWebSocket[] = []
    const track = mock()
    const refresh = mock((_update: { chainId: number }) => {})
    const accountAddress = '0x00000000000000000000000000000000000000a1'
    const orderId = 'websocket-ai-session-order'
    const flash = createFlashService({
      assetRateService,
      internet: openInternet(),
      store,
      createWebSocket: () => {
        const socket = new FakeFlashWebSocket()
        sockets.push(socket)
        return socket as unknown as WebSocket
      },
      positionSync: { track, refresh }
    })
    services.push(flash)
    for (const sessionId of ['ai-session-one', 'ai-session-two']) {
      expect(startAiSession(flash, accountAddress, sessionId)).toBe(true)
    }
    expect(sockets).toHaveLength(2)
    const socket = sockets[0]
    const persistedOrder = () => store.getState().main.orders[orderId]
    const notification = () => store.getState().view.notifications[`flash-order:${orderId}`]
    socket.open()
    socket.receive(
      {
        channel: 'subscriptions',
        type: 'ack',
        subscriptions: ['orders', 'heartbeats']
      },
      'array-buffer'
    )
    socket.receive(
      {
        channel: 'orders',
        type: 'snapshot',
        orders: [
          officialOrder({
            orderId,
            funderAddress: accountAddress,
            status: 'ORDER_STATUS_ACCEPTED',
            filled: null
          })
        ]
      },
      'buffer'
    )
    await Bun.sleep(0)
    expect(persistedOrder()).toMatchObject({ accountAddress, status: 'accepted', open: true })
    expect(notification()).toMatchObject({ state: 'pending', metadata: { orderId, status: 'accepted' } })
    expect(track).toHaveBeenCalledTimes(1)
    const partial = officialOrder({
      orderId,
      funderAddress: accountAddress,
      status: 'ORDER_STATUS_PARTIALLY_FILLED',
      filled: officialFill('0.5', '1200', '2400')
    })
    sendOrders(socket, 'update', partial)
    sendOrders(socket, 'update', partial)
    await Bun.sleep(0)
    expect(persistedOrder()).toMatchObject({ status: 'partially-filled', filledOutputAmount: '1200' })
    expect(refresh).toHaveBeenCalledTimes(1)
    sendOfficialOrder(socket, 'update', {
      orderId,
      funderAddress: accountAddress,
      status: 'ORDER_STATUS_FILLED',
      closedAt: '2026-07-14T08:02:00.000Z'
    })
    await Bun.sleep(0)
    expect(persistedOrder()).toMatchObject({ status: 'filled', open: false })
    expect(notification()).toMatchObject({ state: 'completed', metadata: { orderId, status: 'filled' } })
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(flash.stopAiSession('ai-session-one')).toBe(true)
    expect(sockets[0].readyState).toBe(WebSocket.CLOSED)
    expect(sockets[1].readyState).toBe(WebSocket.CONNECTING)
    expect(flash.stopAiSession('ai-session-two')).toBe(true)
    expect(sockets[1].readyState).toBe(WebSocket.CLOSED)
  })
  it('stops order polling and streams while the internet is closed and resumes them when it opens', async () => {
    timers.useFakeTimers()
    const internet = openInternet()
    const sockets: FakeFlashWebSocket[] = []
    const order = officialOrder({
      orderId: 'paused-open-order',
      status: 'ORDER_STATUS_ACCEPTED',
      filled: null
    })
    const { fetchMock, flash } = flashWithFetch(async () => jsonResponse({ order, orders: [order] }), {
      internet,
      createWebSocket: () => {
        sockets.push(new FakeFlashWebSocket())
        return sockets.at(-1) as unknown as WebSocket
      }
    })
    await flash.listOrders({ accountAddress })
    startAiSession(flash, '0x00000000000000000000000000000000000000b1', 'paused-session', 60 * 60 * 1000)
    const requests = fetchMock.mock.calls.length

    internet.setOpen(false)
    timers.advanceTimersByTime(10 * 60 * 1000)
    await flushMicrotasks()

    expect(fetchMock.mock.calls).toHaveLength(requests)
    expect(sockets.map((socket) => socket.readyState)).toEqual([WebSocket.CLOSED])

    internet.setOpen(true)
    timers.advanceTimersByTime(5 * 60 * 1000)
    await flushMicrotasks()

    expect(sockets.map((socket) => socket.readyState)).toEqual([WebSocket.CLOSED, WebSocket.CONNECTING])
    expect(fetchMock.mock.calls.length).toBeGreaterThan(requests)
  })
  it('reconnects an order stream that stops receiving heartbeats', () => {
    timers.useFakeTimers()
    installFetch(async () => jsonResponse({ orders: [] }))
    const sockets: FakeFlashWebSocket[] = []
    const flash = createFlashService({
      assetRateService,
      internet: openInternet(),
      store,
      createWebSocket: () => {
        sockets.push(new FakeFlashWebSocket())
        return sockets.at(-1) as unknown as WebSocket
      }
    })
    services.push(flash)
    startAiSession(flash, '0x00000000000000000000000000000000000000a3', 'silent-session', 60 * 60 * 1000)
    sockets[0].open()
    sockets[0].receive({ channel: 'subscriptions', type: 'ack', subscriptions: ['orders', 'heartbeats'] })

    timers.advanceTimersByTime(10_000)
    sockets[0].receive({ channel: 'heartbeats', type: 'heartbeat', counter: 1 })
    timers.advanceTimersByTime(10_000)
    expect(sockets[0].readyState).toBe(WebSocket.OPEN)

    timers.advanceTimersByTime(5_000)
    expect(sockets[0].readyState).toBe(WebSocket.CLOSED)
    timers.advanceTimersByTime(1_000)
    expect(sockets).toHaveLength(2)
  })
  it('backs off reconnects until the server acknowledges the orders subscription', () => {
    timers.useFakeTimers()
    installFetch(async () => jsonResponse({ orders: [] }))
    const sockets: FakeFlashWebSocket[] = []
    const flash = createFlashService({
      assetRateService,
      internet: openInternet(),
      store,
      createWebSocket: () => {
        sockets.push(new FakeFlashWebSocket())
        return sockets.at(-1) as unknown as WebSocket
      }
    })
    services.push(flash)
    const rejectAfterOpen = (socket = sockets.at(-1)!) => {
      socket.open()
      socket.receive({ type: 'error', code: 'CONNECTION_LIMIT', message: 'too many connections' })
    }
    startAiSession(flash, '0x00000000000000000000000000000000000000a4', 'limited-session', 60 * 60 * 1000)

    rejectAfterOpen()
    timers.advanceTimersByTime(1_000)
    rejectAfterOpen()
    // The second retry waits at least half of a doubled 2s backoff.
    timers.advanceTimersByTime(999)
    expect(sockets).toHaveLength(2)
    timers.advanceTimersByTime(1_001)
    expect(sockets).toHaveLength(3)

    sockets[2].open()
    sockets[2].receive({ channel: 'subscriptions', type: 'ack', subscriptions: ['orders'] })
    sockets[2].receive({ type: 'error', code: 'CONNECTION_LIMIT', message: 'too many connections' })
    timers.advanceTimersByTime(1_000)
    expect(sockets).toHaveLength(4)
  })
  it('does not reconnect a rejected API key when the internet comes back', () => {
    timers.useFakeTimers()
    installFetch(async () => jsonResponse({ orders: [] }))
    const internet = openInternet()
    const sockets: FakeFlashWebSocket[] = []
    const flash = createFlashService({
      assetRateService,
      internet,
      store,
      createWebSocket: () => {
        sockets.push(new FakeFlashWebSocket())
        return sockets.at(-1) as unknown as WebSocket
      }
    })
    services.push(flash)
    startAiSession(flash, '0x00000000000000000000000000000000000000a5', 'rejected-session', 60 * 60 * 1000)
    sockets[0].open()
    sockets[0].receive({ type: 'error', code: 'UNAUTHORIZED', message: 'invalid api key' })

    internet.setOpen(false)
    internet.setOpen(true)
    timers.advanceTimersByTime(60_000)

    expect(sockets).toHaveLength(1)
  })
  it('closes an AI session order stream when its session expires', () => {
    timers.useFakeTimers()
    const socket = new FakeFlashWebSocket()
    const flash = createFlashService({
      assetRateService,
      internet: openInternet(),
      store,
      createWebSocket: () => socket as unknown as WebSocket
    })
    services.push(flash)
    expect(
      startAiSession(flash, '0x00000000000000000000000000000000000000a2', 'expiring-ai-session', 25)
    ).toBe(true)
    timers.advanceTimersByTime(25)
    expect(socket.readyState).toBe(WebSocket.CLOSED)
    expect(flash.stopAiSession('expiring-ai-session')).toBe(false)
  })
})
