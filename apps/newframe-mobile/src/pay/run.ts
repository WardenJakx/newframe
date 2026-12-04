import type { FlashSubmitOrderRequest } from '@newframe/flash/contracts'
import { buildFlashActionTransaction, buildFlashSubmitRequest, flashObject } from '@newframe/flash/execution'

import { ADDRESS_REFUSED, AMOUNT_REFUSED, parseAmount, payableAddress, payableAmount } from '../address.ts'
import { fillTransaction } from '../data/payer.ts'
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
  /**
   * The transaction as the node knows it: its block once mined, null while queued; null overall when the node does
   * not know the hash. Throws when the node cannot say. Nodes keep receipts for less time than transactions.
   */
  transaction(hash: string, chainId: number): Promise<{ blockNumber: number | null } | null>
  signTypedData(key: string, typedData: unknown): Promise<string>
  submitOrder(request: FlashSubmitOrderRequest): Promise<{ orderId: string }>
  /** One page of the payer's orders, most recent first, and the token for the next; throws when Flash cannot say. */
  orders(payer: string, pageToken?: string): Promise<{ orders: unknown[]; next?: string }>
  /** The order as Flash reports it now, or null when Flash does not know it; throws when Flash cannot say. */
  order(payer: string, orderId: string): Promise<unknown>
  /** Order ids already on other activity rows: never taken for this payment's order. */
  takenOrderIds(exceptRow: string): string[]
  /** Other rows still looking for an order whose submit got no clear answer. */
  searchingOrders(exceptRow: string): PlacedOrder[]
  /** Saves an order id on a row at once, before anything else can look. */
  claimOrder(rowId: string, orderId: string): void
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
  | { state: 'sending'; unknownStatus?: boolean }

export const NOT_SENT = 'Nothing left your balance.'
const FEE = 'This account could not cover the network fee.'
const NO_NODE = 'The network did not answer while the payment was being prepared, so nothing was signed.'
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
  noNode: 'The network did not answer while it was being prepared.',
  stepRefused: 'The network refused a step before the order.',
  stepPending: 'A step before the order had not gone through.'
} as const
export type Reason = keyof typeof REASONS
/** Reads of a just-placed order can trail it. */
const ORDER_GRACE_MS = 60_000
/**
 * An order is gone only this long after this phone submitted it, by this phone's own clock: by then its deadline
 * (at most the longest order lifetime after its quote) has passed however far the phone's clock is from Flash's.
 */
const ORDER_GONE_AFTER_MS = MAX_ORDER_LIFETIME_SECONDS * 1000 + ORDER_GRACE_MS
/** Pages of the payer's orders read when looking for one; past this the answer is unknown, never gone. */
const MAX_ORDER_PAGES = 10
/**
 * How long after signing a node can be expected to still know a transaction it never saw mined: well under the
 * roughly 50,000 blocks public nodes keep (about a day on Base, a week on Ethereum).
 */
const NODE_MEMORY_MS = 12 * 60 * 60_000
/** A signed transfer the network has not taken is handed over again only this long after signing. */
export const REBROADCAST_MS = 10 * 60_000
/** Why a row stays Sending without an answer, as Activity says it. */
export const UNCONFIRMED = {
  noReceipt:
    'The network shows this payment in a block but no longer keeps its result, so it could not be confirmed.',
  pages: 'Flash lists too many orders to find this one, so it could not be confirmed.',
  order: 'Flash no longer finds this order, so it could not be confirmed.',
  ambiguous: 'Another payment matches the same order, so this one could not be confirmed.',
  status: 'Flash reports a state this app does not know, so it could not be confirmed.',
  transfer:
    'Not confirmed yet. It is no longer offered to the network again; it settles with this account’s next transaction.',
  forgotten: 'The network no longer reports this payment, so it could not be confirmed.'
} as const

/** The token a step handles, in words: an approval on a payment with ether approves wrapped ether. */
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
function orderState(status: unknown): 'filled' | 'ended' | 'open' | 'unknown' {
  if (typeof status !== 'string') {
    return 'unknown'
  }
  const value = status
    .trim()
    .toLowerCase()
    .replace(/^order_status_/, '')
    .replaceAll('_', '-')
  if (value === 'filled') {
    return 'filled'
  }
  if (['cancelled', 'canceled', 'rejected', 'expired', 'terminated'].includes(value)) {
    return 'ended'
  }
  return ['pending', 'accepted', 'partially-filled', 'open'].includes(value) ? 'open' : 'unknown'
}

/** The one terminal reading of an order: filled with what arrived, ended after part of it, or ended unfilled. */
export function orderOutcome(order: unknown, review: Pick<Review, 'amount' | 'conversion'>): Outcome {
  const state = orderState(flashObject(order).status)
  if (state === 'open' || state === 'unknown') {
    return { state: 'sending', ...(state === 'unknown' ? { unknownStatus: true } : {}) }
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

/**
 * `nonceUsed`: its nonce is used and the node does not know this hash, on a row young enough that it would. `forgotten`:
 * the same on a row too old for the node to remember it: no evidence either way.
 */
type TransactionState = 'mined' | 'reverted' | 'pending' | 'nonceUsed' | 'forgotten' | 'noReceipt'
/**
 * A used nonce with an unknown hash is a replacement only once it has stayed that way this long: a node can report the
 * nonce before the transaction, and a pool of nodes can answer the two from different machines.
 */
export const REPLACED_AFTER_MS = 60_000

/**
 * One look at a signed transaction. Sent only on a successful receipt. A hash the node knows in a block with no
 * receipt (receipts are pruned sooner than transactions) may have reverted: `noReceipt`, it could not be confirmed.
 * Not sent only on a reverted receipt, or a hash the node does not know while the nonce is used, on a row it would
 * still remember.
 */
async function transactionState(
  ports: Pick<PaymentPorts, 'receipt' | 'minedNonce' | 'transaction' | 'now'>,
  sent: Sent
): Promise<TransactionState> {
  const receipt = await ports.receipt(sent.hash, sent.chainId)
  if (receipt) {
    return receipt.status === 1 ? 'mined' : 'reverted'
  }
  const known = await ports.transaction(sent.hash, sent.chainId)
  if (known) {
    return known.blockNumber === null ? 'pending' : 'noReceipt'
  }
  if ((await ports.minedNonce(sent.from, sent.chainId)) <= sent.nonce) {
    return 'pending'
  }
  // Mined since the first look, or replaced: look once more before calling the hash unknown.
  const again = await ports.receipt(sent.hash, sent.chainId)
  if (again) {
    return again.status === 1 ? 'mined' : 'reverted'
  }
  return ports.now() - (sent.signedAt ?? 0) < NODE_MEMORY_MS ? 'nonceUsed' : 'forgotten'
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
export type PlacedOrder = {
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

const placedAtOf = (order: Record<string, unknown>) =>
  Date.parse(text(order.placedAt) || text(order.createdAt))
/** A deadline or expiry the listed order carries, in milliseconds, when it carries one. */
function listedDeadline(order: Record<string, unknown>) {
  for (const field of ['deadline', 'expireTime', 'expiresAt']) {
    const value = order[field]
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
    if (typeof number === 'number' && Number.isFinite(number)) {
      return number < 1e12 ? number * 1000 : number
    }
    if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
      return Date.parse(value)
    }
  }
  return undefined
}

/**
 * Whether a listed order can be this signed order: same tokens and amount, placed within the order's own lifetime by
 * Flash's clock (its deadline is Flash's). Its listed expiry, where there is one, is compared separately.
 */
function fits(candidate: unknown, placed: PlacedOrder) {
  const order = flashObject(candidate)
  const placedAt = placedAtOf(order)
  return (
    placed.fromTokens.some((token) => sameAddress(order.targetAsset, token)) &&
    sameAddress(order.contraAsset, placed.toToken) &&
    Number(order.qty) === Number(placed.qty) &&
    placedAt >= placed.deadline - MAX_ORDER_LIFETIME_SECONDS * 1000 &&
    placedAt <= placed.deadline + ORDER_GRACE_MS
  )
}

/** Whether a fitting order's listed expiry, if it lists one, is exactly the signed deadline. */
const sameDeadline = (candidate: unknown, placed: PlacedOrder) => {
  const listed = listedDeadline(flashObject(candidate))
  return listed === undefined || listed === placed.deadline
}

/**
 * The payer's listed order that is this one. Never an order another row holds. Each order counts once however often
 * it is listed. One order that fits with the same deadline is this one, unless it also fits another row still
 * looking. Otherwise, when any order fits on tokens and amount (two of them, or one whose listed expiry is not the
 * signed deadline, which Flash may write its own way), there is no guess: it is ambiguous, never gone.
 */
export function matchOrder(
  orders: unknown[],
  placed: PlacedOrder,
  taken: string[],
  others: PlacedOrder[] = []
): { id?: string; ambiguous?: true } {
  const unique = [
    ...new Map(orders.filter((order) => orderId(order)).map((order) => [orderId(order), order])).values()
  ]
  const candidates = unique.filter((order) => !taken.includes(orderId(order)) && fits(order, placed))
  const exact = candidates.filter((order) => sameDeadline(order, placed))
  if (exact.length === 1 && !others.some((other) => fits(exact[0], other) && sameDeadline(exact[0], other))) {
    return { id: orderId(exact[0]) }
  }
  return candidates.length > 0 ? { ambiguous: true } : {}
}

const orderGone = (ports: Pick<PaymentPorts, 'now'>, placed: PlacedOrder) =>
  ports.now() > placed.submittedAt + ORDER_GONE_AFTER_MS

type Look = { found?: string; gone?: true; ambiguous?: true; unread?: true }

/**
 * One look in the payer's list for an order whose submit got no clear answer, page by page until the listed orders
 * are older than this one could be. A found order is claimed for the row before anything else can look. Gone only
 * when Flash answered every page, long after the order's deadline, without it; an unread page, or the page bound,
 * proves nothing.
 */
async function lookForOrder(
  ports: Pick<PaymentPorts, 'orders' | 'now' | 'takenOrderIds' | 'searchingOrders' | 'claimOrder'>,
  payer: string,
  placed: PlacedOrder,
  rowId: string
): Promise<Look> {
  const late = orderGone(ports, placed)
  const listed: unknown[] = []
  let token: string | undefined
  let complete = false
  for (let page = 0; page < MAX_ORDER_PAGES; page += 1) {
    const { orders, next } = await ports.orders(payer, token)
    listed.push(...orders)
    const oldest = orders.at(-1)
    const pastIt =
      oldest !== undefined &&
      placedAtOf(flashObject(oldest)) < placed.deadline - MAX_ORDER_LIFETIME_SECONDS * 1000
    if (!next || pastIt) {
      complete = true
      break
    }
    token = next
  }
  // Matching and claiming run together, with no wait between them, so two rows never take one order.
  const match = matchOrder(listed, placed, ports.takenOrderIds(rowId), ports.searchingOrders(rowId))
  if (match.ambiguous) {
    return { ambiguous: true }
  }
  if (match.id) {
    ports.claimOrder(rowId, match.id)
    return { found: match.id }
  }
  if (!complete) {
    return { unread: true }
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
): Promise<Look> {
  let unread = false
  while (ports.now() < until) {
    try {
      const look = await lookForOrder(ports, payer, placed, rowId)
      if (look.found || look.gone || look.ambiguous) {
        return look
      }
      unread = look.unread === true
    } catch {
      // Flash could not say this time.
    }
    await ports.sleep(2_000)
  }
  return unread ? { unread: true } : {}
}

async function followOrder(
  ports: PaymentPorts,
  review: Review,
  id: string,
  placed: PlacedOrder,
  until: number
): Promise<Outcome> {
  let unknownStatus = false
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
      unknownStatus = outcome.unknownStatus === true
    } catch {
      // Flash could not say this time; the order exists, so keep following it.
    }
    await ports.orderChanged(review.payer.address, id)
  }
  return { state: 'sending', unknownStatus }
}

function settledAmounts(review: Review): Review {
  const amount = parseAmount(review.amount) ?? review.amount
  const spendAmount = parseAmount(review.spendAmount) ?? review.spendAmount
  return amount === review.amount && spendAmount === review.spendAmount
    ? review
    : { ...review, amount, spendAmount }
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
  typed: Review,
  ports: PaymentPorts,
  id: string,
  waitMs: number,
  markOut: () => void
): Promise<Outcome> {
  const until = ports.now() + waitMs
  // Amounts are read one way everywhere: `20.` is 20.
  const review = settledAmounts(typed)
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
  // Face ID can take a while: the quote's age and the order's deadline are checked again before anything is signed.
  if (review.conversion) {
    if (ports.now() - review.conversion.quotedAt > STALE_MS) {
      return { state: 'failed', message: `The price was out of date, so nothing was signed. ${NOT_SENT}` }
    }
    try {
      checkConversion(review, ports.now())
    } catch {
      return { state: 'failed', message: `The order’s time ran out, so nothing was signed. ${NOT_SENT}` }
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
  /** A final row keeps no signed bytes: they are only ever needed to hand a Sending transfer over again. */
  const withoutBytes = () => {
    const { raw: _raw, ...tx } = flashObject(detail().tx)
    return Object.keys(tx).length ? { tx } : {}
  }
  const fail = (message: string, reason: Reason): Outcome => {
    save('failed', { reason, ...withoutBytes() })
    return { state: 'failed', message }
  }
  const finish = (outcome: Outcome): Outcome => {
    if (outcome.state === 'sent' || outcome.state === 'short') {
      save('sent', {
        delivered: outcome.delivered,
        short: outcome.state === 'short',
        // The transaction that delivered it, so the receiver's side can name this account as the payer.
        fillTx: fillTransaction(outcome.order),
        ...withoutBytes()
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
  /** Why nothing was signed, in the person's words: the fee, a node that did not answer, or the signing itself. */
  const unsigned = (error: unknown): [string, Reason] => {
    const raw = flashObject(error)
    if (raw.code === 'INSUFFICIENT_FUNDS') {
      return [FEE, 'fee']
    }
    return raw.stage === 'prepare' ? [NO_NODE, 'noNode'] : [REASONS.unsigned, 'unsigned']
  }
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
      return fail(
        `${REASONS.replaced} This payment was not sent, and none of its amount left your balance.`,
        'replaced'
      )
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
    const step: Step = { kind, symbol: review.spend.isNative ? 'wrapped ether' : review.spend.symbol }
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
    const found = await findOrder(
      { ...ports, claimOrder: (_row, orderId) => save('sending', { orderId }) },
      review.payer.address,
      placed,
      id,
      until
    )
    if (found.gone) {
      return fail(`${REASONS.noRecord} ${notSent()}`, 'noRecord')
    }
    if (found.ambiguous || found.unread) {
      save('sending', { unconfirmed: found.ambiguous ? 'ambiguous' : 'pages' })
      return { state: 'sending' }
    }
    if (!found.found) {
      return { state: 'sending' }
    }
    placedId = found.found
  }
  save('sending', { orderId: placedId, unconfirmed: undefined })
  const outcome = await followOrder(ports, review, placedId, placed, until)
  if (outcome.state === 'sending' && outcome.unknownStatus) {
    save('sending', { unconfirmed: 'status' })
  }
  if (outcome.state === 'failed') {
    return fail(`${outcome.message} ${notSent()}`, 'unfilled')
  }
  return finish(outcome)
}

type ReconcilePorts = Pick<
  PaymentPorts,
  | 'receipt'
  | 'minedNonce'
  | 'transaction'
  | 'broadcast'
  | 'order'
  | 'orders'
  | 'now'
  | 'takenOrderIds'
  | 'searchingOrders'
  | 'claimOrder'
>

/**
 * One look at a Sending row the app is not already following. Returns the row updated, or null while nothing changed.
 * A row is called not sent only for a reason the network or Flash gave, or because nothing ever went out: a
 * transaction's hash and an order's details are saved before either is sent. With no evidence either way it stays
 * Sending and says it could not be confirmed.
 */
export async function reconcile(row: ActivityRow, ports: ReconcilePorts): Promise<ActivityRow | null> {
  try {
    const detail = flashObject(JSON.parse(row.detail))
    const update = (status: ActivityRow['status'], change: Record<string, unknown>) => ({
      ...row,
      status,
      detail: JSON.stringify({ ...detail, ...change })
    })
    const note = (unconfirmed: keyof typeof UNCONFIRMED, change: Record<string, unknown> = {}) =>
      detail.unconfirmed === unconfirmed && Object.keys(change).length === 0
        ? null
        : update('sending', { ...change, unconfirmed })
    const payer = typeof detail.payer === 'string' ? detail.payer : row.account
    const tx = flashObject(detail.tx)
    if (typeof tx.hash === 'string') {
      const sent = tx as unknown as Sent
      const { raw: _raw, ...kept } = sent
      const state = await transactionState(ports, sent)
      if (state === 'mined') {
        return update('sent', {
          tx: kept,
          delivered: row.amount,
          unconfirmed: undefined,
          nonceUsedAt: undefined
        })
      }
      if (state === 'reverted') {
        return update('failed', {
          tx: kept,
          reason: 'refused',
          unconfirmed: undefined,
          nonceUsedAt: undefined
        })
      }
      if (state === 'forgotten' || state === 'noReceipt') {
        return note(state, typeof sent.raw === 'string' ? { tx: kept } : {})
      }
      if (state === 'nonceUsed') {
        const since = typeof detail.nonceUsedAt === 'number' ? detail.nonceUsedAt : undefined
        if (since === undefined) {
          return update('sending', { nonceUsedAt: ports.now() })
        }
        if (ports.now() - since < REPLACED_AFTER_MS) {
          return null
        }
        return update('failed', {
          tx: kept,
          reason: 'replaced',
          unconfirmed: undefined,
          nonceUsedAt: undefined
        })
      }
      // Pending: a used-nonce mark, or a note from an earlier look, no longer holds.
      const cleared = {
        ...(detail.nonceUsedAt === undefined ? {} : { nonceUsedAt: undefined }),
        ...(detail.unconfirmed === 'forgotten' || detail.unconfirmed === 'noReceipt'
          ? { unconfirmed: undefined }
          : {})
      }
      if (typeof sent.raw === 'string' && ports.now() - (sent.signedAt ?? 0) < REBROADCAST_MS) {
        // It may never have reached the network: hand it over again. A copy the node already has changes nothing.
        await ports.broadcast(sent.raw, sent.chainId).catch(() => undefined)
        return Object.keys(cleared).length ? update('sending', cleared) : null
      }
      if (typeof sent.raw === 'string') {
        // Too old to send now: the bytes go, and the nonce settles it (this hash mined: sent; another: not sent).
        return update('sending', { ...cleared, tx: kept, unconfirmed: 'transfer' })
      }
      return Object.keys(cleared).length ? update('sending', cleared) : null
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
      if (look.ambiguous || look.unread) {
        return note(look.ambiguous ? 'ambiguous' : 'pages')
      }
      if (!look.found) {
        return null
      }
      id = look.found
    }
    // A row found at last drops the note that said it could not be.
    const claimed = id === detail.orderId ? {} : { orderId: id, unconfirmed: undefined }
    const order = await ports.order(payer, id)
    if (order === null) {
      // Flash no longer finds an order it took: not proof nothing was sent. It stays Sending, unconfirmed.
      if (orderGone(ports, placed)) {
        return note('order', claimed)
      }
      return Object.keys(claimed).length ? update('sending', claimed) : null
    }
    const outcome = orderOutcome(order, { amount: row.amount, conversion: undefined })
    if (outcome.state === 'failed') {
      return update('failed', { orderId: id, reason: 'unfilled', unconfirmed: undefined })
    }
    if (outcome.state === 'sending') {
      if (outcome.unknownStatus) {
        return note('status', claimed)
      }
      return Object.keys(claimed).length ? update('sending', claimed) : null
    }
    return update('sent', {
      orderId: id,
      delivered: outcome.delivered,
      short: outcome.state === 'short',
      fillTx: fillTransaction(order),
      unconfirmed: undefined
    })
  } catch {
    // Unreadable or still unknown; looked at again next time.
  }
  return null
}
