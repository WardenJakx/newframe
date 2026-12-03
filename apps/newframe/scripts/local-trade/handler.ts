import { createHash } from 'node:crypto'

import {
  FLASH_NATIVE_ETH_ASSET,
  FLASH_WETH_ASSET,
  getFlashAssetsForChain,
  toFlashApiAssetAddress
} from '@newframe/flash/assets'
import { getFlashChainIdFromSlug, getFlashChainSlug } from '@newframe/flash/chains'
import {
  FLASH_ANVIL_CHAIN_ID,
  FLASH_BRACKET_ORDER_TYPE,
  FLASH_LIMIT_ORDER_TYPE,
  FLASH_MARKET_ORDER_TYPE,
  FLASH_STOP_LOSS_ORDER_TYPE,
  FLASH_STOP_ORDER_TYPE,
  FLASH_TAKE_PROFIT_ORDER_TYPE,
  FLASH_TWAP_ORDER_TYPE
} from '@newframe/flash/constants'
import { getFlashAssetPairChains, getReceiveAsset, getSpentAsset } from '@newframe/flash/pair'
import {
  type FlashAsset,
  type FlashOrderType,
  type FlashQuote,
  type FlashQuoteAction,
  type FlashStep,
  type FlashTradeSide
} from '@newframe/flash/schemas'
import {
  Interface,
  JsonRpcProvider,
  MaxUint256,
  Signature,
  Wallet,
  formatUnits,
  getAddress,
  isAddress,
  parseUnits,
  verifyMessage,
  verifyTypedData
} from 'ethers'

import {
  FLASH_MAX_TWAP_BUCKET_COUNT,
  FLASH_MAX_TWAP_DURATION_SECONDS,
  FLASH_MIN_TWAP_BUCKET_COUNT,
  FLASH_MIN_TWAP_DURATION_SECONDS,
  cleanFlashDecimal,
  positiveFlashNumber
} from '../../src/features/transactions/trade/domain/policy.ts'
import { LOCAL_MARKET_FILL_DELAY_MS } from './constants.ts'

type LocalOrderStatus = 'accepted' | 'filled' | 'cancelled' | 'rejected'

interface LocalQuoteRecord {
  body: Record<string, unknown>
  quote: FlashQuote
  response: Record<string, unknown>
}

interface LocalOrderRecord {
  accountAddress: string
  permit?: { typedData: string; signature: string }
  recipientAddress: string
  bridgeQuoteId?: string
  cancellable: boolean
  chain: string
  createdAt: string
  fillTransactionHash?: string | null
  filledOutputAmount?: string | null
  open: boolean
  orderId: string
  orderType: FlashOrderType
  quote: FlashQuote
  quoteId: string
  rawError?: string | null
  side: FlashTradeSide
  status: LocalOrderStatus
  updatedAt: string
}

const ANVIL_RPC_URL = process.env.ANVIL_RPC_URL ?? process.env.FLASH_ANVIL_RPC_URL ?? 'http://127.0.0.1:8545'
const GAS_PAYER_PRIVATE_KEY =
  process.env.FLASH_ANVIL_GAS_PAYER_PRIVATE_KEY ??
  process.env.ANVIL_DEPLOYER_PRIVATE_KEY ??
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const LOCAL_CHAIN_SLUG = 'anvil'
const LOCAL_MOCK_FLASH_SETTLEMENT_ADDRESS = '0x0000000000000000000000000000000000005e77'
type LocalTrigger = {
  notionalPrice: string
  triggerType: 'lower' | 'upper'
}

class LocalTradeValidationError extends Error {}

const quotes = new Map<string, LocalQuoteRecord>()
const orders = new Map<string, LocalOrderRecord>()
const idempotentOrders = new Map<
  string,
  { quoteReference: string; bodyFingerprint: string; orderId: string }
>()
const orderListeners = new Set<(order: Record<string, unknown>) => void>()

export function subscribeLocalTradeOrders(listener: (order: Record<string, unknown>) => void) {
  orderListeners.add(listener)
  return () => orderListeners.delete(listener)
}

export function localOpenOrderSnapshot(funderAddress: string) {
  const funder = funderAddress.trim().toLowerCase()

  return Array.from(orders.values())
    .filter((order) => order.open && order.accountAddress.toLowerCase() === funder)
    .map(orderResponse)
}

function persistOrder(order: LocalOrderRecord) {
  orders.set(order.orderId, order)
  const payload = orderResponse(order)

  for (const listener of orderListeners) {
    try {
      listener(payload)
    } catch (error) {
      console.warn('[local-trade] order listener failed', error)
    }
  }

  return order
}

const erc20Interface = new Interface([
  'function allowance(address owner,address spender) view returns (uint256)',
  'function approve(address spender,uint256 amount) returns (bool)',
  'function balanceOf(address owner) view returns (uint256)'
])
const permitInterface = new Interface([
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function nonces(address owner) view returns (uint256)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function permit(address owner,address spender,uint256 value,uint256 deadline,uint8 v,bytes32 r,bytes32 s)'
])
const wethInterface = new Interface(['function deposit() payable'])
const settlementInterface = new Interface([
  'function swapExactInput(address payer,address recipient,address inputToken,address outputToken,uint256 inputAmount,uint256 outputAmount) returns (uint256)'
])

const mockUsdRates: Record<string, number> = {
  ETH: 2400,
  WETH: 2400,
  USDC: 1
}

function provider() {
  // Anvil mines every second; ethers' default 4s polling would make each fill wait for several blocks.
  return new JsonRpcProvider(ANVIL_RPC_URL, FLASH_ANVIL_CHAIN_ID, {
    pollingInterval: 250,
    staticNetwork: true
  })
}

function wallet() {
  return new Wallet(GAS_PAYER_PRIVATE_KEY, provider())
}

function nowIso() {
  return new Date().toISOString()
}

function jsonResponse(payload: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers)
  if (!responseHeaders.has('content-type')) {
    responseHeaders.set('content-type', 'application/json')
  }
  return new Response(JSON.stringify(payload), {
    status,
    headers: responseHeaders
  })
}

function errorResponse(error: unknown, status = 500) {
  const message = error instanceof Error ? error.message : String(error)

  return jsonResponse({ error: message, message }, status)
}

function validationError(message: string): never {
  throw new LocalTradeValidationError(message)
}

async function readJson(req: Request) {
  try {
    return objectRecord(await req.json())
  } catch {
    throw new Error('Request body must be valid JSON')
  }
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function cleanOptionalAmount(amount: unknown, label: string) {
  if (amount === undefined || amount === null || amount === '') {
    return ''
  }

  const clean = cleanFlashDecimal(amount)
  if (!positiveFlashNumber(clean)) {
    validationError(`Local Flash ${label} must be a positive decimal`)
  }

  return clean
}

function optionalProtection(value: unknown, label: string) {
  if (value === undefined || value === null || value === '') {
    return undefined
  }

  const clean = cleanFlashDecimal(value)
  const parsed = Number(clean)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    validationError(`Local Flash ${label} must be a decimal from 0 to 1`)
  }

  return clean
}

function optionalTime(value: unknown, field: 'expireTime' | 'startTime') {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) {
    validationError(`Local Flash ${field} must be a valid ISO-8601 timestamp`)
  }
  return value.trim()
}

function integerField(value: unknown, label: string, minimum: number, maximum?: number) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    validationError(`Local Flash ${label} must be an integer`)
  }
  if (value < minimum || (maximum !== undefined && value > maximum)) {
    const range = maximum === undefined ? `at least ${minimum}` : `${minimum} to ${maximum}`
    validationError(`Local Flash ${label} must be ${range}`)
  }

  return value
}

function localTriggers(value: unknown): LocalTrigger[] {
  if (value === undefined || value === null) {
    return []
  }
  if (!Array.isArray(value)) {
    validationError('Local Flash triggers must be an array')
  }

  return value.map((trigger, index) => {
    const record = objectRecord(trigger)
    const notionalPrice = cleanOptionalAmount(record.notionalPrice, `triggers[${index}].notionalPrice`)
    const triggerType = record.triggerType

    if (!notionalPrice) {
      validationError(`Local Flash triggers[${index}].notionalPrice is required`)
    }
    if (triggerType !== 'lower' && triggerType !== 'upper') {
      validationError(`Local Flash triggers[${index}].triggerType must be lower or upper`)
    }

    return { notionalPrice, triggerType }
  })
}

function ensureNoTriggers(triggers: LocalTrigger[], orderType: FlashOrderType) {
  if (triggers.length) {
    validationError(`Local Flash triggers are not allowed for ${orderType}`)
  }
}

function ensureNoTwapFields(body: Record<string, unknown>, orderType: FlashOrderType) {
  if (body.durationSeconds !== undefined || body.twapBucketCount !== undefined) {
    validationError(`Local Flash TWAP fields are not allowed for ${orderType}`)
  }
}

function validateOrderParameters(
  body: Record<string, unknown>,
  orderType: FlashOrderType,
  side: FlashTradeSide
) {
  const limitNotionalPrice = cleanOptionalAmount(body.limitNotionalPrice, 'limitNotionalPrice')
  const maxSlippage = optionalProtection(body.maxSlippage, 'maxSlippage')
  const maxPriceImpact = optionalProtection(body.maxPriceImpact, 'maxPriceImpact')
  const expireTime = optionalTime(body.expireTime, 'expireTime')
  const startTime = optionalTime(body.startTime, 'startTime')
  const triggers = localTriggers(body.triggers)
  let durationSeconds: number | undefined
  let twapBucketCount: number | undefined

  if (orderType === FLASH_BRACKET_ORDER_TYPE) {
    validationError('Local Flash bracket orders are not supported')
  }

  if (orderType === FLASH_MARKET_ORDER_TYPE) {
    ensureNoTriggers(triggers, orderType)
    ensureNoTwapFields(body, orderType)
    if (limitNotionalPrice) {
      validationError('Local Flash limitNotionalPrice is not allowed for market')
    }
    if (expireTime) {
      validationError('Local Flash expireTime is not allowed for market')
    }
    if (startTime) {
      validationError('Local Flash startTime is not allowed for market')
    }
  }

  if (orderType === FLASH_LIMIT_ORDER_TYPE) {
    ensureNoTriggers(triggers, orderType)
    ensureNoTwapFields(body, orderType)
    if (!limitNotionalPrice) {
      validationError('Local Flash limitNotionalPrice is required for limit')
    }
    if (startTime) {
      validationError('Local Flash startTime is not allowed for limit')
    }
  }

  if (orderType === FLASH_TWAP_ORDER_TYPE) {
    ensureNoTriggers(triggers, orderType)
    if (expireTime) {
      validationError('Local Flash expireTime is not allowed for TWAP')
    }
    if (startTime && Date.parse(startTime) <= Date.now()) {
      validationError('Local Flash startTime must be in the future')
    }
    durationSeconds = integerField(
      body.durationSeconds,
      'durationSeconds',
      FLASH_MIN_TWAP_DURATION_SECONDS,
      FLASH_MAX_TWAP_DURATION_SECONDS
    )
    if (body.twapBucketCount !== undefined) {
      twapBucketCount = integerField(
        body.twapBucketCount,
        'twapBucketCount',
        FLASH_MIN_TWAP_BUCKET_COUNT,
        FLASH_MAX_TWAP_BUCKET_COUNT
      )
    }
  }

  if (
    orderType === FLASH_STOP_ORDER_TYPE ||
    orderType === FLASH_STOP_LOSS_ORDER_TYPE ||
    orderType === FLASH_TAKE_PROFIT_ORDER_TYPE
  ) {
    ensureNoTwapFields(body, orderType)
    if (startTime) {
      validationError(`Local Flash startTime is not allowed for ${orderType}`)
    }
    if (triggers.length !== 1) {
      validationError(`Local Flash ${orderType} requires exactly one trigger`)
    }

    let expected = { side: 'sell', triggerType: 'upper' }
    if (orderType === FLASH_STOP_ORDER_TYPE) {
      expected = { side: 'buy', triggerType: 'upper' }
    } else if (orderType === FLASH_STOP_LOSS_ORDER_TYPE) {
      expected = { side: 'sell', triggerType: 'lower' }
    }

    if (side !== expected.side || triggers[0]?.triggerType !== expected.triggerType) {
      validationError(
        `Local Flash ${orderType} requires a ${expected.side} side with an ${expected.triggerType} trigger`
      )
    }
  }

  return {
    durationSeconds,
    expireTime,
    limitNotionalPrice,
    maxPriceImpact,
    maxSlippage,
    startTime,
    triggers,
    twapBucketCount
  }
}

function formatDecimal(value: number, decimals: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }
  return value
    .toFixed(decimals)
    .replace(/\.?0+$/, '')
    .replace(/^\./, '0.')
}

const formatAmount = (value: number, asset: FlashAsset) =>
  formatDecimal(value, asset.symbol.toUpperCase() === 'USDC' ? 2 : 6)
const formatNotional = (value: number) => formatDecimal(value, 6)

function quantityHex(value: bigint) {
  return `0x${value.toString(16)}`
}

function checksumAddress(address: string, label: string) {
  if (!isAddress(address)) {
    throw new Error(`Invalid ${label} address`)
  }

  return getAddress(address)
}

function localAssetFromAddress(chain: unknown, address: unknown, label: string) {
  const chainCandidate = chain ?? LOCAL_CHAIN_SLUG
  if (typeof chainCandidate !== 'string') {
    throw new Error(`Unsupported local Flash ${label} chain`)
  }
  const chainSlug = chainCandidate.trim().toLowerCase()
  const chainId = getFlashChainIdFromSlug(chainSlug)
  if (!chainId) {
    throw new Error(`Unsupported local Flash ${label} chain`)
  }

  if (typeof address !== 'string') {
    throw new Error(`Unsupported local Flash ${label} asset`)
  }
  const normalized = address.trim().toLowerCase()
  const asset = getFlashAssetsForChain(chainId).find((candidate) => {
    return toFlashApiAssetAddress(candidate).toLowerCase() === normalized
  })

  if (!asset) {
    throw new Error(`Unsupported local Flash ${label} asset`)
  }

  return asset
}

function localSide(side: unknown): FlashTradeSide {
  if (side === 'buy' || side === 'sell') {
    return side
  }

  throw new Error('Unsupported local Flash trade side')
}

function localOrderType(orderType: unknown): FlashOrderType {
  const value = orderType ?? FLASH_MARKET_ORDER_TYPE
  const supported = [
    FLASH_MARKET_ORDER_TYPE,
    FLASH_LIMIT_ORDER_TYPE,
    FLASH_TWAP_ORDER_TYPE,
    FLASH_STOP_ORDER_TYPE,
    FLASH_STOP_LOSS_ORDER_TYPE,
    FLASH_TAKE_PROFIT_ORDER_TYPE,
    FLASH_BRACKET_ORDER_TYPE
  ]

  if (typeof value === 'string' && supported.includes(value)) {
    return value as FlashOrderType
  }

  throw new Error('Unsupported local Flash order type')
}

function settlementSpentAsset(spentAsset: FlashAsset) {
  return spentAsset.isNative
    ? (getFlashAssetsForChain(spentAsset.chainId).find((asset) => asset.symbol === FLASH_WETH_ASSET.symbol) ??
        spentAsset)
    : spentAsset
}

function settlementInputToken(spentAsset: FlashAsset) {
  const asset = settlementSpentAsset(spentAsset)

  if (!asset.address) {
    throw new Error(`Cannot settle unsupported input asset ${asset.symbol}`)
  }

  return checksumAddress(asset.address, `${asset.symbol} token`)
}

function settlementOutputToken(receiveAsset: FlashAsset) {
  if (receiveAsset.isNative) {
    return '0x0000000000000000000000000000000000000000'
  }
  if (!receiveAsset.address) {
    throw new Error(`Cannot settle unsupported output asset ${receiveAsset.symbol}`)
  }

  return checksumAddress(receiveAsset.address, `${receiveAsset.symbol} token`)
}

async function readAllowance(asset: FlashAsset, owner: string, spender: string) {
  if (!asset.address) {
    throw new Error(`Cannot check allowance for ${asset.symbol}`)
  }

  try {
    const result = await provider().call({
      to: checksumAddress(asset.address, `${asset.symbol} token`),
      data: erc20Interface.encodeFunctionData('allowance', [owner, spender])
    })
    const [allowance] = erc20Interface.decodeFunctionResult('allowance', result)

    return allowance as bigint
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Local Flash service could not read Anvil allowance at ${ANVIL_RPC_URL}: ${message}`, {
      cause: error
    })
  }
}

function buildWrapAction({
  accountAddress,
  amount,
  amountRaw
}: {
  accountAddress: string
  amount: string
  amountRaw: bigint
}): FlashQuoteAction {
  return {
    id: 'wrap',
    kind: 'wrap',
    label: `Wrap ${FLASH_NATIVE_ETH_ASSET.symbol}`,
    asset: FLASH_NATIVE_ETH_ASSET,
    amount,
    amountRaw: amountRaw.toString(),
    tx: {
      chainId: FLASH_ANVIL_CHAIN_ID,
      from: accountAddress,
      to: checksumAddress(FLASH_WETH_ASSET.address || '', 'WETH token'),
      data: wethInterface.encodeFunctionData('deposit'),
      value: quantityHex(amountRaw)
    }
  }
}

async function buildApprovalAction({
  accountAddress,
  amount,
  amountRaw,
  spentAsset
}: {
  accountAddress: string
  amount: string
  amountRaw: bigint
  spentAsset: FlashAsset
}): Promise<FlashQuoteAction | null> {
  const settlementAsset = settlementSpentAsset(spentAsset)
  if (settlementAsset.isNative || !settlementAsset.address) {
    return null
  }

  const owner = checksumAddress(accountAddress, 'funder')
  const spender = checksumAddress(LOCAL_MOCK_FLASH_SETTLEMENT_ADDRESS, 'settlement')
  const allowance = await readAllowance(settlementAsset, owner, spender)

  if (allowance >= amountRaw) {
    return null
  }

  return {
    id: 'approval',
    kind: 'approve',
    label: `Approve ${settlementAsset.symbol}`,
    asset: settlementAsset,
    amount,
    amountRaw: amountRaw.toString(),
    spender,
    tx: {
      chainId: FLASH_ANVIL_CHAIN_ID,
      from: owner,
      to: checksumAddress(settlementAsset.address, `${settlementAsset.symbol} token`),
      data: erc20Interface.encodeFunctionData('approve', [spender, MaxUint256]),
      value: '0x0'
    }
  }
}

async function readToken(token: string, data: string) {
  try {
    return await provider().call({ to: token, data })
  } catch {
    return null
  }
}

/**
 * Like Flash, a token that implements EIP-2612 is approved by a signed permit instead of a transaction.
 * Returns null for tokens without one (MockUSDC, WETH), so their quotes keep the approval transaction.
 */
async function buildPermitTypedData({
  accountAddress,
  amountRaw,
  expiresAt,
  spentAsset
}: {
  accountAddress: string
  amountRaw: bigint
  expiresAt: string
  spentAsset: FlashAsset
}) {
  const asset = settlementSpentAsset(spentAsset)
  if (asset.isNative || !asset.address) {
    return null
  }
  const token = checksumAddress(asset.address, `${asset.symbol} token`)
  const owner = checksumAddress(accountAddress, 'funder')
  const [separator, nonce, name, version] = await Promise.all([
    readToken(token, permitInterface.encodeFunctionData('DOMAIN_SEPARATOR')),
    readToken(token, permitInterface.encodeFunctionData('nonces', [owner])),
    readToken(token, permitInterface.encodeFunctionData('name')),
    readToken(token, permitInterface.encodeFunctionData('version'))
  ])
  if (!separator || BigInt(separator) === 0n || !nonce || !name) {
    return null
  }
  return JSON.stringify({
    domain: {
      name: permitInterface.decodeFunctionResult('name', name)[0] as string,
      version: version ? (permitInterface.decodeFunctionResult('version', version)[0] as string) : '1',
      chainId: FLASH_ANVIL_CHAIN_ID,
      verifyingContract: token
    },
    primaryType: 'Permit',
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' }
      ],
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
      ]
    },
    message: {
      owner,
      spender: checksumAddress(LOCAL_MOCK_FLASH_SETTLEMENT_ADDRESS, 'settlement'),
      value: amountRaw.toString(),
      nonce: (permitInterface.decodeFunctionResult('nonces', nonce)[0] as bigint).toString(),
      deadline: String(Math.floor(Date.parse(expiresAt) / 1000) + 3600)
    }
  })
}

function parseTypedDataJson(value: string) {
  const typedData = objectRecord(JSON.parse(value))
  const types = { ...objectRecord(typedData.types) } as Record<string, Array<{ name: string; type: string }>>
  delete types.EIP712Domain
  return { domain: objectRecord(typedData.domain), types, message: objectRecord(typedData.message) }
}

function buildSteps({
  approvalAction,
  orderType,
  spentAsset,
  wrapAction
}: {
  approvalAction: FlashQuoteAction | null
  orderType: FlashOrderType
  spentAsset: FlashAsset
  wrapAction: FlashQuoteAction | null
}) {
  const steps: FlashStep[] = []

  if (wrapAction) {
    steps.push({ id: 'wrap', kind: 'wrap', label: wrapAction.label, status: 'required', asset: spentAsset })
  }

  if (approvalAction) {
    steps.push({
      id: 'approve',
      kind: 'approve',
      label: approvalAction.label,
      status: 'required',
      asset: approvalAction.asset
    })
  }

  steps.push(
    {
      id: 'sign',
      kind: 'sign',
      label: 'Sign order',
      status: 'required'
    },
    {
      id: 'submit',
      kind: 'submit',
      label: orderType === FLASH_MARKET_ORDER_TYPE ? 'Submit trade' : 'Submit order',
      status: 'required'
    }
  )

  return steps
}

function orderTypedData({
  accountAddress,
  recipientAddress,
  chainId,
  isCrossChain,
  orderType,
  quoteId,
  side,
  spentAsset,
  qty
}: {
  accountAddress: string
  recipientAddress: string
  chainId: number
  isCrossChain: boolean
  orderType: FlashOrderType
  quoteId: string
  side: FlashTradeSide
  spentAsset: FlashAsset
  qty: string
}) {
  return {
    domain: {
      name: 'Definitive Flash Local',
      version: '1',
      chainId
    },
    primaryType: 'Order',
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' }
      ],
      Order: [
        { name: 'quoteId', type: 'string' },
        { name: 'funder', type: 'address' },
        // Like Flash, a cross-network order signs no recipient; the service holds it.
        ...(isCrossChain ? [] : [{ name: 'recipient', type: 'address' }]),
        { name: 'side', type: 'string' },
        { name: 'orderType', type: 'string' },
        { name: 'qty', type: 'string' },
        { name: 'settlementAsset', type: 'string' }
      ]
    },
    message: {
      quoteId,
      funder: accountAddress,
      ...(isCrossChain ? {} : { recipient: recipientAddress }),
      side,
      orderType,
      qty,
      settlementAsset: isCrossChain
        ? LOCAL_MOCK_FLASH_SETTLEMENT_ADDRESS
        : settlementSpentAsset(spentAsset).symbol
    }
  }
}

function localBridgeQuoteId({
  body,
  contraAsset,
  targetAsset
}: {
  body: Record<string, unknown>
  contraAsset: FlashAsset
  targetAsset: FlashAsset
}) {
  const validatedFields: Record<string, unknown> = {
    targetChain: body.targetChain,
    contraChain: body.contraChain,
    targetAsset: toFlashApiAssetAddress(targetAsset),
    contraAsset: toFlashApiAssetAddress(contraAsset),
    side: body.side,
    qty: body.qty,
    orderType: body.orderType,
    funderAddress: body.funderAddress,
    recipientAddress: body.recipientAddress,
    quickTrade: body.quickTrade,
    maxSlippage: body.maxSlippage,
    maxPriceImpact: body.maxPriceImpact,
    limitNotionalPrice: body.limitNotionalPrice,
    startTime: body.startTime,
    twapBucketCount: body.twapBucketCount,
    triggers: body.triggers
  }
  const serialized = JSON.stringify(
    Object.entries(validatedFields).map(([field, value]) => [
      field,
      value === undefined ? { defined: false } : { defined: true, value }
    ])
  )

  return `local-bridge-${createHash('sha256').update(serialized).digest('hex')}`
}

function localRecipientAddress(body: Record<string, unknown>, accountAddress: string) {
  const recipient = stringValue(body.recipientAddress)
  return recipient ? checksumAddress(recipient, 'recipient') : accountAddress
}

async function buildQuote(body: Record<string, unknown>) {
  const accountAddress = checksumAddress(stringValue(body.funderAddress), 'funder')
  const recipientAddress = localRecipientAddress(body, accountAddress)
  const targetAsset = localAssetFromAddress(body.targetChain, body.targetAsset, 'target')
  const contraAsset = localAssetFromAddress(body.contraChain, body.contraAsset, 'contra')
  const side = localSide(body.side)
  const orderType = localOrderType(body.orderType)
  const chains = getFlashAssetPairChains({ side, targetAsset, contraAsset })
  if (chains.isCrossChain && orderType !== FLASH_MARKET_ORDER_TYPE) {
    validationError('Local Flash cross-chain trades support market orders only')
  }
  const orderParameters = validateOrderParameters(body, orderType, side)
  const qty = cleanFlashDecimal(body.qty ?? body.inputAmount)
  const amount = positiveFlashNumber(qty)

  if (!amount) {
    validationError('Local Flash quote requires a positive qty')
  }

  const spentAsset = getSpentAsset({ side, targetAsset, contraAsset })
  const receiveAsset = getReceiveAsset({ side, targetAsset, contraAsset })
  const settlementAsset = settlementSpentAsset(spentAsset)
  const inputAmountRaw = parseUnits(qty, settlementAsset.decimals)
  const wrapAction =
    !chains.isCrossChain && spentAsset.isNative
      ? buildWrapAction({ accountAddress, amount: qty, amountRaw: inputAmountRaw })
      : null
  const approvalNeeded = chains.isCrossChain
    ? null
    : await buildApprovalAction({
        accountAddress,
        amount: qty,
        amountRaw: inputAmountRaw,
        spentAsset
      })
  const permitTypedData = approvalNeeded
    ? await buildPermitTypedData({
        accountAddress,
        amountRaw: inputAmountRaw,
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        spentAsset
      })
    : null
  const approvalAction = permitTypedData ? null : approvalNeeded
  const spentUsdRate = mockUsdRates[spentAsset.symbol] || 1
  const receiveUsdRate = mockUsdRates[receiveAsset.symbol] || 1
  const outputAmount = formatAmount((amount * spentUsdRate * 0.9992) / receiveUsdRate, receiveAsset)
  const inputNotional = formatNotional(amount * spentUsdRate)
  const outputNotional = formatNotional(Number(outputAmount) * receiveUsdRate)
  const estimatedFeeNotional = formatNotional(amount * spentUsdRate * 0.0008)
  const rateAmount = formatAmount(spentUsdRate / receiveUsdRate, receiveAsset)
  const bridgeQuoteId = chains.isCrossChain ? localBridgeQuoteId({ body, contraAsset, targetAsset }) : ''
  const quoteId = chains.isCrossChain ? '' : `local-quote-${crypto.randomUUID()}`
  const typedData = orderTypedData({
    accountAddress,
    recipientAddress,
    chainId: chains.spentChainId,
    isCrossChain: chains.isCrossChain,
    orderType,
    quoteId: quoteId || bridgeQuoteId,
    qty,
    side,
    spentAsset
  })
  const expiresAt =
    orderParameters.expireTime ??
    new Date(
      (orderType === FLASH_TWAP_ORDER_TYPE && orderParameters.startTime
        ? Date.parse(orderParameters.startTime)
        : Date.now()) +
        (orderType === FLASH_TWAP_ORDER_TYPE ? Number(orderParameters.durationSeconds) * 1_000 : 30_000)
    ).toISOString()
  const quote: FlashQuote = {
    id: quoteId,
    side,
    orderType,
    targetAsset,
    contraAsset,
    spentAsset,
    receiveAsset,
    inputAmount: qty,
    outputAmount,
    rate: `1 ${spentAsset.symbol} = ${rateAmount || '0'} ${receiveAsset.symbol}`,
    steps: buildSteps({ approvalAction, orderType, spentAsset, wrapAction }),
    actions: {
      wrap: wrapAction,
      approval: approvalAction
    },
    expiresAt
  }
  const wrap = wrapAction
    ? {
        nativeAsset: toFlashApiAssetAddress(spentAsset),
        wrappedAsset: toFlashApiAssetAddress(settlementSpentAsset(spentAsset)),
        evmTx: wrapAction.tx,
        svmInstructions: null,
        amount: wrapAction.amount,
        amountRaw: wrapAction.amountRaw
      }
    : null
  const approval = approvalAction
    ? {
        amount: approvalAction.amount,
        amountRaw: approvalAction.amountRaw,
        spender: approvalAction.spender,
        evmTx: approvalAction.tx
      }
    : null
  const response = {
    quoteId,
    id: quoteId,
    ...(bridgeQuoteId ? { bridgeQuoteId } : {}),
    orderType,
    side,
    targetChain: getFlashChainSlug(targetAsset.chainId),
    contraChain: getFlashChainSlug(contraAsset.chainId),
    targetAsset: toFlashApiAssetAddress(targetAsset),
    contraAsset: toFlashApiAssetAddress(contraAsset),
    from: {
      asset: side === 'buy' ? 'contra' : 'target',
      amount: qty,
      notional: inputNotional
    },
    to: {
      asset: side === 'buy' ? 'target' : 'contra',
      amount: outputAmount,
      notional: outputNotional
    },
    fees: { estimatedFeeNotional },
    wrap,
    evm: {
      approveTx: approvalAction?.tx ?? null,
      permitTypedData,
      orderTypedData: JSON.stringify(typedData)
    },
    svm: null,
    // Local-only compatibility fields used by the visual harness and order store.
    inputAmount: qty,
    outputAmount,
    estimatedOutputAmount: outputAmount,
    rate: quote.rate,
    spentAsset,
    receiveAsset,
    approval,
    actions: { approval: approvalAction, wrap: wrapAction },
    steps: quote.steps,
    expiresAt: quote.expiresAt,
    local: {
      ...orderParameters,
      chain: getFlashChainSlug(chains.spentChainId)
    }
  }

  quote.raw = response
  quotes.set(quoteId || bridgeQuoteId, { body, quote, response })

  return response
}

function orderResponse(order: LocalOrderRecord) {
  const localParameters = objectRecord(objectRecord(order.quote.raw).local)
  const triggers: unknown[] = Array.isArray(localParameters.triggers) ? localParameters.triggers : []
  const targetAmount = order.side === 'sell' ? order.quote.inputAmount : order.quote.outputAmount
  const contraAmount = order.side === 'buy' ? order.quote.inputAmount : order.quote.outputAmount
  let closeReason: string | null = 'REASON_FULLY_FILLED'
  if (order.open) {
    closeReason = null
  } else if (order.status === 'cancelled') {
    closeReason = 'REASON_USER_REQUESTED'
  }
  const assetRef = (asset: FlashAsset) => ({
    id: asset.id,
    name: asset.name,
    address: toFlashApiAssetAddress(asset),
    ticker: asset.symbol,
    chain: {
      id: getFlashChainSlug(asset.chainId),
      name:
        getFlashChainSlug(asset.chainId) === LOCAL_CHAIN_SLUG ? 'Anvil' : getFlashChainSlug(asset.chainId),
      namespace: 'eip155'
    }
  })

  return {
    ...order,
    normalizedStatus: order.status,
    status: `ORDER_STATUS_${order.status.toUpperCase()}`,
    closeReason,
    funderAddress: order.accountAddress,
    targetAsset: assetRef(order.quote.targetAsset),
    contraAsset: assetRef(order.quote.contraAsset),
    qty: order.quote.inputAmount,
    filled:
      order.status === 'filled'
        ? {
            targetAmount,
            contraAmount,
            averagePrice: order.quote.rate ?? null,
            averageNotionalPrice: null
          }
        : null,
    limitNotionalPrice: localParameters.limitNotionalPrice ?? null,
    trigger: triggers[0] ?? null,
    brackets: null,
    maxPriceImpact: localParameters.maxPriceImpact ?? null,
    twapBucketCount: localParameters.twapBucketCount ?? null,
    placedAt: order.createdAt,
    acceptedAt: order.createdAt,
    closedAt: order.open ? null : order.updatedAt,
    spentAsset: order.quote.spentAsset,
    receiveAsset: order.quote.receiveAsset,
    inputAmount: order.quote.inputAmount,
    outputAmount: order.quote.outputAmount,
    estimatedOutputAmount: order.quote.outputAmount,
    filledOutputAmount: order.filledOutputAmount ?? null,
    fillTransactionHash: order.fillTransactionHash ?? null
  }
}

function validateSubmitBody(quoteRecord: LocalQuoteRecord, body: Record<string, unknown>) {
  const quoteBody = quoteRecord.body
  const quoteResponse = quoteRecord.response
  const wrappedAssetValue = objectRecord(quoteResponse.wrap).wrappedAsset
  const wrappedAsset = typeof wrappedAssetValue === 'string' ? wrappedAssetValue : ''
  const expectedTargetAsset =
    wrappedAsset && quoteBody.side === 'sell' ? wrappedAsset : stringValue(quoteResponse.targetAsset)
  const expectedContraAsset =
    wrappedAsset && quoteBody.side === 'buy' ? wrappedAsset : stringValue(quoteResponse.contraAsset)
  const expectedFields: Record<string, unknown> = {
    targetChain: quoteBody.targetChain,
    contraChain: quoteBody.contraChain,
    targetAsset: expectedTargetAsset,
    contraAsset: expectedContraAsset,
    side: quoteBody.side,
    qty: quoteBody.qty,
    orderType: quoteBody.orderType,
    funderAddress: quoteBody.funderAddress,
    recipientAddress: quoteBody.recipientAddress,
    quickTrade: quoteBody.quickTrade,
    maxSlippage: quoteBody.maxSlippage,
    maxPriceImpact: quoteBody.maxPriceImpact,
    limitNotionalPrice: quoteBody.limitNotionalPrice,
    startTime: quoteBody.startTime,
    twapBucketCount: quoteBody.twapBucketCount,
    triggers: quoteBody.triggers
  }

  const expectedQuoteId = stringValue(quoteResponse.quoteId)
  const expectedBridgeQuoteId = stringValue(quoteResponse.bridgeQuoteId)
  if (stringValue(body.quoteId) !== expectedQuoteId) {
    validationError('Local Flash submit quoteId must match the quote response')
  }
  if (stringValue(body.bridgeQuoteId) !== expectedBridgeQuoteId) {
    validationError('Local Flash submit bridgeQuoteId must match the quote response')
  }

  for (const [field, expected] of Object.entries(expectedFields)) {
    if (expected === undefined && body[field] === undefined) {
      continue
    }
    if (JSON.stringify(body[field]) !== JSON.stringify(expected)) {
      validationError(`Local Flash submit ${field} must match the quote request`)
    }
  }

  if (body.durationSeconds !== undefined || body.expireTime !== undefined) {
    validationError('Local Flash submit must not include quote-only duration or expiry fields')
  }

  const expectedOrderTypedData = objectRecord(quoteResponse.evm).orderTypedData
  if (body.evmOrderTypedData !== expectedOrderTypedData) {
    validationError('Local Flash submit evmOrderTypedData must exactly echo the quote')
  }
  if (Date.parse(quoteRecord.quote.expiresAt ?? '') <= Date.now()) {
    validationError('Local Flash quote has expired')
  }
  try {
    const typedData = objectRecord(JSON.parse(String(expectedOrderTypedData)))
    const types = { ...objectRecord(typedData.types) } as Record<
      string,
      Array<{ name: string; type: string }>
    >
    delete types.EIP712Domain
    const recovered = verifyTypedData(
      objectRecord(typedData.domain),
      types,
      objectRecord(typedData.message),
      stringValue(body.userSignature)
    )
    if (recovered.toLowerCase() !== stringValue(quoteBody.funderAddress).toLowerCase()) {
      validationError('Local Flash order signature does not match funderAddress')
    }
  } catch (error) {
    if (error instanceof LocalTradeValidationError) {
      throw error
    }
    validationError('Local Flash order signature is invalid')
  }

  const expectedPermitTypedData = objectRecord(quoteResponse.evm).permitTypedData
  if (expectedPermitTypedData) {
    if (body.evmPermitTypedData !== expectedPermitTypedData || !body.evmPermitSignature) {
      validationError('Local Flash submit requires the quoted permit typed data and signature')
    }
    const permit = parseTypedDataJson(stringValue(expectedPermitTypedData))
    let signer = ''
    try {
      signer = verifyTypedData(
        permit.domain,
        permit.types,
        permit.message,
        stringValue(body.evmPermitSignature)
      )
    } catch {
      validationError('Local Flash permit signature is invalid')
    }
    if (signer.toLowerCase() !== stringValue(quoteBody.funderAddress).toLowerCase()) {
      validationError('Local Flash permit signature does not match funderAddress')
    }
  } else if (body.evmPermitTypedData !== undefined || body.evmPermitSignature !== undefined) {
    validationError('Local Flash submit must not include permit fields when the quote has no permit')
  }
}

function storeOrder(quoteRecord: LocalQuoteRecord, body: Record<string, unknown>) {
  const now = nowIso()
  const orderId = `local-order-${crypto.randomUUID()}`
  const orderType = quoteRecord.quote.orderType
  const chains = getFlashAssetPairChains(quoteRecord.quote)
  const accountAddress = checksumAddress(
    stringValue(quoteRecord.body.funderAddress) || stringValue(body.funderAddress),
    'funder'
  )
  const order: LocalOrderRecord = {
    accountAddress,
    recipientAddress: localRecipientAddress(quoteRecord.body, accountAddress),
    ...(typeof body.evmPermitTypedData === 'string' && typeof body.evmPermitSignature === 'string'
      ? { permit: { typedData: body.evmPermitTypedData, signature: body.evmPermitSignature } }
      : {}),
    bridgeQuoteId: stringValue(quoteRecord.response.bridgeQuoteId) || undefined,
    cancellable: orderType !== FLASH_MARKET_ORDER_TYPE || chains.isCrossChain,
    chain: getFlashChainSlug(chains.spentChainId),
    createdAt: now,
    fillTransactionHash: null,
    filledOutputAmount: null,
    open: true,
    orderId,
    orderType,
    quote: quoteRecord.quote,
    quoteId: quoteRecord.quote.id ?? '',
    rawError: null,
    side: quoteRecord.quote.side,
    status: 'accepted',
    updatedAt: now
  }

  persistOrder(order)

  if (orderType === FLASH_MARKET_ORDER_TYPE && !chains.isCrossChain) {
    setTimeout(() => {
      void fillMarketOrder(orderId)
    }, LOCAL_MARKET_FILL_DELAY_MS)
  }

  return order
}

async function fillMarketOrder(orderId: string) {
  const order = orders.get(orderId)
  if (order?.status !== 'accepted' || order.orderType !== FLASH_MARKET_ORDER_TYPE) {
    return
  }

  try {
    const quote = order.quote
    const payer = checksumAddress(order.accountAddress, 'order account')
    const recipient = checksumAddress(order.recipientAddress, 'order recipient')
    const inputAsset = settlementSpentAsset(quote.spentAsset)
    const inputToken = settlementInputToken(inputAsset)
    const outputToken = settlementOutputToken(quote.receiveAsset)
    const inputAmountRaw = parseUnits(quote.inputAmount, inputAsset.decimals)
    const outputAmountRaw = parseUnits(quote.outputAmount, quote.receiveAsset.decimals)
    const data = settlementInterface.encodeFunctionData('swapExactInput', [
      payer,
      recipient,
      inputToken,
      outputToken,
      inputAmountRaw,
      outputAmountRaw
    ])
    const solver = wallet()
    if (order.permit) {
      const { message } = parseTypedDataJson(order.permit.typedData)
      const { v, r, s: signatureS } = Signature.from(order.permit.signature)
      const permitTx = await solver.sendTransaction({
        to: inputToken,
        data: permitInterface.encodeFunctionData('permit', [
          message.owner,
          message.spender,
          message.value,
          message.deadline,
          v,
          r,
          signatureS
        ])
      })
      if ((await permitTx.wait(1))?.status !== 1) {
        throw new Error(`Local Flash permit failed: ${permitTx.hash}`)
      }
    }
    const tx = await solver.sendTransaction({
      to: checksumAddress(LOCAL_MOCK_FLASH_SETTLEMENT_ADDRESS, 'settlement'),
      data
    })
    const receipt = await tx.wait(1)

    if (receipt?.status !== 1) {
      throw new Error(`Local Flash settlement failed: ${tx.hash}`)
    }

    persistOrder({
      ...order,
      cancellable: false,
      fillTransactionHash: tx.hash,
      filledOutputAmount: quote.outputAmount,
      open: false,
      status: 'filled',
      updatedAt: nowIso()
    })
  } catch (error) {
    persistOrder({
      ...order,
      cancellable: false,
      open: false,
      rawError: error instanceof Error ? error.message : String(error),
      status: 'rejected',
      updatedAt: nowIso()
    })
  }
}

/** Flash's balances call: every holding on the local network with its dollar value, the phone's only price source. */
async function localBalances(address: string) {
  const owner = checksumAddress(address, 'balance owner')
  const rows = await Promise.all(
    getFlashAssetsForChain(FLASH_ANVIL_CHAIN_ID).map(async (asset) => {
      const raw = asset.isNative
        ? await provider().getBalance(owner)
        : (erc20Interface.decodeFunctionResult(
            'balanceOf',
            await provider().call({
              to: checksumAddress(asset.address || '', `${asset.symbol} token`),
              data: erc20Interface.encodeFunctionData('balanceOf', [owner])
            })
          )[0] as bigint)
      const balance = formatUnits(raw, asset.decimals)
      return {
        chain: LOCAL_CHAIN_SLUG,
        address: toFlashApiAssetAddress(asset),
        symbol: asset.symbol,
        tokenDecimals: asset.decimals,
        balance,
        notional: formatNotional(Number(balance) * (mockUsdRates[asset.symbol] ?? 1)),
        priceChange24h: null,
        imageUrl: '',
        isNative: asset.isNative,
        raw
      }
    })
  )
  return { balances: rows.filter((row) => row.raw > 0n).map(({ raw: _raw, ...row }) => row) }
}

function parseOrderRoute(pathname: string) {
  const match = pathname.match(/^\/v1\/orders\/([^/]+)(?:\/(cancel))?$/)

  if (!match) {
    return null
  }

  return {
    orderId: decodeURIComponent(match[1]),
    action: match[2] || ''
  }
}

function filterOrders(url: URL) {
  const funder = String(url.searchParams.get('funderAddress') ?? '')
    .trim()
    .toLowerCase()
  if (!funder) {
    validationError('Local Flash order list requires funderAddress')
  }

  const statuses = new Set(
    String(url.searchParams.get('statuses') ?? '')
      .split(',')
      .map((status) =>
        status
          .trim()
          .toLowerCase()
          .replace(/^order_status_/, '')
          .replace(/_/g, '-')
      )
      .filter(Boolean)
  )
  const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get('pageSize') ?? 50)))

  return Array.from(orders.values())
    .filter((order) => {
      if (funder && order.accountAddress.toLowerCase() !== funder) {
        return false
      }
      if (statuses.size && !statuses.has(order.status)) {
        return false
      }
      return true
    })
    .slice(0, pageSize)
}

export function resetLocalTradeState() {
  quotes.clear()
  orders.clear()
  idempotentOrders.clear()
}

export async function handleLocalTradeRequest(req: Request) {
  try {
    const url = new URL(req.url)

    if (req.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'local-trade',
        chainId: FLASH_ANVIL_CHAIN_ID,
        anvilRpcUrl: ANVIL_RPC_URL
      })
    }

    if (req.method === 'POST' && url.pathname === '/v1/quote') {
      const body = await readJson(req)
      const quote = await buildQuote(body)

      return jsonResponse(quote)
    }

    if (req.method === 'POST' && url.pathname === '/v1/order') {
      const body = await readJson(req)
      const quoteReferenceValue = body.quoteId ?? body.bridgeQuoteId
      const quoteReference = typeof quoteReferenceValue === 'string' ? quoteReferenceValue : ''
      const quoteRecord = quotes.get(quoteReference)

      if (!quoteRecord) {
        return errorResponse(`Unknown local Flash quote: ${quoteReference}`, 404)
      }
      const idempotencyKey = req.headers.get('idempotency-key')?.trim()
      const bodyFingerprint = createHash('sha256').update(JSON.stringify(body)).digest('hex')
      if (idempotencyKey) {
        const previous = idempotentOrders.get(idempotencyKey)
        if (previous) {
          if (previous.quoteReference !== quoteReference) {
            return errorResponse('Local Flash idempotency key already belongs to another quote', 409)
          }
          if (previous.bodyFingerprint !== bodyFingerprint) {
            return errorResponse('Local Flash idempotency key already belongs to another submission', 409)
          }
          const order = orders.get(previous.orderId)
          if (order) {
            return jsonResponse({ orderId: order.orderId, order: orderResponse(order) })
          }
        }
      }

      if (!body.userSignature) {
        return errorResponse('Local Flash submit requires userSignature', 400)
      }
      validateSubmitBody(quoteRecord, body)

      const order = storeOrder(quoteRecord, body)
      if (idempotencyKey) {
        idempotentOrders.set(idempotencyKey, { quoteReference, bodyFingerprint, orderId: order.orderId })
      }

      return jsonResponse({ orderId: order.orderId, order: orderResponse(order) })
    }

    const balancesRoute = url.pathname.match(/^\/v1\/balances\/([^/]+)$/)
    if (req.method === 'GET' && balancesRoute) {
      return jsonResponse(await localBalances(decodeURIComponent(balancesRoute[1])))
    }

    if (req.method === 'GET' && url.pathname === '/v1/orders') {
      const list = filterOrders(url).map(orderResponse)

      return jsonResponse({ orders: list, count: list.length })
    }

    const orderRoute = parseOrderRoute(url.pathname)

    if (orderRoute && req.method === 'GET' && !orderRoute.action) {
      const order = orders.get(orderRoute.orderId)
      const funderAddress = String(url.searchParams.get('funderAddress') ?? '')
        .trim()
        .toLowerCase()

      if (!order) {
        return errorResponse(`Unknown local Flash order: ${orderRoute.orderId}`, 404)
      }
      if (!funderAddress) {
        return errorResponse('Local Flash order lookup requires funderAddress', 400)
      }
      if (order.accountAddress.toLowerCase() !== funderAddress) {
        return errorResponse(`Unknown local Flash order: ${orderRoute.orderId}`, 404)
      }

      return jsonResponse(orderResponse(order))
    }

    if (orderRoute && req.method === 'POST' && orderRoute.action === 'cancel') {
      const order = orders.get(orderRoute.orderId)
      const body = await readJson(req)
      const cancelMessage = `Definitive Flash v1 — Cancel Order\nOrder: ${orderRoute.orderId}`

      if (!order) {
        return errorResponse(`Unknown local Flash order: ${orderRoute.orderId}`, 404)
      }
      if (body.cancelMessage !== cancelMessage) {
        return errorResponse('Local Flash cancelMessage does not match the canonical order message', 400)
      }
      if (!body.userSignature) {
        return errorResponse('Local Flash cancel requires userSignature', 400)
      }
      try {
        if (
          verifyMessage(cancelMessage, stringValue(body.userSignature)).toLowerCase() !==
          order.accountAddress.toLowerCase()
        ) {
          return errorResponse('Local Flash cancel signature does not match order funder', 400)
        }
      } catch {
        return errorResponse('Local Flash cancel signature is invalid', 400)
      }
      if (order.status === 'cancelled') {
        return jsonResponse({ orderId: order.orderId, order: orderResponse(order) })
      }
      if (!order.open || !order.cancellable) {
        return errorResponse('Local Flash order is not cancellable', 409)
      }

      const nextOrder: LocalOrderRecord = {
        ...order,
        cancellable: false,
        open: false,
        status: 'cancelled',
        updatedAt: nowIso()
      }

      persistOrder(nextOrder)

      return jsonResponse({ orderId: nextOrder.orderId, order: orderResponse(nextOrder) })
    }

    return errorResponse('Not found', 404)
  } catch (error) {
    return errorResponse(error, error instanceof LocalTradeValidationError ? 400 : 500)
  }
}
