import {
  buildFlashActionTransaction,
  buildFlashSubmitRequest,
  findFlashTypedData,
  flashObject
} from '@newframe/flash/execution'
import { isFlashTerminalStatus, normalizeFlashStatus } from '@newframe/flash/status'
import { JsonRpcProvider, Wallet, getAddress, hexlify, randomBytes, type TypedDataField } from 'ethers'
import { create } from 'zustand'

import { rpcUrl } from '../config.ts'
import { flash } from '../data/flash.ts'
import { queryClient, refreshLocal } from '../data/queries.ts'
import { listPeople, saveActivity, savePerson, type ActivityRow } from '../db.ts'
import { readKey } from '../keys/keychain.ts'
import { checkConversion, checkTransfer, transferTransaction } from './check.ts'
import type { Review } from './review.ts'

type PaymentStatus =
  | { state: 'sending'; review: Review }
  | { state: 'sent'; review: Review; delivered: string; activityId: string }
  | { state: 'failed'; review: Review; message: string }

/** The payment in flight. It finishes in the background if the person leaves the screen. */
export const usePayment = create<{ status?: PaymentStatus }>(() => ({}))

const FEE_MESSAGE = 'Nothing left your balance. This account could not cover the network fee.'
const NOT_SENT = 'Nothing left your balance.'

function failureMessage(error: unknown) {
  const code = flashObject(error).code
  if (code === 'INSUFFICIENT_FUNDS') {
    return FEE_MESSAGE
  }
  return error instanceof Error && error.message.startsWith('Not sent') ? error.message : NOT_SENT
}

function signer(key: string, chainId: number) {
  return new Wallet(
    key,
    new JsonRpcProvider(rpcUrl(chainId), chainId, { staticNetwork: true, pollingInterval: 500 })
  )
}

async function sendAndWait(
  wallet: Wallet,
  transaction: { to: string; data: string; value: bigint | string }
) {
  const response = await wallet.sendTransaction(transaction)
  const receipt = await response.wait(1)
  if (receipt?.status !== 1) {
    throw new Error(NOT_SENT)
  }
  return response.hash
}

async function signTypedData(wallet: Wallet, typedData: unknown) {
  const { domain, types, message } = flashObject(typedData) as {
    domain: Record<string, unknown>
    types: Record<string, TypedDataField[]>
    message: Record<string, unknown>
  }
  const { EIP712Domain: _domain, ...signedTypes } = types
  return wallet.signTypedData(domain, signedTypes, message)
}

/** First use as the CLI does it: wrap ether, approve by transaction, sign a permit when the quote carries one. */
async function convert(wallet: Wallet, review: Review) {
  const conversion = review.conversion
  if (!conversion) {
    throw new Error(NOT_SENT)
  }
  const { quote, flash: payload, request, orderTypedData } = conversion
  for (const action of [quote.actions?.wrap, quote.actions?.approval]) {
    if (action) {
      if (action.tx.from && getAddress(action.tx.from) !== getAddress(review.payer.address)) {
        throw new Error(NOT_SENT)
      }
      const { transaction } = buildFlashActionTransaction(action, review.spend.chainId)
      await sendAndWait(wallet, transaction)
    }
  }
  const permit = findFlashTypedData(quote, payload, 'permitTypedData')
  const permitSignature = permit ? await signTypedData(wallet, permit) : undefined
  const orderSignature = await signTypedData(wallet, orderTypedData)
  const submitted = await flash.submitOrder(
    buildFlashSubmitRequest({
      accountAddress: review.payer.address,
      flashPayload: payload,
      idempotencyKey: quote.id?.length ? quote.id : conversion.orderHash,
      orderSignature,
      ...(permitSignature ? { permitSignature } : {}),
      quote,
      ...(quote.id ? { quoteId: quote.id } : {}),
      ...(typeof flashObject(payload).bridgeQuoteId === 'string' && flashObject(payload).bridgeQuoteId
        ? { bridgeQuoteId: String(flashObject(payload).bridgeQuoteId) }
        : {}),
      quoteRequest: request
    })
  )
  // Conversions follow their Flash order until it ends.
  for (;;) {
    const { order } = await flash.getOrder(review.payer.address, submitted.orderId)
    const status = normalizeFlashStatus(order.status)
    if (isFlashTerminalStatus(status)) {
      if (status !== 'filled') {
        throw new Error(NOT_SENT)
      }
      const delivered = flashObject(order).filledOutputAmount
      return {
        orderId: submitted.orderId,
        delivered: typeof delivered === 'string' && delivered !== '' ? delivered : quote.outputAmount
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
}

/** Checks, then Face ID (the Keychain read raises it), then signing. A failed check or key read sends nothing. */
export async function pay(review: Review) {
  usePayment.setState({ status: { state: 'sending', review } })
  const activity: ActivityRow = {
    id: hexlify(randomBytes(16)),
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
    createdAt: Date.now()
  }
  try {
    const transaction = review.conversion ? undefined : transferTransaction(review)
    if (transaction) {
      checkTransfer(review, transaction)
    } else {
      checkConversion(review)
    }
    const wallet = signer(await readKey(review.payer.address), review.spend.chainId)
    saveActivity(activity)
    void refreshLocal()
    const result = transaction
      ? { delivered: review.amount, hash: await sendAndWait(wallet, transaction) }
      : await convert(wallet, review)
    saveActivity({
      ...activity,
      status: 'sent',
      amount: result.delivered,
      detail: JSON.stringify({ ...JSON.parse(activity.detail), ...result })
    })
    // Paying a person in another currency makes it the one they receive next time.
    const person = listPeople().find(
      (candidate) => candidate.address === review.recipient.address.toLowerCase()
    )
    if (person && person.currency !== review.currency) {
      savePerson({ ...person, currency: review.currency })
    }
    usePayment.setState({
      status: { state: 'sent', review, delivered: result.delivered, activityId: activity.id }
    })
  } catch (error) {
    saveActivity({ ...activity, status: 'failed' })
    usePayment.setState({ status: { state: 'failed', review, message: failureMessage(error) } })
  } finally {
    void refreshLocal()
    void queryClient.invalidateQueries({ queryKey: ['holdings'] })
  }
}
