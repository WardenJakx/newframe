import { FlashApiError, flashApiKey, flashWebSocketUrl } from '@newframe/flash/api'
import { FlashOrderStream, type FlashWebSocket } from '@newframe/flash/websocket'
import { useQuery } from '@tanstack/react-query'
import { Wallet, hexlify, keccak256, randomBytes } from 'ethers'
import { create } from 'zustand'

import { flashUrl } from '../config.ts'
import { flash, flashRuntime } from '../data/flash.ts'
import { nodeProvider } from '../data/node.ts'
import { queryClient, refreshLocal } from '../data/queries.ts'
import { getSetting, listActivity, listPeople, saveActivity, savePerson, type ActivityRow } from '../db.ts'
import { readKey } from '../keys/keychain.ts'
import type { Review } from './review.ts'
import { NOT_SENT, reconcile, runPayment, type Outcome, type PaymentPorts, type PlacedOrder } from './run.ts'
import type { signableTypedData } from './typedData.ts'

type PaymentStatus = { review: Review } & (Outcome | { state: 'started' })

/** The payment in flight. It finishes in the background if the person leaves the screen. */
export const usePayment = create<{ status?: PaymentStatus }>(() => ({}))

const providers = new Map<number, ReturnType<typeof nodeProvider>>()
function provider(chainId: number) {
  let existing = providers.get(chainId)
  if (!existing) {
    existing = nodeProvider(chainId)
    providers.set(chainId, existing)
  }
  return existing
}

/**
 * Conversions follow their order on Flash's order stream over the platform WebSocket, as the desktop does; a slow
 * poll is the fallback. One stream per payer, open while someone is waiting on it.
 */
const streams = new Map<string, { stream: FlashOrderStream; waiters: Set<() => void> }>()

function orderChanged(payer: string) {
  let entry = streams.get(payer)
  if (!entry) {
    const waiters = new Set<() => void>()
    const stream = new FlashOrderStream({
      apiKey: flashApiKey(),
      // React Native's WebSocket is the WHATWG one; its typings differ from the DOM's.
      createSocket: (url) => new WebSocket(url) as unknown as FlashWebSocket,
      funderAddress: payer,
      url: flashWebSocketUrl(flashRuntime, flashUrl),
      onOrders: (type) => {
        if (type === 'update') {
          waiters.forEach((wake) => wake())
        }
      }
    })
    entry = { stream, waiters }
    streams.set(payer, entry)
    stream.start()
  }
  const { stream, waiters } = entry
  return new Promise<void>((resolve) => {
    const wake = () => {
      clearTimeout(timer)
      waiters.delete(wake)
      if (waiters.size === 0) {
        stream.stop()
        streams.delete(payer)
      }
      resolve()
    }
    const timer = setTimeout(wake, 5_000)
    waiters.add(wake)
  })
}

const readDetail = (row: ActivityRow): Record<string, unknown> => {
  try {
    return JSON.parse(row.detail) as Record<string, unknown>
  } catch {
    return {}
  }
}
const otherRows = (exceptRow: string) =>
  listActivity()
    .filter((row) => row.id !== exceptRow)
    .map((row) => ({ row, detail: readDetail(row) }))

const livePorts: PaymentPorts = {
  readKey,
  async signTransaction(key, chainId, transaction) {
    const wallet = new Wallet(key, provider(chainId))
    // Nonce, gas and fees come from the node: a node that does not answer is not a signing failure.
    const prepare = <T>(work: Promise<T>) =>
      work.catch((error: unknown) => {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { stage: 'prepare' })
      })
    const populated = await prepare(wallet.populateTransaction(transaction))
    const fee = BigInt(populated.gasLimit ?? 0n) * BigInt(populated.maxFeePerGas ?? populated.gasPrice ?? 0n)
    if ((await prepare(provider(chainId).getBalance(wallet.address))) < fee + BigInt(populated.value ?? 0n)) {
      throw Object.assign(new Error('Not enough ether for the network fee'), {
        code: 'INSUFFICIENT_FUNDS'
      })
    }
    const raw = await wallet.signTransaction(populated)
    return {
      raw,
      hash: keccak256(raw),
      nonce: Number(populated.nonce),
      from: wallet.address
    }
  },
  async broadcast(raw, chainId) {
    await provider(chainId).broadcastTransaction(raw)
  },
  async receipt(hash, chainId) {
    const receipt = await provider(chainId).getTransactionReceipt(hash)
    return receipt ? { status: receipt.status ?? 0 } : null
  },
  minedNonce: (address, chainId) => provider(chainId).getTransactionCount(address, 'latest'),
  async transaction(hash, chainId) {
    const known = await provider(chainId).getTransaction(hash)
    return known ? { blockNumber: known.blockNumber } : null
  },
  async signTypedData(key, typedData) {
    const { domain, types, message } = typedData as ReturnType<typeof signableTypedData>
    return new Wallet(key).signTypedData(domain, types, message)
  },
  submitOrder: (request) => flash.submitOrder(request),
  async orders(payer, pageToken) {
    const page = await flash.listOrders(payer, { pageSize: 50, ...(pageToken ? { pageToken } : {}) })
    const next =
      'nextPageToken' in page && typeof page.nextPageToken === 'string' ? page.nextPageToken : undefined
    return { orders: page.orders, ...(next ? { next } : {}) }
  },
  async order(payer, orderId) {
    try {
      return (await flash.getOrder(payer, orderId)).order
    } catch (error) {
      if (error instanceof FlashApiError && error.status === 404) {
        return null
      }
      throw error
    }
  },
  takenOrderIds: (exceptRow) =>
    otherRows(exceptRow).flatMap(({ detail }) =>
      typeof detail.orderId === 'string' ? [detail.orderId] : []
    ),
  searchingOrders: (exceptRow) =>
    otherRows(exceptRow).flatMap(({ row, detail }) =>
      row.status === 'sending' &&
      detail.orderId === undefined &&
      detail.order &&
      typeof detail.order === 'object'
        ? [detail.order as PlacedOrder]
        : []
    ),
  claimOrder(rowId, orderId) {
    const row = listActivity().find((candidate) => candidate.id === rowId)
    if (row) {
      saveActivity({ ...row, detail: JSON.stringify({ ...readDetail(row), orderId }) })
    }
  },
  orderChanged: (payer) => orderChanged(payer),
  record: (row) => {
    saveActivity(row)
    void refreshLocal()
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now()
}

let inFlight = false
/** The row of the payment this app is following right now; reconcile leaves it to the runner. */
let following: string | undefined

/** One payment at a time: a second Pay while one is in flight does nothing. It always ends in a final state. */
export async function pay(review: Review) {
  if (inFlight) {
    return
  }
  inFlight = true
  following = hexlify(randomBytes(16))
  usePayment.setState({ status: { review, state: 'started' } })
  let outcome: Outcome = { state: 'failed', message: NOT_SENT }
  try {
    outcome = await runPayment(review, livePorts, following)
    if (outcome.state === 'sent' || outcome.state === 'short') {
      // Paying a person in another currency makes it the one they receive next time; Your currency pins nothing.
      const person = listPeople().find(
        (candidate) => candidate.address === review.recipient.address.toLowerCase()
      )
      if (person && review.currency !== (person.currency ?? getSetting('currency') ?? 'USD')) {
        savePerson({ ...person, currency: review.currency })
      }
    }
  } catch {
    // runPayment settles every path itself; this keeps the screen from waiting on anything else.
  } finally {
    usePayment.setState({ status: { review, ...outcome } })
    inFlight = false
    following = undefined
    void refreshLocal()
    void queryClient.invalidateQueries({ queryKey: ['holdings'] })
  }
}

/** Every Sending row is followed to its end when the app starts or comes back to the front. */
export function useReconcileSending() {
  useQuery({
    queryKey: ['reconcile'],
    refetchInterval: 15_000,
    queryFn: async () => {
      const rows = listActivity().filter((row) => row.status === 'sending' && row.id !== following)
      for (const row of rows) {
        const updated = await reconcile(row, livePorts)
        if (updated) {
          saveActivity(updated)
        }
      }
      if (rows.length > 0) {
        await refreshLocal()
      }
      return rows.length
    }
  })
}
