import { afterEach, beforeEach, describe, expect, it, jest as timers, spyOn, type Mock } from 'bun:test'

import { SignTypedDataVersion, signTypedData } from '@metamask/eth-sig-util'
import {
  FLASH_ANVIL_CHAIN_ID,
  FLASH_BASE_CHAIN_ID,
  FLASH_BASE_USDC_ADDRESS,
  FLASH_BASE_WETH_ADDRESS,
  FLASH_NATIVE_ETH_TOKEN_ADDRESS,
  FLASH_USDC_ADDRESS,
  FLASH_WETH_ADDRESS
} from '@newframe/flash/constants'
import { getAddress, Interface, JsonRpcProvider, Wallet } from 'ethers'

import { LOCAL_MARKET_FILL_DELAY_MS } from './constants.ts'
import { handleLocalTradeRequest, resetLocalTradeState, subscribeLocalTradeOrders } from './handler.ts'

const funderWallet = new Wallet('0x59c6995e998f97a5a0044976f094538a2f7d1c9f4e35b7b4a39e621ce6b38a13')
const FUNDER_ADDRESS = funderWallet.address
const ZERO_ALLOWANCE = `0x${'0'.repeat(64)}`
const settlement = new Interface([
  'function swapExactInput(address payer, address recipient, address inputToken, address outputToken, uint256 inputAmount, uint256 outputAmount)'
])

interface OrderView {
  cancellable: boolean
  contraAsset: { chain: { id: string } }
  normalizedStatus: string
  open: boolean
  quoteId: string
  targetAsset: { chain: { id: string } }
}

interface JsonBody {
  actions: { approval: { kind: string } | null; wrap: unknown }
  bridgeQuoteId: string
  chainId: number
  contraAsset: string
  count: number
  evm: { approveTx: unknown; orderTypedData: string }
  expiresAt: string
  fillTransactionHash: string
  from: { asset: string }
  local: Record<string, unknown>
  message: string
  ok: boolean
  order: OrderView
  orderId: string
  orders: OrderView[]
  quoteId: string
  receiveAsset: { chainId: number }
  spentAsset: { chainId: number }
  steps: Array<{ kind: string; label?: string }>
  targetAsset: string
  to: { asset: string }
  wrap: unknown
}

interface OrderTypedDataJson {
  domain: { chainId: number }
  message: { quoteId?: string; settlementAsset: string }
}

function parseOrderTypedData(value: string): OrderTypedDataJson {
  const parsed: unknown = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || !('domain' in parsed) || !('message' in parsed)) {
    throw new Error('Expected order typed data')
  }
  const { domain, message } = parsed
  if (!domain || typeof domain !== 'object' || !message || typeof message !== 'object') {
    throw new Error('Expected order typed data domain and message')
  }
  const chainId = 'chainId' in domain ? domain.chainId : undefined
  const quoteId = 'quoteId' in message ? message.quoteId : undefined
  const settlementAsset = 'settlementAsset' in message ? message.settlementAsset : undefined
  if (
    typeof chainId !== 'number' ||
    (quoteId !== undefined && typeof quoteId !== 'string') ||
    typeof settlementAsset !== 'string'
  ) {
    throw new Error('Expected typed order fields')
  }
  return { domain: { chainId }, message: { quoteId, settlementAsset } }
}

async function signOrder(typedDataJson: string) {
  const typedData = JSON.parse(typedDataJson) as {
    domain: Record<string, unknown>
    types: Record<string, Array<{ name: string; type: string }>>
    message: Record<string, unknown>
  }
  const { EIP712Domain: _domain, ...types } = typedData.types
  return funderWallet.signTypedData(typedData.domain, types, typedData.message)
}

function signOrderAsNewframe(typedDataJson: string) {
  const data = JSON.parse(typedDataJson) as Extract<
    Parameters<typeof signTypedData>[0]['data'],
    { primaryType: string }
  >
  return signTypedData({
    privateKey: Buffer.from(funderWallet.privateKey.slice(2), 'hex'),
    data,
    version: SignTypedDataVersion.V4
  })
}

function signCancel(orderId: string) {
  return funderWallet.signMessage(`Definitive Flash v1 — Cancel Order\nOrder: ${orderId}`)
}

function quoteRequest(overrides: Record<string, unknown> = {}) {
  return {
    contraAsset: FLASH_USDC_ADDRESS,
    contraChain: 'anvil',
    funderAddress: FUNDER_ADDRESS,
    maxPriceImpact: '0.05',
    maxSlippage: '0.05',
    orderType: 'market',
    qty: '1',
    side: 'sell',
    targetAsset: FLASH_WETH_ADDRESS,
    targetChain: 'anvil',
    ...overrides
  }
}

async function requestQuote(overrides: Record<string, unknown> = {}) {
  const response = await post('/v1/quote', quoteRequest(overrides))

  return { response, body: await json(response) }
}

const get = (path: string) => handleLocalTradeRequest(new Request(`http://127.0.0.1:8422${path}`))
const post = (path: string, body: unknown, headers?: HeadersInit) =>
  handleLocalTradeRequest(
    new Request(`http://127.0.0.1:8422${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  )

async function json(response: Response) {
  return response.json() as Promise<JsonBody>
}

describe('local trade service handler', () => {
  let allowanceCall: Mock<typeof JsonRpcProvider.prototype.call>
  let sendTransaction: Mock<typeof Wallet.prototype.sendTransaction>

  beforeEach(() => {
    timers.useFakeTimers()
    resetLocalTradeState()
    allowanceCall = spyOn(JsonRpcProvider.prototype, 'call').mockResolvedValue(ZERO_ALLOWANCE)
    sendTransaction = spyOn(Wallet.prototype, 'sendTransaction').mockResolvedValue({
      hash: `0x${'1'.repeat(64)}`,
      wait: async () => ({ status: 1 })
    } as unknown as Awaited<ReturnType<Wallet['sendTransaction']>>)
  })

  afterEach(() => {
    allowanceCall.mockRestore()
    sendTransaction.mockRestore()
    timers.useRealTimers()
  })

  it('responds to health checks', async () => {
    const response = await get('/health')
    const body = await json(response)

    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.chainId).toBe(31337)
  })

  it('lists service-instance orders only', async () => {
    const missingFunder = await get('/v1/orders')
    const response = await get(`/v1/orders?funderAddress=${FUNDER_ADDRESS}`)
    const body = await json(response)

    expect(missingFunder.status).toBe(400)
    expect(response.status).toBe(200)
    expect(body.orders).toEqual([])
    expect(body.count).toBe(0)
  })

  it('returns the current Flash quote shape with notionals, fees, and local actions', async () => {
    const { response, body } = await requestQuote()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      orderType: 'market',
      side: 'sell',
      targetAsset: FLASH_WETH_ADDRESS.toLowerCase(),
      contraAsset: FLASH_USDC_ADDRESS.toLowerCase(),
      from: { asset: 'target', amount: '1', notional: '2400' },
      to: { asset: 'contra', amount: '2398.08', notional: '2398.08' },
      fees: { estimatedFeeNotional: '1.92' },
      evm: { permitTypedData: null },
      svm: null,
      local: {
        chain: 'anvil',
        maxPriceImpact: '0.05',
        maxSlippage: '0.05'
      }
    })
    expect(String(body.quoteId).startsWith('local-quote-')).toBe(true)
    expect(typeof body.evm.orderTypedData).toBe('string')
    expect(parseOrderTypedData(body.evm.orderTypedData).message.quoteId).toBe(body.quoteId)
    expect(body.evm.approveTx).toBeTruthy()
    expect(body.actions.approval?.kind).toBe('approve')
    expect(body.steps.find((step: Record<string, unknown>) => step.kind === 'sign')?.label).toBe('Sign order')
  })

  it('accepts limit expiry and optional trigger-limit prices', async () => {
    const expireTime = '2030-01-02T03:04:05.000Z'
    const limit = await requestQuote({
      expireTime,
      limitNotionalPrice: '2500',
      orderType: 'limit'
    })
    const triggerLimit = await requestQuote({
      expireTime,
      limitNotionalPrice: '2450',
      orderType: 'take-profit',
      triggers: [{ notionalPrice: '2600', triggerType: 'upper' }]
    })

    expect(limit.response.status).toBe(200)
    expect(limit.body.local).toMatchObject({ expireTime, limitNotionalPrice: '2500', triggers: [] })
    expect(triggerLimit.response.status).toBe(200)
    expect(triggerLimit.body.local).toMatchObject({
      expireTime,
      limitNotionalPrice: '2450',
      triggers: [{ notionalPrice: '2600', triggerType: 'upper' }]
    })
  })

  it('accepts scheduled and price-bounded TWAPs from 300 seconds', async () => {
    const startTime = '2099-01-02T03:04:05.000Z'
    const valid = await requestQuote({
      durationSeconds: 300,
      limitNotionalPrice: '2200',
      orderType: 'twap',
      startTime,
      twapBucketCount: 2
    })

    expect(valid.response.status).toBe(200)
    expect(valid.body.local).toMatchObject({
      limitNotionalPrice: '2200',
      startTime,
      twapBucketCount: 2
    })
    expect(valid.body.expiresAt).toBe('2099-01-02T03:09:05.000Z')

    for (const overrides of [
      { durationSeconds: 299, orderType: 'twap' },
      { durationSeconds: '300', orderType: 'twap' },
      { durationSeconds: 300, orderType: 'twap', twapBucketCount: 1 },
      { durationSeconds: 300, orderType: 'twap', twapBucketCount: 2.5 },
      { durationSeconds: 300, orderType: 'twap', startTime: 'not-a-date' },
      { durationSeconds: 300, orderType: 'twap', startTime: '2000-01-01T00:00:00.000Z' },
      { durationSeconds: 300, expireTime: '2030-01-02T03:04:05.000Z', orderType: 'twap' }
    ]) {
      const result = await requestQuote(overrides)
      expect(result.response.status).toBe(400)
    }
  })

  it('requires TWAP schedule and limit fields to echo on submit while omitting duration', async () => {
    const fields = {
      durationSeconds: 300,
      limitNotionalPrice: '2200',
      orderType: 'twap',
      startTime: '2099-01-02T03:04:05.000Z',
      twapBucketCount: 2
    }
    const quoted = await requestQuote(fields)
    const { durationSeconds: _durationSeconds, ...submitFields } = fields
    const submitBody = {
      ...quoteRequest(submitFields),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: await signOrder(quoted.body.evm.orderTypedData),
      evmOrderTypedData: quoted.body.evm.orderTypedData
    }
    const accepted = await post('/v1/order', submitBody)
    const mismatched = await post('/v1/order', {
      ...submitBody,
      startTime: '2099-01-02T04:04:05.000Z'
    })

    expect(accepted.status).toBe(200)
    expect(mismatched.status).toBe(400)
  })

  it('enforces supported stop, stop-loss, and take-profit side and trigger combinations', async () => {
    for (const overrides of [
      {
        orderType: 'stop',
        qty: '100',
        side: 'buy',
        triggers: [{ notionalPrice: '2500', triggerType: 'upper' }]
      },
      {
        orderType: 'stop-loss',
        triggers: [{ notionalPrice: '2200', triggerType: 'lower' }]
      },
      {
        orderType: 'take-profit',
        triggers: [{ notionalPrice: '2600', triggerType: 'upper' }]
      }
    ]) {
      const result = await requestQuote(overrides)
      expect(result.response.status).toBe(200)
    }

    const stopBuy = await requestQuote({
      orderType: 'stop',
      qty: '100',
      side: 'buy',
      triggers: [{ notionalPrice: '2500', triggerType: 'upper' }]
    })
    expect(stopBuy.body.from.asset).toBe('contra')
    expect(stopBuy.body.to.asset).toBe('target')

    for (const overrides of [
      { orderType: 'stop', triggers: [{ notionalPrice: '2500', triggerType: 'upper' }] },
      {
        orderType: 'stop',
        side: 'buy',
        triggers: [{ notionalPrice: '2200', triggerType: 'lower' }]
      },
      {
        orderType: 'stop-loss',
        side: 'buy',
        triggers: [{ notionalPrice: '2200', triggerType: 'lower' }]
      },
      {
        orderType: 'take-profit',
        triggers: [{ notionalPrice: '2600', triggerType: 'lower' }]
      },
      { orderType: 'take-profit', triggers: [] },
      {
        orderType: 'limit',
        limitNotionalPrice: '2500',
        triggers: [{ notionalPrice: '2600', triggerType: 'upper' }]
      }
    ]) {
      const result = await requestQuote(overrides)
      expect(result.response.status).toBe(400)
    }
  })

  it('rejects bracket orders and malformed protection or expiry fields', async () => {
    for (const overrides of [
      {
        orderType: 'bracket',
        triggers: [
          { notionalPrice: '2200', triggerType: 'lower' },
          { notionalPrice: '2600', triggerType: 'upper' }
        ]
      },
      { maxSlippage: '1.01' },
      { maxPriceImpact: '-0.01' },
      { expireTime: 'not-a-date', limitNotionalPrice: '2500', orderType: 'limit' }
    ]) {
      const result = await requestQuote(overrides)
      expect(result.response.status).toBe(400)
    }
  })

  it('requires submit fields and typed data to exactly echo the quote', async () => {
    const quoted = await requestQuote()
    const submitBody = {
      ...quoteRequest(),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: await signOrder(quoted.body.evm.orderTypedData),
      evmOrderTypedData: quoted.body.evm.orderTypedData
    }
    const accepted = await post('/v1/order', submitBody)

    expect(accepted.status).toBe(200)

    const mismatchedQuote = await requestQuote()
    const mismatched = await post('/v1/order', {
      ...submitBody,
      quoteId: mismatchedQuote.body.quoteId,
      evmOrderTypedData: '{}'
    })
    const quoteOnlyField = await post('/v1/order', {
      ...submitBody,
      durationSeconds: 300,
      quoteId: mismatchedQuote.body.quoteId,
      evmOrderTypedData: mismatchedQuote.body.evm.orderTypedData
    })
    const malformedQuoteReference = await post('/v1/order', {
      ...submitBody,
      quoteId: { invalid: true }
    })

    expect(mismatched.status).toBe(400)
    expect(quoteOnlyField.status).toBe(400)
    expect(malformedQuoteReference.status).toBe(404)
    expect((await json(malformedQuoteReference)).message).toBe('Unknown local Flash quote: ')
  })

  it('rejects wrong signers and expired quotes, and deduplicates a submit key', async () => {
    const quoted = await requestQuote({ limitNotionalPrice: '2500', orderType: 'limit' })
    const submitBody = {
      ...quoteRequest({ limitNotionalPrice: '2500', orderType: 'limit' }),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      evmOrderTypedData: quoted.body.evm.orderTypedData,
      userSignature: await signOrder(quoted.body.evm.orderTypedData)
    }
    const typedData = JSON.parse(quoted.body.evm.orderTypedData) as {
      domain: Record<string, unknown>
      types: Record<string, Array<{ name: string; type: string }>>
      message: Record<string, unknown>
    }
    const { EIP712Domain: _domain, ...orderTypes } = typedData.types
    const wrongSigner = await post('/v1/order', {
      ...submitBody,
      userSignature: await Wallet.createRandom().signTypedData(
        typedData.domain,
        orderTypes,
        typedData.message
      )
    })
    expect(wrongSigner.status).toBe(400)

    const first = await post('/v1/order', submitBody, { 'Idempotency-Key': 'test-submit' })
    const second = await post('/v1/order', submitBody, { 'Idempotency-Key': 'test-submit' })
    expect(first.status).toBe(200)
    const firstOrderId = (await json(first)).orderId
    expect(firstOrderId).toBe((await json(second)).orderId)

    const anotherQuote = await requestQuote({ limitNotionalPrice: '2500', orderType: 'limit' })
    const reused = await post(
      '/v1/order',
      {
        ...submitBody,
        quoteId: anotherQuote.body.quoteId,
        evmOrderTypedData: anotherQuote.body.evm.orderTypedData,
        userSignature: await signOrder(anotherQuote.body.evm.orderTypedData)
      },
      { 'Idempotency-Key': 'test-submit' }
    )
    expect(reused.status).toBe(409)

    timers.setSystemTime(Date.parse(quoted.body.expiresAt) + 1)
    const replay = await post('/v1/order', submitBody, { 'Idempotency-Key': 'test-submit' })
    expect(replay.status).toBe(200)
    expect((await json(replay)).orderId).toBe(firstOrderId)
    const changedReplay = await post(
      '/v1/order',
      { ...submitBody, userSignature: '0xwrong' },
      { 'Idempotency-Key': 'test-submit' }
    )
    expect(changedReplay.status).toBe(409)
    const expired = await post('/v1/order', submitBody)
    expect(expired.status).toBe(400)
    expect((await json(expired)).message).toContain('expired')
  })

  it('accepts a quote signed by Newframe hot signer V4', async () => {
    const quoted = await requestQuote({ limitNotionalPrice: '2500', orderType: 'limit' })
    const typedData = JSON.parse(quoted.body.evm.orderTypedData) as { types: Record<string, unknown> }
    expect(typedData.types.EIP712Domain).toEqual([
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' }
    ])
    const accepted = await post('/v1/order', {
      ...quoteRequest({ limitNotionalPrice: '2500', orderType: 'limit' }),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      evmOrderTypedData: quoted.body.evm.orderTypedData,
      userSignature: signOrderAsNewframe(quoted.body.evm.orderTypedData)
    })
    expect(accepted.status).toBe(200)
  })

  it('mirrors official funder lookup and canonical cancellation requirements', async () => {
    const quoted = await requestQuote({ limitNotionalPrice: '2500', orderType: 'limit' })
    const submit = await post('/v1/order', {
      ...quoteRequest({ limitNotionalPrice: '2500', orderType: 'limit' }),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: await signOrder(quoted.body.evm.orderTypedData),
      evmOrderTypedData: quoted.body.evm.orderTypedData
    })
    const submitted = await json(submit)
    const orderId = String(submitted.orderId)
    const missingFunder = await get(`/v1/orders/${orderId}`)
    const lookup = await get(`/v1/orders/${orderId}?funderAddress=${FUNDER_ADDRESS}`)
    const wrongCancel = await post(`/v1/orders/${orderId}/cancel`, {
      cancelMessage: orderId,
      userSignature: '0xcancel'
    })
    const cancelMessage = `Definitive Flash v1 — Cancel Order\nOrder: ${orderId}`
    const cancel = await post(`/v1/orders/${orderId}/cancel`, {
      cancelMessage,
      userSignature: await signCancel(orderId)
    })
    const wrongSignerCancel = await post(`/v1/orders/${orderId}/cancel`, {
      cancelMessage,
      userSignature: await Wallet.createRandom().signMessage(cancelMessage)
    })

    expect(submit.status).toBe(200)
    expect(missingFunder.status).toBe(400)
    expect(lookup.status).toBe(200)
    expect(wrongCancel.status).toBe(400)
    expect(cancel.status).toBe(200)
    expect(wrongSignerCancel.status).toBe(400)
  })

  for (const direction of [
    {
      name: 'Anvil to Base',
      targetAsset: FLASH_WETH_ADDRESS,
      targetChain: 'anvil',
      contraAsset: FLASH_BASE_USDC_ADDRESS,
      contraChain: 'base',
      side: 'sell',
      spentChainId: FLASH_ANVIL_CHAIN_ID,
      receiveChainId: FLASH_BASE_CHAIN_ID
    },
    {
      name: 'Base to Anvil',
      targetAsset: FLASH_BASE_WETH_ADDRESS,
      targetChain: 'base',
      contraAsset: FLASH_USDC_ADDRESS,
      contraChain: 'anvil',
      side: 'sell',
      spentChainId: FLASH_BASE_CHAIN_ID,
      receiveChainId: FLASH_ANVIL_CHAIN_ID
    }
  ]) {
    it(`keeps a ${direction.name} market order accepted until signed cancellation`, async () => {
      const published: Record<string, unknown>[] = []
      const unsubscribe = subscribeLocalTradeOrders((order) => published.push(order))
      const request = quoteRequest({
        contraAsset: direction.contraAsset,
        contraChain: direction.contraChain,
        recipientAddress: FUNDER_ADDRESS,
        side: direction.side,
        targetAsset: direction.targetAsset,
        targetChain: direction.targetChain
      })
      const quoteResponse = await post('/v1/quote', request)
      const quote = await json(quoteResponse)
      const typedData = parseOrderTypedData(quote.evm.orderTypedData)

      expect(quoteResponse.status).toBe(200)
      expect(quote.quoteId).toBe('')
      expect(String(quote.bridgeQuoteId).startsWith('local-bridge-')).toBe(true)
      expect(quote.actions).toEqual({ approval: null, wrap: null })
      expect(quote.wrap).toBeNull()
      expect(quote.evm.approveTx).toBeNull()
      expect(quote.steps.map((step: Record<string, unknown>) => step.kind)).toEqual(['sign', 'submit'])
      expect(typedData.domain.chainId).toBe(direction.spentChainId)
      expect(typedData.message.settlementAsset).toBe('0x0000000000000000000000000000000000005e77')
      expect(quote.spentAsset.chainId).toBe(direction.spentChainId)
      expect(quote.receiveAsset.chainId).toBe(direction.receiveChainId)

      const submittedResponse = await post('/v1/order', {
        ...request,
        targetAsset: quote.targetAsset,
        contraAsset: quote.contraAsset,
        bridgeQuoteId: quote.bridgeQuoteId,
        userSignature: await signOrder(quote.evm.orderTypedData),
        evmOrderTypedData: quote.evm.orderTypedData
      })
      const submitted = await json(submittedResponse)
      const orderId = String(submitted.orderId)

      expect(submittedResponse.status).toBe(200)
      expect(submitted.order).toMatchObject({
        normalizedStatus: 'accepted',
        open: true,
        cancellable: true,
        quoteId: ''
      })
      expect(submitted.order).not.toHaveProperty('chainId')
      expect(submitted.order.targetAsset.chain.id).toBe(direction.targetChain)
      expect(submitted.order.contraAsset.chain.id).toBe(direction.contraChain)

      timers.advanceTimersByTime(LOCAL_MARKET_FILL_DELAY_MS + 1)
      await Promise.resolve()
      expect(sendTransaction.mock.calls).toEqual([])

      const lookupResponse = await get(`/v1/orders/${orderId}?funderAddress=${FUNDER_ADDRESS}`)
      const lookup = await json(lookupResponse)
      const listResponse = await get(`/v1/orders?funderAddress=${FUNDER_ADDRESS}`)
      const list = await json(listResponse)
      expect(lookup).toMatchObject({ normalizedStatus: 'accepted', open: true, cancellable: true })
      expect(lookup).not.toHaveProperty('chainId')
      expect(list.orders).toHaveLength(1)
      expect(list.orders[0]).toMatchObject({ orderId, normalizedStatus: 'accepted', open: true })

      const cancelMessage = `Definitive Flash v1 — Cancel Order\nOrder: ${orderId}`
      const cancelResponse = await post(`/v1/orders/${orderId}/cancel`, {
        cancelMessage,
        userSignature: await signCancel(orderId)
      })
      const cancelled = await json(cancelResponse)
      expect(cancelResponse.status).toBe(200)
      expect(cancelled.order).toMatchObject({
        normalizedStatus: 'cancelled',
        open: false,
        cancellable: false
      })
      expect(cancelled.order).not.toHaveProperty('chainId')
      expect(published.map((order) => order.normalizedStatus)).toEqual(['accepted', 'cancelled'])
      expect(published.every((order) => !('chainId' in order))).toBe(true)
      unsubscribe()
    })
  }

  it('keeps distinct cross-chain market quotes addressable across protection changes', async () => {
    const crossChainRequest = quoteRequest({
      contraAsset: FLASH_BASE_USDC_ADDRESS,
      contraChain: 'base',
      recipientAddress: FUNDER_ADDRESS,
      targetChain: 'anvil'
    })
    const first = await requestQuote({
      ...crossChainRequest,
      maxSlippage: '0.01'
    })
    const second = await requestQuote({
      ...crossChainRequest,
      maxSlippage: '0.02'
    })

    expect(first.response.status).toBe(200)
    expect(second.response.status).toBe(200)
    expect(first.body.bridgeQuoteId).not.toBe(second.body.bridgeQuoteId)

    const submitted = await post('/v1/order', {
      ...crossChainRequest,
      maxSlippage: '0.01',
      targetAsset: first.body.targetAsset,
      contraAsset: first.body.contraAsset,
      bridgeQuoteId: first.body.bridgeQuoteId,
      userSignature: await signOrder(first.body.evm.orderTypedData),
      evmOrderTypedData: first.body.evm.orderTypedData
    })

    expect(submitted.status).toBe(200)
  })

  it('continues to fill same-chain Anvil market orders after the local delay', async () => {
    const quoted = await requestQuote()
    const submittedResponse = await post('/v1/order', {
      ...quoteRequest(),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: await signOrder(quoted.body.evm.orderTypedData),
      evmOrderTypedData: quoted.body.evm.orderTypedData
    })
    const submitted = await json(submittedResponse)
    const orderId = String(submitted.orderId)

    expect(submitted.order).toMatchObject({ normalizedStatus: 'accepted', open: true, cancellable: false })
    timers.advanceTimersByTime(LOCAL_MARKET_FILL_DELAY_MS)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    const lookup = await json(await get(`/v1/orders/${orderId}?funderAddress=${FUNDER_ADDRESS}`))
    expect(sendTransaction.mock.calls).toHaveLength(1)
    expect(lookup).toMatchObject({ normalizedStatus: 'filled', open: false, cancellable: false })
    expect(lookup.fillTransactionHash).toBe(`0x${'1'.repeat(64)}`)
  })

  it('signs and delivers to the requested recipient, defaulting to the funder, and signs none cross-network', async () => {
    const recipient = getAddress('0x00000000000000000000000000000000000000aa')
    for (const [overrides, expected] of [
      [{}, FUNDER_ADDRESS],
      [{ recipientAddress: recipient }, recipient]
    ] as const) {
      sendTransaction.mockClear()
      const request = quoteRequest(overrides)
      const quoted = await requestQuote(overrides)
      const typedData = JSON.parse(quoted.body.evm.orderTypedData) as { message: { recipient: string } }
      expect(typedData.message.recipient).toBe(expected)
      const submitted = await json(
        await post('/v1/order', {
          ...request,
          targetAsset: quoted.body.targetAsset,
          contraAsset: quoted.body.contraAsset,
          quoteId: quoted.body.quoteId,
          userSignature: await signOrder(quoted.body.evm.orderTypedData),
          evmOrderTypedData: quoted.body.evm.orderTypedData
        })
      )
      expect(submitted.order).toMatchObject({ recipientAddress: expected })

      timers.advanceTimersByTime(LOCAL_MARKET_FILL_DELAY_MS)
      await Promise.resolve()
      const call = settlement.parseTransaction({ data: String(sendTransaction.mock.calls[0]?.[0].data) })
      expect(call?.args.payer).toBe(FUNDER_ADDRESS)
      expect(call?.args.recipient).toBe(expected)
    }

    const crossRequest = quoteRequest({
      contraAsset: FLASH_BASE_USDC_ADDRESS,
      contraChain: 'base',
      recipientAddress: recipient
    })
    const cross = await json(await post('/v1/quote', crossRequest))
    const crossTypedData = JSON.parse(cross.evm.orderTypedData) as {
      types: { Order: Array<{ name: string }> }
      message: Record<string, unknown>
    }
    expect(crossTypedData.types.Order.map((field) => field.name)).not.toContain('recipient')
    expect(crossTypedData.message).not.toHaveProperty('recipient')
    const crossSubmitted = await json(
      await post('/v1/order', {
        ...crossRequest,
        targetAsset: cross.targetAsset,
        contraAsset: cross.contraAsset,
        bridgeQuoteId: cross.bridgeQuoteId,
        userSignature: await signOrder(cross.evm.orderTypedData),
        evmOrderTypedData: cross.evm.orderTypedData
      })
    )
    expect(crossSubmitted.order).toMatchObject({ recipientAddress: recipient })
  })

  it('quotes a signed permit instead of an approval for an EIP-2612 token and uses it before the fill', async () => {
    const token = new Interface([
      'function DOMAIN_SEPARATOR() view returns (bytes32)',
      'function nonces(address) view returns (uint256)',
      'function name() view returns (string)',
      'function permit(address owner,address spender,uint256 value,uint256 deadline,uint8 v,bytes32 r,bytes32 s)'
    ])
    allowanceCall.mockImplementation(async ({ data }) => {
      const selector = String(data).slice(0, 10)
      if (selector === token.getFunction('DOMAIN_SEPARATOR')?.selector) {
        return `0x${'11'.repeat(32)}`
      }
      if (selector === token.getFunction('name')?.selector) {
        return token.encodeFunctionResult('name', ['Wrapped Ether'])
      }
      if (selector === token.getFunction('nonces')?.selector) {
        return token.encodeFunctionResult('nonces', [7n])
      }
      if (selector === '0x54fd4d50') {
        throw new Error('execution reverted')
      }
      return ZERO_ALLOWANCE
    })
    const quoted = await requestQuote()
    const permitJson = String((quoted.body.evm as unknown as { permitTypedData: string }).permitTypedData)
    const permit = JSON.parse(permitJson) as {
      domain: Record<string, unknown>
      types: Record<string, Array<{ name: string; type: string }>>
      message: Record<string, unknown>
    }
    expect(quoted.body.actions.approval).toBeNull()
    expect(quoted.body.evm.approveTx).toBeNull()
    expect(permit.domain).toMatchObject({
      name: 'Wrapped Ether',
      version: '1',
      verifyingContract: getAddress(FLASH_WETH_ADDRESS)
    })
    expect(permit.message).toMatchObject({ owner: FUNDER_ADDRESS, value: '1000000000000000000', nonce: '7' })

    const { EIP712Domain: _domain, ...permitTypes } = permit.types
    const permitSignature = await funderWallet.signTypedData(permit.domain, permitTypes, permit.message)
    const stranger = await Wallet.createRandom().signTypedData(permit.domain, permitTypes, permit.message)
    const orderSignature = await signOrder(quoted.body.evm.orderTypedData)
    const rejected = await post('/v1/order', {
      ...quoteRequest(),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: orderSignature,
      evmOrderTypedData: quoted.body.evm.orderTypedData,
      evmPermitTypedData: permitJson,
      evmPermitSignature: stranger
    })
    expect(rejected.status).toBe(400)
    const accepted = await post('/v1/order', {
      ...quoteRequest(),
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: orderSignature,
      evmOrderTypedData: quoted.body.evm.orderTypedData,
      evmPermitTypedData: permitJson,
      evmPermitSignature: permitSignature
    })
    expect(accepted.status).toBe(200)

    timers.advanceTimersByTime(LOCAL_MARKET_FILL_DELAY_MS)
    for (let tick = 0; tick < 6; tick += 1) {
      await Promise.resolve()
    }
    const [permitTx, fillTx] = sendTransaction.mock.calls.map(([tx]) => tx)
    expect(permitTx.to).toBe(getAddress(FLASH_WETH_ADDRESS))
    expect(token.parseTransaction({ data: String(permitTx.data) })?.args.owner).toBe(FUNDER_ADDRESS)
    expect(settlement.parseTransaction({ data: String(fillTx.data) })?.name).toBe('swapExactInput')
  })

  it('uses the settlement contract native token address for ETH output', async () => {
    const request = quoteRequest({ contraAsset: FLASH_NATIVE_ETH_TOKEN_ADDRESS })
    const quoted = await requestQuote({ contraAsset: FLASH_NATIVE_ETH_TOKEN_ADDRESS })
    const submittedResponse = await post('/v1/order', {
      ...request,
      targetAsset: quoted.body.targetAsset,
      contraAsset: quoted.body.contraAsset,
      quoteId: quoted.body.quoteId,
      userSignature: await signOrder(quoted.body.evm.orderTypedData),
      evmOrderTypedData: quoted.body.evm.orderTypedData
    })
    expect(submittedResponse.status).toBe(200)

    timers.advanceTimersByTime(LOCAL_MARKET_FILL_DELAY_MS)
    await Promise.resolve()
    const transaction = sendTransaction.mock.calls[0]?.[0]
    const call = settlement.parseTransaction({ data: String(transaction.data) })
    expect(call?.args.outputToken).toBe('0x0000000000000000000000000000000000000000')
  })

  it('returns clear errors for unknown quote submits and unsupported quote assets', async () => {
    const submit = await post('/v1/order', { quoteId: 'missing', userSignature: '0xsig' })
    const submitBody = await json(submit)

    expect(submit.status).toBe(404)
    expect(submitBody.message).toContain('Unknown local Flash quote')

    const quote = await post('/v1/quote', {
      contraAsset: '0x0000000000000000000000000000000000000000',
      funderAddress: FUNDER_ADDRESS,
      qty: '1',
      side: 'sell',
      targetAsset: '0x0000000000000000000000000000000000000001'
    })
    const quoteBody = await json(quote)

    expect(quote.status).toBe(500)
    expect(quoteBody.message).toContain('Unsupported local Flash target asset')
  })

  it('rejects object-valued chain, asset, and order type fields with domain errors', async () => {
    for (const { overrides, message } of [
      {
        overrides: { targetChain: {} },
        message: 'Unsupported local Flash target chain'
      },
      {
        overrides: { targetAsset: {} },
        message: 'Unsupported local Flash target asset'
      },
      {
        overrides: { orderType: {} },
        message: 'Unsupported local Flash order type'
      }
    ]) {
      const result = await requestQuote(overrides)

      expect(result.response.status).toBe(500)
      expect(result.body.message).toBe(message)
    }
  })
})
