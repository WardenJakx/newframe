import type { FlashSubmitOrderRequest } from '@newframe/flash/contracts'
import { buildFlashActionTransaction, buildFlashSubmitRequest, flashObject } from '@newframe/flash/execution'

import type { ActivityRow } from '../db.ts'
import { checkConversion, checkTransfer, transferTransaction } from './check.ts'
import type { Review } from './review.ts'
import { signableTypedData } from './typedData.ts'

/** What a payment needs from the outside world. Live ports talk to the Keychain, the network and Flash. */
export type PaymentPorts = {
  readKey(address: string): Promise<string>
  sendTransaction(
    key: string,
    chainId: number,
    transaction: { to: string; data: string; value: bigint | string }
  ): Promise<string>
  /** Resolves with the mined status, or null while still pending; throws when the node cannot say. */
  receipt(hash: string, chainId: number): Promise<{ status: number } | null>
  signTypedData(key: string, typedData: unknown): Promise<string>
  submitOrder(request: FlashSubmitOrderRequest): Promise<{ orderId: string }>
  /** The order as Flash reports it now; throws when Flash cannot say. */
  order(payer: string, orderId: string): Promise<unknown>
  /** Resolves when the order may have changed (a stream update), or after a fallback delay. */
  orderChanged(payer: string, orderId: string): Promise<void>
  record(row: ActivityRow): void
  sleep(ms: number): Promise<void>
  now(): number
}

export type Outcome =
  | { state: 'sent'; delivered: string }
  | { state: 'short'; delivered: string }
  | { state: 'failed'; message: string }
  | { state: 'sending' }

export const NOT_SENT = 'Nothing left your balance.'
const PREPARED =
  'Nothing was sent to them. The step that lets Flash use this balance went through, so its network fee was paid.'
const FEE = 'Nothing left your balance. This account could not cover the network fee.'

/** What actually arrived, read as the desktop reads it: the order's own filled amount first. */
export function deliveredAmount(order: unknown, fallback: string) {
  const raw = flashObject(order)
  const filled = flashObject(raw.filled)
  const side = raw.side === 'buy' ? filled.targetAmount : filled.contraAmount
  for (const value of [raw.filledOutputAmount, raw.filledAmount, side]) {
    if ((typeof value === 'string' && value !== '') || typeof value === 'number') {
      return String(value)
    }
  }
  return fallback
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

/** The one terminal reading of an order: filled with what arrived, or ended without filling. */
export function orderOutcome(order: unknown, review: Review): Outcome {
  const state = orderState(flashObject(order).status)
  if (state === 'open') {
    return { state: 'sending' }
  }
  if (state === 'ended') {
    return { state: 'failed', message: `Flash did not fill the order. ${NOT_SENT}` }
  }
  const delivered = deliveredAmount(order, review.conversion?.quote.outputAmount ?? review.amount)
  return Number(delivered) < Number(review.amount)
    ? { state: 'short', delivered }
    : { state: 'sent', delivered }
}

async function followTransaction(ports: PaymentPorts, hash: string, chainId: number, until: number) {
  while (ports.now() < until) {
    try {
      const receipt = await ports.receipt(hash, chainId)
      if (receipt) {
        return receipt.status === 1 ? 'mined' : 'reverted'
      }
    } catch {
      // The node could not say; the transaction is out, so keep following it.
    }
    await ports.sleep(1_000)
  }
  return 'pending'
}

async function followOrder(
  ports: PaymentPorts,
  review: Review,
  orderId: string,
  until: number
): Promise<Outcome> {
  while (ports.now() < until) {
    try {
      const outcome = orderOutcome(await ports.order(review.payer.address, orderId), review)
      if (outcome.state !== 'sending') {
        return outcome
      }
    } catch {
      // Flash could not say this time; the order exists, so keep following it.
    }
    await ports.orderChanged(review.payer.address, orderId)
  }
  return { state: 'sending' }
}

/**
 * Checks, then Face ID (the Keychain read raises it), then signing. A failed check or key read sends nothing. Once a
 * transaction or order exists the payment is Sending until a terminal answer: only a reverted transaction or an
 * order Flash ended without filling is a failure. The screen waits `waitMs`; the activity row keeps the hash or
 * order id so the payment is followed to its end, now or when the app next opens.
 */
export async function runPayment(
  review: Review,
  ports: PaymentPorts,
  id: string,
  waitMs = 120_000
): Promise<Outcome> {
  const until = ports.now() + waitMs
  const transaction = review.conversion ? undefined : transferTransaction(review)
  try {
    if (transaction) {
      checkTransfer(review, transaction)
    } else {
      checkConversion(review, ports.now())
    }
  } catch (error) {
    return { state: 'failed', message: error instanceof Error ? error.message : NOT_SENT }
  }
  let key: string
  try {
    key = await ports.readKey(review.payer.address)
  } catch (error) {
    return { state: 'failed', message: error instanceof Error ? error.message : NOT_SENT }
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
      receive: review.receive.symbol
    }),
    createdAt: ports.now()
  }
  const save = (status: ActivityRow['status'], detail: Record<string, unknown>, amount = row.amount) => {
    Object.assign(row, { status, amount, detail: JSON.stringify({ ...JSON.parse(row.detail), ...detail }) })
    ports.record({ ...row })
  }
  const fail = (message: string): Outcome => {
    save('failed', {})
    return { state: 'failed', message }
  }
  // Recent shows the payment as Sending from the moment Face ID unlocks the key.
  save('sending', {})

  if (transaction) {
    let hash: string
    try {
      hash = await ports.sendTransaction(key, review.spend.chainId, transaction)
    } catch (error) {
      return fail(flashObject(error).code === 'INSUFFICIENT_FUNDS' ? FEE : NOT_SENT)
    }
    save('sending', { hash, chainId: review.spend.chainId })
    const result = await followTransaction(ports, hash, review.spend.chainId, until)
    if (result === 'reverted') {
      return fail(`The network refused the payment. ${NOT_SENT}`)
    }
    if (result === 'pending') {
      return { state: 'sending' }
    }
    save('sent', {}, review.amount)
    return { state: 'sent', delivered: review.amount }
  }

  const conversion = review.conversion
  if (!conversion) {
    return fail(NOT_SENT)
  }
  let prepared = false
  for (const action of [conversion.quote.actions?.wrap, conversion.quote.actions?.approval]) {
    if (!action) {
      continue
    }
    let hash: string
    try {
      hash = await ports.sendTransaction(
        key,
        review.spend.chainId,
        buildFlashActionTransaction(action, review.spend.chainId).transaction
      )
    } catch (error) {
      const message = flashObject(error).code === 'INSUFFICIENT_FUNDS' ? FEE : NOT_SENT
      return fail(prepared ? PREPARED : message)
    }
    const result = await followTransaction(ports, hash, review.spend.chainId, until)
    if (result !== 'mined') {
      return {
        state: 'failed',
        message: result === 'pending' ? `${PREPARED} It is still being confirmed.` : PREPARED
      }
    }
    prepared = true
  }
  let request: FlashSubmitOrderRequest
  try {
    const orderSignature = await ports.signTypedData(key, signableTypedData(conversion.orderTypedData))
    request = buildFlashSubmitRequest({
      accountAddress: review.payer.address,
      flashPayload: conversion.flash,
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
    return fail(prepared ? PREPARED : NOT_SENT)
  }
  let orderId: string | undefined
  // The same idempotency key each time, so a submit whose answer was lost is not placed twice.
  for (let attempt = 0; attempt < 3 && !orderId; attempt += 1) {
    try {
      orderId = (await ports.submitOrder(request)).orderId
    } catch {
      await ports.sleep(1_000)
    }
  }
  if (!orderId) {
    return fail(`Flash did not take the order. ${prepared ? PREPARED : NOT_SENT}`)
  }
  save('sending', { orderId, payer: review.payer.address })
  const outcome = await followOrder(ports, review, orderId, until)
  if (outcome.state === 'sent' || outcome.state === 'short') {
    save('sent', { delivered: outcome.delivered, short: outcome.state === 'short' }, outcome.delivered)
  } else if (outcome.state === 'failed') {
    save('failed', {})
    return {
      state: 'failed',
      message: prepared ? `Flash did not fill the order. ${PREPARED}` : outcome.message
    }
  }
  return outcome
}

/** One look at a Sending row: its transaction's receipt or its order's status. Returns the row updated, or null. */
export async function reconcile(
  row: ActivityRow,
  ports: Pick<PaymentPorts, 'receipt' | 'order'>
): Promise<ActivityRow | null> {
  const detail = flashObject(JSON.parse(row.detail))
  try {
    if (typeof detail.hash === 'string') {
      const receipt = await ports.receipt(detail.hash, Number(detail.chainId ?? row.chainId))
      if (!receipt) {
        return null
      }
      return { ...row, status: receipt.status === 1 ? 'sent' : 'failed' }
    }
    if (typeof detail.orderId === 'string') {
      const order = await ports.order(
        typeof detail.payer === 'string' ? detail.payer : row.account,
        detail.orderId
      )
      const state = orderState(flashObject(order).status)
      if (state === 'open') {
        return null
      }
      if (state === 'ended') {
        return { ...row, status: 'failed' }
      }
      const delivered = deliveredAmount(order, row.amount)
      return { ...row, status: 'sent', amount: delivered, detail: JSON.stringify({ ...detail, delivered }) }
    }
    // Neither a transaction nor an order ever existed: the app stopped before anything was sent.
    if (Date.now() - row.createdAt > 15 * 60_000) {
      return { ...row, status: 'failed' }
    }
  } catch {
    // Still unknown; looked at again next time.
  }
  return null
}
