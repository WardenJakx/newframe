import { FLASH_NATIVE_ETH_TOKEN_ADDRESS } from '@newframe/flash/constants'
import { findFlashTypedData, flashObject } from '@newframe/flash/execution'
import { Interface, getAddress, isAddress, parseUnits } from 'ethers'

import { networkOf } from '../networks.ts'
import { afterMargin, marginParts } from './margins.ts'
import type { Review } from './review.ts'

/** Thrown before Face ID when anything that would be signed or sent differs from what the person saw. */
export class PayloadMismatch extends Error {}

const erc20 = new Interface([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)'
])
const weth = new Interface(['function deposit() payable'])
const same = (a: unknown, b: string | undefined) =>
  typeof a === 'string' && b !== undefined && isAddress(a) && a.toLowerCase() === b.toLowerCase()
const NATIVE_OUT = [FLASH_NATIVE_ETH_TOKEN_ADDRESS, '0x0000000000000000000000000000000000000000']
/** An order may be valid for at most this long; Flash's own run about five minutes. */
export const MAX_ORDER_LIFETIME_SECONDS = 15 * 60

/** Real Flash's order, field for field: anything else is not signed. */
const FLASH_ORDER = [
  ['swapper', 'address'],
  ['vault', 'address'],
  ['recipient', 'address'],
  ['fromToken', 'address'],
  ['toToken', 'address'],
  ['fromAmount', 'uint256'],
  ['salt', 'uint256'],
  ['deadline', 'uint256']
] as const
const FLASH_DOMAIN = [
  ['name', 'string'],
  ['version', 'string'],
  ['chainId', 'uint256'],
  ['verifyingContract', 'address']
] as const

function ensure(condition: boolean, field: string): asserts condition {
  if (!condition) {
    throw new PayloadMismatch(`The ${field} to be signed differs from the review. Nothing was sent.`)
  }
}

function sameFields(actual: unknown, expected: readonly (readonly [string, string])[]) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every(([name, type], index) => {
      const field = flashObject(actual[index])
      return field.name === name && field.type === type && Object.keys(field).length === 2
    })
  )
}

const raw = (amount: string, decimals: number) => parseUnits(amount, decimals)
/** A stated amount, cut (never rounded up) to the token's decimals. */
const rawDown = (amount: string, decimals: number) => {
  const [whole = '0', fraction = ''] = amount.trim().split('.')
  return parseUnits(`${whole}.${fraction.slice(0, decimals) || '0'}`, decimals)
}

/** The plain transfer for a review: the token's `transfer`, or ether straight to the recipient. */
export function transferTransaction(review: Review) {
  const amount = raw(review.amount, review.receive.decimals)
  return review.receive.isNative
    ? { to: getAddress(review.recipient.address), data: '0x', value: amount }
    : {
        to: getAddress(review.receive.address),
        data: erc20.encodeFunctionData('transfer', [getAddress(review.recipient.address), amount]),
        value: 0n
      }
}

/** Every field of a transfer that will be signed, read back from its bytes. */
export function checkTransfer(review: Review, transaction: { to: string; data: string; value: bigint }) {
  const amount = raw(review.amount, review.receive.decimals)
  ensure(review.spend.address === review.receive.address && review.spendAmount === review.amount, 'amount')
  if (review.receive.isNative) {
    ensure(same(transaction.to, review.recipient.address), 'recipient')
    ensure(transaction.value === amount && transaction.data === '0x', 'amount')
    return
  }
  ensure(same(transaction.to, review.receive.address), 'currency')
  const decoded = erc20.decodeFunctionData('transfer', transaction.data)
  ensure(same(decoded[0], review.recipient.address), 'recipient')
  ensure(decoded[1] === amount && transaction.value === 0n, 'amount')
}

/** The token Flash takes: the spend token, or wrapped ether when paying with ether. */
const spentToken = (review: Review) =>
  review.spend.isNative ? networkOf(review.spend.chainId).wrappedEther : review.spend.address

/** Wrap and approval as the only actions, each exactly what this payment needs; a permit is never signed. */
function checkActions(review: Review) {
  const conversion = review.conversion
  ensure(conversion !== undefined, 'order')
  const { quote, flash } = conversion
  const network = networkOf(review.spend.chainId)
  const spend = raw(review.spendAmount, review.spend.decimals)
  ensure(!findFlashTypedData(quote, flash, 'permitTypedData'), 'permit')
  const actions = flashObject(quote.actions)
  ensure(
    Object.entries(actions).every(
      ([kind, action]) => action == null || kind === 'wrap' || kind === 'approval'
    ),
    'action'
  )
  ensure(
    quote.steps.every((step) => ['wrap', 'approve', 'sign', 'submit'].includes(step.kind)),
    'action'
  )
  for (const action of [quote.actions?.wrap, quote.actions?.approval]) {
    if (action) {
      ensure(action.tx.from === undefined || same(action.tx.from, review.payer.address), 'payer')
      ensure(Number(action.tx.chainId) === review.spend.chainId, 'network')
    }
  }
  const wrap = quote.actions?.wrap
  if (wrap) {
    ensure(review.spend.isNative, 'wrap')
    ensure(same(wrap.tx.to, network.wrappedEther), 'wrap')
    ensure(wrap.tx.data.toLowerCase() === weth.encodeFunctionData('deposit').toLowerCase(), 'wrap')
    ensure(BigInt(wrap.tx.value ?? '0') === spend, 'wrap')
  }
  const approval = quote.actions?.approval
  if (approval) {
    ensure(network.flashContract !== undefined, 'approval')
    ensure(same(approval.tx.to, spentToken(review)), 'approval')
    ensure(BigInt(approval.tx.value ?? '0') === 0n, 'approval')
    let decoded
    try {
      decoded = erc20.decodeFunctionData('approve', approval.tx.data)
    } catch {
      ensure(false, 'approval')
    }
    ensure(same(decoded[0], network.flashContract) && (decoded[1] as bigint) >= spend, 'approval')
  }
}

/**
 * What Flash's answer says about the price tolerance it will apply. Flash documents none on the quote: `maxSlippage`
 * is sent on the quote and the order, and `recommendedSlippage` is applied only when no tolerance is sent. An older
 * schema had `minToAmount`. Any of these, where a quote or order states them, is read here.
 */
export function statedTolerance(...payloads: unknown[]) {
  // `unread`: the answer nests deeper than this search goes, so what it states there is not known.
  const found: Array<{ field: 'maxSlippage' | 'minToAmount' | 'unread'; value: unknown }> = []
  const seen = new Set<unknown>()
  const walk = (value: unknown, depth: number) => {
    if (!value || typeof value !== 'object' || seen.has(value)) {
      return
    }
    if (depth > 8) {
      found.push({ field: 'unread', value })
      return
    }
    seen.add(value)
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'maxSlippage' || key === 'minToAmount') {
        found.push({ field: key, value: inner })
      } else {
        walk(inner, depth + 1)
      }
    }
  }
  for (const payload of payloads) {
    walk(payload, 0)
  }
  return found
}

/** Two margins written differently but equal (`0.0001`, `0.00010`); one too precise to read is not equal. */
function sameMargin(stated: string, sent: string) {
  try {
    return marginParts(stated) === marginParts(sent)
  } catch {
    return false
  }
}

const DECIMAL = /^\d+(\.\d+)?$/
/** A stated value is only ever a decimal string or a finite number; anything else is not a statement Flash makes. */
const decimalOf = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return String(value)
  }
  return typeof value === 'string' && DECIMAL.test(value.trim()) ? value.trim() : undefined
}

/**
 * The Flash order is real Flash's order, bound to this payment: its type, domain and contract, payer, both tokens,
 * the amount spent, the recipient on the same network, and a near deadline. Across networks Flash names its own
 * intermediate recipient and a placeholder output, so those two stay unchecked there. The quote must also deliver
 * the typed amount after the margin. Then the wrap and approval, and no permit.
 */
export function checkConversion(review: Review, now = Date.now()) {
  const conversion = review.conversion
  ensure(conversion !== undefined, 'order')
  const { quote, orderTypedData } = conversion
  const network = networkOf(review.spend.chainId)
  ensure(network.flashContract !== undefined, 'network')
  const typed = flashObject(orderTypedData)
  const domain = flashObject(typed.domain)
  const types = flashObject(typed.types)
  const message = flashObject(typed.message)

  ensure(typed.primaryType === 'FlashOrder', 'order type')
  ensure(
    Object.keys(types).every((name) => name === 'FlashOrder' || name === 'EIP712Domain'),
    'order type'
  )
  ensure(sameFields(types.FlashOrder, FLASH_ORDER), 'order type')
  ensure(types.EIP712Domain === undefined || sameFields(types.EIP712Domain, FLASH_DOMAIN), 'order domain')
  ensure(
    Object.keys(domain).sort().join() === 'chainId,name,verifyingContract,version' &&
      domain.name === 'DefinitiveFlashAllowance' &&
      domain.version === '1' &&
      Number(domain.chainId) === review.spend.chainId &&
      same(domain.verifyingContract, network.flashContract),
    'order domain'
  )
  ensure(
    Object.keys(message).sort().join() ===
      FLASH_ORDER.map(([name]) => name)
        .sort()
        .join(),
    'order'
  )

  ensure(same(message.swapper, review.payer.address), 'payer')
  ensure(same(message.fromToken, spentToken(review)), 'currency paid with')
  ensure(String(message.fromAmount) === raw(review.spendAmount, review.spend.decimals).toString(), 'amount')
  ensure(
    raw(quote.inputAmount, review.spend.decimals) === raw(review.spendAmount, review.spend.decimals),
    'amount'
  )
  const deadline = Number(message.deadline)
  ensure(deadline * 1000 > now && deadline * 1000 <= now + MAX_ORDER_LIFETIME_SECONDS * 1000, 'deadline')
  if (!review.crossNetwork) {
    ensure(same(message.recipient, review.recipient.address), 'recipient')
    ensure(
      review.receive.isNative
        ? NATIVE_OUT.some((native) => same(message.toToken, native))
        : same(message.toToken, review.receive.address),
      'currency'
    )
  }
  const delivered = raw(quote.outputAmount, review.receive.decimals)
  const floor = raw(review.amount, review.receive.decimals)

  ensure(afterMargin(delivered, review.floorMargin) >= floor, 'amount delivered')
  // Only an absent field means Flash states nothing. Wherever its answer carries one, a tolerance must be exactly the
  // one sent and a bound must meet the floor; any other value, of any type, refuses.
  for (const { field, value } of statedTolerance(conversion.flash, conversion.quote)) {
    const decimal = field === 'unread' ? undefined : decimalOf(value)
    ensure(decimal !== undefined, 'price tolerance')
    ensure(
      field === 'maxSlippage'
        ? sameMargin(decimal, review.floorMargin)
        : rawDown(decimal, review.receive.decimals) >= floor,
      'price tolerance'
    )
  }
  checkActions(review)
}
