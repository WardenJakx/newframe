import type { RequestCode } from '@newframe/schema/requestCode'
import { useRouter } from 'expo-router'

import { canSend, useHoldings, usePeople, useSelectedAccount, useYourCurrency } from '../data/queries.ts'
import { startDraft, useDraft } from './draft.ts'
import { heldBalance } from './plan.ts'
import { transferReview } from './review.ts'

/**
 * A scanned, pasted or opened request code starts a payment. The address book's name wins over the code's; a code's
 * own name is kept only as unchecked.
 */
export function useOpenCode() {
  const router = useRouter()
  const people = usePeople().data ?? []
  const account = useSelectedAccount()
  const holdings = useHoldings(account?.address).data ?? []
  const yours = useYourCurrency()
  return (code: RequestCode, replace: boolean) => {
    if (!account || !canSend(account)) {
      return 'This account can only receive.'
    }
    const person = people.find((candidate) => candidate.address === code.recipient.toLowerCase())
    const recipient = person
      ? { address: person.address, name: person.name, known: true, scanned: true }
      : { address: code.recipient, known: false, ...(code.name ? { nameFromCode: code.name } : {}) }
    const currency = code.amount || code.currency !== 'USD' ? code.currency : (person?.currency ?? yours)
    startDraft(
      recipient,
      currency,
      code.network ?? person?.chainId ?? null,
      code.amount ?? '',
      code.note ?? ''
    )
    const go = (path: '/send/amount' | '/send/pay-with') =>
      replace ? router.replace(path) : router.push(path)
    const holding = code.amount
      ? heldBalance(holdings, currency, code.amount, useDraft.getState().chainId)
      : undefined
    go('/send/amount')
    if (code.amount && holding) {
      const draft = useDraft.getState()
      useDraft.setState({
        review: transferReview(
          {
            payer: { address: account.address, name: account.name },
            recipient,
            currency,
            amount: code.amount,
            note: draft.note
          },
          holding
        )
      })
      router.push('/send/review')
    } else if (code.amount) {
      router.push('/send/pay-with')
    }
    return undefined
  }
}
