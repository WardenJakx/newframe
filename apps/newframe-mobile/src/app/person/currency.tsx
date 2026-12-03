import { useLocalSearchParams, useRouter } from 'expo-router'

import { usePeople, useHoldings, useSelectedAccount, refreshLocal } from '../../data/queries.ts'
import { savePerson } from '../../db.ts'
import { ReceiveCurrencySheet } from '../../ui/CurrencySheet.tsx'

/** The same sheet as when sending. The next payment to this person starts in what is picked here. */
export default function PersonCurrency() {
  const router = useRouter()
  const { address } = useLocalSearchParams<{ address: string }>()
  const person = (usePeople().data ?? []).find((candidate) => candidate.address === address.toLowerCase())
  const holdings = useHoldings(useSelectedAccount()?.address).data ?? []
  if (!person) {
    return null
  }
  return (
    <ReceiveCurrencySheet
      title={`${person.name} receives`}
      holdings={holdings}
      chainId={person.chainId}
      selected={person.currency}
      onPick={(currency) => {
        savePerson({ ...person, currency })
        void refreshLocal()
        router.back()
      }}
      onNetwork={(chainId) => {
        savePerson({ ...person, chainId })
        void refreshLocal()
      }}
    />
  )
}
