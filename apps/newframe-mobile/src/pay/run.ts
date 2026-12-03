import type { FlashSubmitOrderRequest } from '@newframe/flash/contracts'
import { buildFlashActionTransaction, buildFlashSubmitRequest, flashObject } from '@newframe/flash/execution'

import { ADDRESS_REFUSED, AMOUNT_REFUSED, payableAddress, payableAmount } from '../address.ts'
import type { ActivityRow } from '../db.ts'
import {
  MAX_ORDER_LIFETIME_SECONDS,
  PayloadMismatch,
  checkConversion,
  checkTransfer,
  transferTransaction
} from './check.ts'
import { STALE_MS } from './renew.ts'
import type { Review } from './review.ts'
import { signableTypedData } from './typedData.ts'

/** A transaction signed on the phone: everything needed to follow it, or broadcast it again. */
export type SignedTransaction = {
  hash: string
  raw: string
  nonce: number
  from: string
}
type Sent = SignedTransaction & { chainId: number; signedAt?: number }

/** What a payment needs from the outside world. Live ports talk to the Keychain, the network and Flash. */
export type PaymentPorts = {
  readKey(address: string): Promise<string>
  /** Fills in nonce, gas and fees and signs locally. Throws, with nothing sent, when it cannot. */
  signTransaction(
    key: string,
    chainId: number,
    transaction: { to: string; data: string; value: bigint | string }
  ): Promise<SignedTransaction>
  /** Hands a signed transaction to the network. Whatever it says, the transaction may be out. */
  broadcast(raw: string, chainId: number): Promise<void>
  /** Resolves with the mined status, or null while not mined; throws when the node cannot say. */
  receipt(hash: string, chainId: number): Promise<{ status: number } | null>
  /** How many transactions from this address the network has mined. */
  minedNonce(address: string, chainId: number): Promise<number>
  signTypedData(key: string, typedData: unknown): Promise<string>
  submitOrder(request: FlashSubmitOrderRequest): Promise<{ orderId: string }>
  /** The payer's orders, most recent first; throws when Flash cannot say. */
  orders(payer: string): Promise<unknown[]>
  /** The order as Flash reports it now, or null when Flash does not know it; throws when Flash cannot say. */
  order(payer: string, orderId: string): Promise<unknown>
  /** Order ids already on other activity rows: never taken for this payment's order. */
  takenOrderIds(exceptRow: string): string[]
  /** Resolves when the order may have changed (a stream update), or after a fallback delay. */
  orderChanged(payer: string, orderId: string): Promise<void>
  record(row: ActivityRow): void
  sleep(ms: number): Promise<void>
  now(): number
}

export type Outcome =
  | { state: 'sent'; delivered: string; order?: unknown }
  | { state: 'short'; delivered: string; partial: boolean; order?: unknown }
  | { state: 'failed'; message: string }
  | { state: 'sending' }

export const NOT_SENT = 'Nothing left your balance.'
const FEE = 'This account could not cover the network fee.'
/** Why a payment ended without being sent, as Activity says it. */
export const REASONS = {
  refused: 'The network refused it.',
  replaced: 'Another transaction from this account took its place.',
  flashRefused: 'Flash refused the order.',
  noRecord: 'Flash has no record of the order, and its time to settle has passed.',
  unfilled: 'Flash did not fill the order.',
  closed: 'The app closed before it was sent.',
  fee: 'This account could not cover the network fee.',
  unsigned: 'It could not be signed on this phone.',
  stepRefused: 'The network refused a step before the order.',
  stepPending: 'A step before the order had not gone through.'
} as const
export type Reason = keyof typeof REASONS
/** Reads of a just-placed order can trail it; an order is gone only this long after its deadline. */
const ORDER_GRACE_MS = 60_000
/** A signed transfer the network has not taken is handed over again only this long after signing. */
export const REBROADCAST_MS = 10 * 60_000
/** Why a row stays Sending without an answer, as Activity says it. */
export const UNCONFIRMED = {
  order: 'Flash no longer finds this order, so it could not be confirmed.',
  transfer:
    'The network has not taken this payment. It is no longer offered again; it is settled when this account sends another.'
} as const

type Step = { kind: 'wrap' | 'approval'; symbol: string }
const stepText = (step: Step) =>
  step.kind === 'wrap' ? 'turns your ether into wrapped ether' : `lets Flash use your ${step.symbol}`
const doneText = (step: Step) =>
  step.kind === 'wrap'
    ? 'Your ether is now wrapped ether in this account, and that step’s network fee was paid.'
    : `Flash may now use your ${step.symbol}, and that step’s network fee was paid.`

/** What arrived, read as the desktop reads it: the order's own filled amount first. Undefined when it does not say. */
export function filledAmount(order: unknown) {
  const raw = flashObject(order)
  const filled = flashObject(raw.filled)
  const side = raw.side === 'buy' ? filled.targetAmount : filled.contraAmount
  for (const value of [raw.filledOutputAmount, raw.filledAmount, side]) {
    if ((typeof value === 'string' && value !== '') || typeof value === 'number') {
      return String(value)
    }
  }
  return undefined
}

/**
 * Only a status Flash is known to end orders with counts: anything else, including a status this app does not know,
 * leaves the payment Sending.
 */
function orderState(status: unknown): 'filled' | 'ended' | 'open' {
  if (typeof status !== 'string') {
    return 'open'
  }
  const value = status
    .trim()
    .toLowerCase()
    .replace(/^order_status_/, '')
    .replaceAll('_', '-')
  if (value === 'filled') {
    return 'filled'
  }
  return ['cancelled', 'canceled', 'rejected', 'expired', 'terminated'].includes(value) ? 'ended' : 'open'
}

/** The one terminal reading of an order: filled with what arrived, ended after part of it, or ended unfilled. */
export function orderOutcome(order: unknown, review: Pick<Review, 'amount' | 'conversion'>): Outcome {
  const state = orderState(flashObject(order).status)
  if (state === 'open') {
    return { state: 'sending' }
  }
  const filled = filledAmount(order)
  if (state === 'ended') {
    return filled !== undefined && Number(filled) > 0
      ? { state: 'short', delivered: filled, partial: true, order }
      : { state: 'failed', message: REASONS.unfilled }
  }
  const delivered = filled ?? review.conversion?.quote.outputAmount ?? review.amount
  return Number(delivered) < Number(review.amount)
    ? { state: 'short', delivered, partial: false, order }
    : { state: 'sent', delivered, order }
}

type TransactionState = 'mined' | 'reverted' | 'nonceUsed' | 'pending'
/**
 * A used nonce with no receipt is a replacement only once it has stayed that way this long: a node can report the
 * nonce before the receipt, and a pool of nodes can answer the two from different machines.
 */
export const REPLACED_AFTER_MS = 60_000

/** One look at a signed transaction. `nonceUsed`: its nonce is used and no receipt for it was found, yet. */
async function transactionState(ports: Pick<PaymentPorts, 'receipt' | 'minedNonce'>, sent: Sent) {
  const status = async (): Promise<TransactionState | undefined> => {
    const receipt = await ports.receipt(sent.hash, sent.chainId)
    if (!receipt) {
      return undefined
    }
    return receipt.status === 1 ? 'mined' : 'reverted'
  }
  const first = await status()
  if (first) {
    return first
  }
  if ((await ports.minedNonce(sent.from, sent.chainId)) <= sent.nonce) {
    return 'pending'
  }
  // The nonce is used: by this transaction mined since the first look, or by another one.
  return (await status()) ?? 'nonceUsed'
}

async function followTransaction(ports: PaymentPorts, sent: Sent, until: number) {
  let usedSince: number | undefined
  while (ports.now() < until) {
    try {
      const state = await transactionState(ports, sent)
      if (state === 'mined' || state === 'reverted') {
        return state
      }
      usedSince = state === 'nonceUsed' ? (usedSince ?? ports.now()) : undefined
      if (usedSince !== undefined && ports.now() - usedSince >= REPLACED_AFTER_MS) {
        return 'dropped'
      }
    } catch {
      // The node could not say; the transaction may be out, so keep following it.
    }
    await ports.sleep(1_000)
  }
  return 'pending'
}

/** The signed order as it can be recognised in the payer's order list, and when it can no longer settle. */
type PlacedOrder = {
  deadline: number
  /** The token Flash takes (wrapped ether when paying with ether) and the one the payer chose; either may be listed. */
  fromTokens: string[]
  toToken: string
  qty: string
  submittedAt: number
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const orderId = (order: unknown) => {
  const raw = flashObject(order)
  return text(raw.orderId) || text(raw.id)
}
const sameAddress = (asset: unknown, address: string) =>
  text(flashObject(asset).address).toLowerCase() === address.toLowerCase()

/**
 * The payer's order that is this one: same tokens and amount, placed within the order's own lifetime by Flash's clock
 * (its deadline is Flash's), and not an order another activity row already holds.
 */
export function matchOrder(orders: unknown[], placed: PlacedOrder, taken: string[]) {
  return orders.find((candidate) => {
    const order = flashObject(candidate)
    const placedAt = Date.parse(text(order.placedAt) || text(order.createdAt))
    return (
      !taken.includes(orderId(candidate)) &&
      placed.fromTokens.some((token) => sameAddress(order.targetAsset, token)) &&
      sameAddress(order.contraAsset, placed.toToken) &&
      Number(order.qty) === Number(placed.qty) &&
      placedAt >= placed.deadline - MAX_ORDER_LIFETIME_SECONDS * 1000 &&
      placedAt <= placed.deadline + ORDER_GRACE_MS
    )
  })
}

const orderGone = (ports: Pick<PaymentPorts, 'now'>, placed: PlacedOrder) =>
  ports.now() > placed.deadline + ORDER_GRACE_MS

/**
 * One look in the payer's list for an order whose submit got no clear answer. Gone only when Flash answered, after
 * the order's deadline, with a list that does not hold it; a list Flash could not give proves nothing.
 */
async function lookForOrder(
  ports: Pick<PaymentPorts, 'orders' | 'now' | 'takenOrderIds'>,
  payer: string,
  placed: PlacedOrder,
  rowId: string
): Promise<{ found?: string; gone?: true }> {
  const late = orderGone(ports, placed)
  const found = matchOrder(await ports.orders(payer), placed, ports.takenOrderIds(rowId))
  if (found && orderId(found)) {
    return { found: orderId(found) }
  }
  return late ? { gone: true } : {}
}

/** Looks until the order is found, Flash says it is gone, or the screen stops waiting. */
async function findOrder(
  ports: PaymentPorts,
  payer: string,
  placed: PlacedOrder,
  rowId: string,
  until: number
) {
  while (ports.now() < until) {
    try {
      const look = await lookForOrder(ports, payer, placed, rowId)
      if (look.found || look.gone) {
        return look
      }
    } catch {
      // Flash could not say this time.
    }
    await ports.sleep(2_000)
  }
  return {}
}

async function followOrder(
  ports: PaymentPorts,
  review: Review,
  id: string,
  placed: PlacedOrder,
  until: number
): Promise<Outcome> {
  while (ports.now() < until) {
    try {
      const order = await ports.order(review.payer.address, id)
      // A known order Flash no longer finds is not proof nothing was sent: it stays Sending, unconfirmed.
      if (order === null) {
        if (orderGone(ports, placed)) {
          return { state: 'sending' }
        }
        await ports.orderChanged(review.payer.address, id)
        continue
      }
      const outcome = orderOutcome(order, review)
      if (outcome.state !== 'sending') {
        return outcome
      }
    } catch {
      // Flash could not say this time; the order exists, so keep following it.
    }
    await ports.orderChanged(review.payer.address, id)
  }
  return { state: 'sending' }
}

/** Only a definite refusal: Flash answered and turned the order down. Anything else may have placed it. */
function refusedByFlash(error: unknown) {
  const status = flashObject(error).status
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429
}

/**
 * Checks, then Face ID (the Keychain read raises it), then signing. A failed check or key read sends nothing. Each
 * transaction is signed here and its hash saved before it is broadcast, and an order is saved as submitted before it
 * is sent to Flash, so a payment that may be out is never reported as not sent: only a reverted or replaced
 * transaction, a refusal from Flash, an order Flash ended unfilled, or one Flash has no record of after its deadline
 * is a failure. The screen waits `waitMs`; the activity row keeps everything needed to follow the payment to its end.
 */
export async function runPayment(
  review: Review,
  ports: PaymentPorts,
  id: string,
  waitMs = 120_000
): Promise<Outcome> {
  // Once anything may be out, an unexpected error leaves the payment Sending rather than calling it not sent.
  const progress = { out: false }
  try {
    return await run(review, ports, id, waitMs, () => {
      progress.out = true
    })
  } catch {
    return progress.out ? { state: 'sending' } : { state: 'failed', message: NOT_SENT }
  }
}

async function run(
  review: Review,
  ports: PaymentPorts,
  id: string,
  waitMs: number,
  markOut: () => void
): Promise<Outcome> {
  const until = ports.now() + waitMs
  // Whatever the entry point, the runner itself pays no zero address and no zero amount.
  if (!payableAddress(review.recipient.address)) {
    return { state: 'failed', message: `${ADDRESS_REFUSED} ${NOT_SENT}` }
  }
  if (!payableAmount(review.amount) || !payableAmount(review.spendAmount)) {
    return { state: 'failed', message: `${AMOUNT_REFUSED} ${NOT_SENT}` }
  }
  let transaction: ReturnType<typeof transferTransaction> | undefined
  try {
    if (review.conversion) {
      checkConversion(review, ports.now())
    } else {
      transaction = transferTransaction(review)
      checkTransfer(review, transaction)
    }
  } catch (error) {
    return {
      state: 'failed',
      message: error instanceof PayloadMismatch ? error.message : NOT_SENT
    }
  }
  // A quote older than two renewals is never signed, whatever the screen showed.
  if (review.conversion && ports.now() - review.conversion.quotedAt > STALE_MS) {
    return { state: 'failed', message: `The price was out of date, so nothing was signed. ${NOT_SENT}` }
  }
  let key: string
  try {
    key = await ports.readKey(review.payer.address)
  } catch (error) {
    return {
      state: 'failed',
      message: error instanceof Error ? error.message : NOT_SENT
    }
  }
  const row: ActivityRow = {
    id,
    kind: 'sent',
    account: review.payer.address,
    counterparty: review.recipient.address,
    amount: review.amount,
    currency: review.currency,
    chainId: review.receive.chainId,
    note: review.note,
    status: 'sending',
    detail: JSON.stringify({
      spend: review.spend.symbol,
      spendAmount: review.spendAmount,
      receive: review.receive.symbol,
      payer: review.payer.address
    }),
    createdAt: ports.now()
  }
  const detail = () => flashObject(JSON.parse(row.detail))
  const save = (status: ActivityRow['status'], change: Record<string, unknown>) => {
    Object.assign(row, {
      status,
      detail: JSON.stringify({ ...detail(), ...change })
    })
    ports.record({ ...row })
  }
  const fail = (message: string, reason: Reason): Outcome => {
    save('failed', { reason })
    return { state: 'failed', message }
  }
  const finish = (outcome: Outcome): Outcome => {
    if (outcome.state === 'sent' || outcome.state === 'short') {
      save('sent', {
        delivered: outcome.delivered,
        short: outcome.state === 'short'
      })
    }
    return outcome
  }
  /**
   * Signs, saves the hash (and, for a transfer, the raw bytes it may need to hand over again) on the row, then
   * broadcasts. The steps before an order are never handed over again, so their bytes are not kept.
   */
  const send = async (tx: { to: string; data: string; value: bigint | string }, field: string) => {
    const signed = await ports.signTransaction(key, review.spend.chainId, tx)
    const sent: Sent = { ...signed, chainId: review.spend.chainId, signedAt: ports.now() }
    if (field === 'tx') {
      save('sending', { tx: sent })
    } else {
      const { raw: _raw, ...kept } = sent
      const actions = Array.isArray(detail().actions) ? (detail().actions as unknown[]) : []
      save('sending', { actions: [...actions, { kind: field, ...kept }] })
    }
    markOut()
    try {
      await ports.broadcast(sent.raw, sent.chainId)
    } catch {
      // The node may have taken it anyway; it is followed by its hash and nonce.
    }
    return sent
  }
  /** Why signing failed, in the person's words: the fee, or the signing itself. */
  const unsigned = (error: unknown): [string, Reason] =>
    flashObject(error).code === 'INSUFFICIENT_FUNDS' ? [FEE, 'fee'] : [REASONS.unsigned, 'unsigned']
  // Recent shows the payment as Sending from the moment Face ID unlocks the key.
  save('sending', {})

  if (transaction) {
    let sent: Sent
    try {
      sent = await send(transaction, 'tx')
    } catch (error) {
      const [why, reason] = unsigned(error)
      return fail(`${why} ${NOT_SENT}`, reason)
    }
    const state = await followTransaction(ports, sent, until)
    if (state === 'reverted') {
      return fail(
        'The network refused the payment. Nothing was sent to them; its network fee was paid.',
        'refused'
      )
    }
    if (state === 'dropped') {
      return fail(`${REASONS.replaced} This payment was not sent. ${NOT_SENT}`, 'replaced')
    }
    return state === 'pending' ? { state: 'sending' } : finish({ state: 'sent', delivered: review.amount })
  }

  const conversion = review.conversion
  if (!conversion) {
    return fail(NOT_SENT, 'unsigned')
  }
  const done: Step[] = []
  /** What already happened, so no message after a mined step says nothing left the balance. */
  const notSent = () => (done.length ? `Nothing was sent to them. ${done.map(doneText).join(' ')}` : NOT_SENT)
  const afterSteps = (text: string) => (done.length ? `${text} ${done.map(doneText).join(' ')}` : text)
  for (const kind of ['wrap', 'approval'] as const) {
    const action = conversion.quote.actions?.[kind]
    if (!action) {
      continue
    }
    const step: Step = { kind, symbol: review.spend.symbol }
    let sent: Sent
    try {
      sent = await send(buildFlashActionTransaction(action, review.spend.chainId).transaction, kind)
    } catch (error) {
      const [why, reason] = unsigned(error)
      return fail(`${why} ${notSent()}`, reason)
    }
    const state = await followTransaction(ports, sent, until)
    if (state === 'reverted') {
      return fail(
        afterSteps(
          `Nothing was sent to them. The network refused the step that ${stepText(step)}; its network fee was paid.`
        ),
        'stepRefused'
      )
    }
    if (state !== 'mined') {
      return fail(
        afterSteps(
          `Nothing was sent to them. The step that ${stepText(step)} has not gone through, so the order was not placed.`
        ),
        'stepPending'
      )
    }
    done.push(step)
  }
  let request: FlashSubmitOrderRequest
  try {
    const orderSignature = await ports.signTypedData(key, signableTypedData(conversion.orderTypedData))
    request = buildFlashSubmitRequest({
      accountAddress: review.payer.address,
      flashPayload: conversion.flash,
      // Not relied on: a submit without a clear answer is found again in the payer's order list.
      idempotencyKey: conversion.orderHash,
      orderSignature,
      quote: conversion.quote,
      ...(conversion.quote.id ? { quoteId: conversion.quote.id } : {}),
      ...(typeof flashObject(conversion.flash).bridgeQuoteId === 'string'
        ? { bridgeQuoteId: String(flashObject(conversion.flash).bridgeQuoteId) }
        : {}),
      quoteRequest: conversion.request
    })
  } catch {
    return fail(`${REASONS.unsigned} ${notSent()}`, 'unsigned')
  }
  const message = flashObject(flashObject(conversion.orderTypedData).message)
  const placed: PlacedOrder = {
    deadline: Number(message.deadline) * 1000,
    fromTokens: [String(message.fromToken), review.spend.address],
    toToken: review.receive.address,
    qty: review.spendAmount,
    submittedAt: ports.now()
  }
  save('sending', { order: { ...placed, hash: conversion.orderHash } })
  markOut()
  let placedId: string | undefined
  try {
    placedId = (await ports.submitOrder(request)).orderId
  } catch (error) {
    if (refusedByFlash(error)) {
      return fail(`${REASONS.flashRefused} ${notSent()}`, 'flashRefused')
    }
  }
  if (!placedId) {
    const found = await findOrder(ports, review.payer.address, placed, id, until)
    if (found.gone) {
      return fail(`${REASONS.noRecord} ${notSent()}`, 'noRecord')
    }
    if (!found.found) {
      return { state: 'sending' }
    }
    placedId = found.found
  }
  save('sending', { orderId: placedId })
  const outcome = await followOrder(ports, review, placedId, placed, until)
  if (outcome.state === 'failed') {
    return fail(`${outcome.message} ${notSent()}`, 'unfilled')
  }
  return finish(outcome)
}

type ReconcilePorts = Pick<
  PaymentPorts,
  'receipt' | 'minedNonce' | 'broadcast' | 'order' | 'orders' | 'now' | 'takenOrderIds'
>

/**
 * One look at a Sending row the app is not already following. Returns the row updated, or null while still unknown.
 * A row is called not sent only for a reason the network or Flash gave, or because nothing ever went out: a
 * transaction's hash and an order's details are saved before either is sent.
 */
export async function reconcile(row: ActivityRow, ports: ReconcilePorts): Promise<ActivityRow | null> {
  const detail = flashObject(JSON.parse(row.detail))
  const update = (status: ActivityRow['status'], change: Record<string, unknown>) => ({
    ...row,
    status,
    detail: JSON.stringify({ ...detail, ...change })
  })
  const payer = typeof detail.payer === 'string' ? detail.payer : row.account
  try {
    const tx = flashObject(detail.tx)
    if (typeof tx.hash === 'string') {
      const sent = tx as unknown as Sent
      const state = await transactionState(ports, sent)
      if (state === 'nonceUsed') {
        const since = typeof detail.nonceUsedAt === 'number' ? detail.nonceUsedAt : undefined
        if (since === undefined) {
          return update('sending', { nonceUsedAt: ports.now() })
        }
        if (ports.now() - since < REPLACED_AFTER_MS) {
          return null
        }
      }
      if (state === 'pending') {
        if (typeof sent.raw !== 'string') {
          return null
        }
        if (ports.now() - (sent.signedAt ?? 0) < REBROADCAST_MS) {
          // It may never have reached the network: hand it over again. A copy the node already has changes nothing.
          await ports.broadcast(sent.raw, sent.chainId).catch(() => undefined)
          return null
        }
        // Too old to send now: the bytes go, and the nonce settles it (this hash mined: sent; another: not sent).
        const { raw: _raw, ...kept } = sent
        return update('sending', { tx: kept, unconfirmed: 'transfer' })
      }
      const { raw: _raw, ...kept } = sent
      if (state === 'nonceUsed') {
        return update('failed', { tx: kept, unconfirmed: undefined, reason: 'replaced' })
      }
      if (state === 'mined') {
        return update('sent', { tx: kept, delivered: row.amount, unconfirmed: undefined })
      }
      return update('failed', { tx: kept, unconfirmed: undefined, reason: 'refused' })
    }
    const placed = flashObject(detail.order) as unknown as PlacedOrder | undefined
    if (!placed || typeof placed.deadline !== 'number') {
      // Nothing that pays them was signed and saved, so nothing that pays them went out.
      return update('failed', { reason: 'closed' })
    }
    let id = typeof detail.orderId === 'string' ? detail.orderId : undefined
    if (!id) {
      const look = await lookForOrder(ports, payer, placed, row.id)
      if (look.gone) {
        return update('failed', { reason: 'noRecord' })
      }
      if (!look.found) {
        return null
      }
      id = look.found
    }
    const order = await ports.order(payer, id)
    if (order === null) {
      // Flash no longer finds an order it took: not proof nothing was sent. It stays Sending, unconfirmed.
      if (orderGone(ports, placed) && detail.unconfirmed !== 'order') {
        return update('sending', { orderId: id, unconfirmed: 'order' })
      }
      return id === detail.orderId ? null : update('sending', { orderId: id })
    }
    const outcome = orderOutcome(order, { amount: row.amount, conversion: undefined })
    if (outcome.state === 'failed') {
      return update('failed', { orderId: id, reason: 'unfilled', unconfirmed: undefined })
    }
    if (outcome.state === 'sending') {
      return id === detail.orderId ? null : update('sending', { orderId: id })
    }
    return update('sent', {
      orderId: id,
      delivered: outcome.delivered,
      short: outcome.state === 'short',
      unconfirmed: undefined
    })
  } catch {
    // Still unknown; looked at again next time.
  }
  return null
}
