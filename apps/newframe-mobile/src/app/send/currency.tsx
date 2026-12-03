import { useRouter } from 'expo-router'

import { useHoldings, useSelectedAccount } from '../../data/queries.ts'
import { useDraft } from '../../pay/draft.ts'
import { ReceiveCurrencySheet } from '../../ui/CurrencySheet.tsx'

export default function SendCurrency() {
  const router = useRouter()
  const draft = useDraft()
  const holdings = useHoldings(useSelectedAccount()?.address).data ?? []
  return (
    <ReceiveCurrencySheet
      title={`${draft.recipient?.name ?? 'They'} receive${draft.recipient?.name ? 's' : ''}`}
      holdings={holdings}
      chainId={draft.chainId}
      selected={draft.currency}
      onPick={(currency) => {
        useDraft.setState({ currency, amount: '' })
        router.back()
      }}
      onNetwork={(chainId) => useDraft.setState({ chainId })}
    />
  )
}
