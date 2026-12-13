import { useRouter } from 'expo-router'

import { refreshLocal, useYourCurrency } from '../data/queries.ts'
import { setSetting } from '../db.ts'
import { YourCurrencySheet } from '../ui/CurrencySheet.tsx'

export default function YourCurrency() {
  const router = useRouter()
  return (
    <YourCurrencySheet
      selected={useYourCurrency()}
      onPick={(currency) => {
        setSetting('currency', currency)
        void refreshLocal()
        router.back()
      }}
    />
  )
}
