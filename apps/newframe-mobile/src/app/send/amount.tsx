import { useRouter } from 'expo-router'
import { useState } from 'react'

import { parseAmount } from '../../address.ts'
import { currencyInfo } from '../../currencies.ts'
import { usePriced, useSideValue } from '../../data/money.ts'
import { canSend, useHoldings, useSelectedAccount } from '../../data/queries.ts'
import { formatMoney, groupTyped, shortAddress } from '../../format.ts'
import { useDraft } from '../../pay/draft.ts'
import { heldAmount, heldBalance } from '../../pay/plan.ts'
import { transferReview } from '../../pay/review.ts'
import { AmountEntry } from '../../ui/AmountEntry.tsx'
import { Blockie, CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Pill, TopBar } from '../../ui/Controls.tsx'
import { editAmount } from '../../ui/Keypad.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'

/** How much: the typed number is what the other person receives, in the currency being sent. */
export default function HowMuch() {
  const router = useRouter()
  const draft = useDraft()
  const account = useSelectedAccount()
  const holdingsQuery = useHoldings(account?.address)
  const holdings = holdingsQuery.data ?? []
  // Nothing is decided before the balances are in: held or not changes the next step.
  const loading = holdingsQuery.data === undefined
  const side = useSideValue()
  // What is being paid is priced, for the value under the amount and the first quote of a conversion.
  usePriced([draft.currency])
  const info = currencyInfo[draft.currency]
  const [noting, setNoting] = useState(false)
  const recipient = draft.recipient
  if (!recipient || !account) {
    return null
  }

  const amount = Number(draft.amount || '0')
  const held = heldAmount(holdings, draft.currency)
  const usd = side.toUsd(amount, draft.currency)
  const about = `About ${usd === undefined ? '—' : side.format(usd)}`
  const holding = amount > 0 ? heldBalance(holdings, draft.currency, draft.amount, draft.chainId) : undefined
  let line = `${about} · you hold no ${info.noun}`
  if (held > 0) {
    // The value in Your currency sits under the amount whenever the two differ.
    line =
      draft.currency === side.currency
        ? `You have ${formatMoney(held, draft.currency)}`
        : `${about} · you have ${formatMoney(held, draft.currency)}`
  }
  if (!canSend(account)) {
    line = 'This account can only receive. Choose another in Accounts.'
  } else if (loading) {
    line = 'Loading your balances…'
  }

  const next = () => {
    // `20.` is 20 from here on: the draft, the review and the payment all hold the settled amount.
    const settled = parseAmount(draft.amount) ?? '0'
    useDraft.setState({ amount: settled })
    const base = {
      payer: { address: account.address, name: account.name },
      recipient,
      currency: draft.currency,
      amount: settled,
      note: draft.note
    }
    if (holding) {
      useDraft.setState({ review: transferReview(base, holding), payWith: undefined })
      router.push('/send/review')
    } else {
      router.push('/send/pay-with')
    }
  }

  return (
    <Screen
      footer={
        noting ? undefined : (
          <Button
            label={holding || amount === 0 ? 'Review' : 'Next: pay with'}
            onPress={next}
            // Not for an account that only receives, and not before the balances are in.
            disabled={amount === 0 || !canSend(account) || loading}
            testID='amount-next'
          />
        )
      }
    >
      <TopBar
        leading='back'
        onLeading={() => router.back()}
        center={
          <Pill
            label={`To ${recipient.name ?? shortAddress(recipient.address)}`}
            leading={<Blockie address={recipient.address} avatar='avatar-small' />}
          />
        }
      />
      <AmountEntry
        amount={
          <>
            <Text
              variant='amount'
              testID='typed-amount'
            >{`${info.sign}${groupTyped(draft.amount || '0')}${info.suffix}`}</Text>
            <Pill
              testID='send-currency'
              label={info.name}
              leading={<CurrencyIcon currency={draft.currency} avatar='avatar-small' />}
              caret
              onPress={() => router.push('/send/currency')}
            />
            <Text variant='supporting' tone='secondary'>
              {line}
            </Text>
          </>
        }
        note={draft.note}
        onNote={(note) => useDraft.setState({ note })}
        onKey={(key) => useDraft.setState({ amount: editAmount(draft.amount, key, info.places) })}
        noting={noting}
        onNoting={setNoting}
      />
    </Screen>
  )
}
