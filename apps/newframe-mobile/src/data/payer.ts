import { flashObject } from '@newframe/flash/execution'

import type { ActivityRow } from '../db.ts'

/** The transaction that filled an order, as Flash reports it; none when it names none. */
export function fillTransaction(order: unknown) {
  const hash = flashObject(order).fillTransactionHash
  return typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash) ? hash.toLowerCase() : undefined
}

/** A token transfer to one of this phone's accounts, as its log reads. */
export type Transfer = {
  from: string
  to: string
  currency: string
  chainId: number
  transactionHash: string
}

/**
 * Who paid a transfer. A conversion is delivered by Flash's order contract, not by the payer: it was one of this
 * phone's accounts only when that account's sent payment to the receiver was filled by this very transaction (the fill
 * Flash reported for its order). Otherwise the phone does not know who paid, and names no one.
 */
export function payerOf(transfer: Transfer, orderContract: string | undefined, rows: ActivityRow[]) {
  if (!orderContract || transfer.from.toLowerCase() !== orderContract.toLowerCase()) {
    return transfer.from
  }
  const ours = rows.find((row) => {
    if (
      row.kind !== 'sent' ||
      row.status !== 'sent' ||
      row.chainId !== transfer.chainId ||
      row.currency !== transfer.currency ||
      row.counterparty.toLowerCase() !== transfer.to.toLowerCase()
    ) {
      return false
    }
    try {
      return flashObject(JSON.parse(row.detail)).fillTx === transfer.transactionHash.toLowerCase()
    } catch {
      return false
    }
  })
  return ours?.account ?? ''
}
