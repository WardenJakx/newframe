import { create } from 'zustand'

import type { Currency } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import type { Review } from './review.ts'

/** `scanned`: reached from a code, so review says the name is from the address book. */
export type Recipient = {
  address: string
  name?: string
  known: boolean
  nameFromCode?: string
  scanned?: boolean
}

type Draft = {
  recipient?: Recipient
  currency: Currency
  /** The person's network, or null to follow the default and any network where the payer holds the currency. */
  chainId: number | null
  amount: string
  note: string
  payWith?: Holding
  review?: Review
  /** What New person starts with, set by the app only (never from a link). */
  newPerson?: { address: string; name: string }
}

/** The payment being set up, from Who to Review. */
export const useDraft = create<Draft>(() => ({ currency: 'USD', chainId: null, amount: '', note: '' }))

export function startDraft(
  recipient: Recipient,
  currency: Currency,
  chainId: number | null,
  amount = '',
  note = ''
) {
  useDraft.setState({ recipient, currency, chainId, amount, note, payWith: undefined, review: undefined })
}
