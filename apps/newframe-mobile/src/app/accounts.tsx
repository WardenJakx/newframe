import { useQueries } from '@tanstack/react-query'
import { useRouter } from 'expo-router'

import { loadHoldings } from '../data/flash.ts'
import { totalOf, useSideValue } from '../data/money.ts'
import { refreshLocal, useAccounts, useSelectedAccount } from '../data/queries.ts'
import { setSetting } from '../db.ts'
import { formatMoney } from '../format.ts'
import { capability } from '../import/importer.ts'
import { Blockie } from '../ui/Avatar.tsx'
import { Button } from '../ui/Button.tsx'
import { Icon } from '../ui/Icon.tsx'
import { Card, Row } from '../ui/List.tsx'
import { Sheet } from '../ui/Sheet.tsx'
import { Text } from '../ui/Text.tsx'

/** One account pays at a time. */
export default function Accounts() {
  const router = useRouter()
  const accounts = useAccounts().data ?? []
  const selected = useSelectedAccount()
  const side = useSideValue()
  const totals = useQueries({
    queries: accounts.map((account) => ({
      queryKey: ['holdings', account.address],
      queryFn: () => loadHoldings(account.address)
    }))
  })
  return (
    <Sheet>
      <Text variant='control'>Accounts</Text>
      <Card raised>
        {accounts.map((account, index) => {
          const total = totalOf(side, totals[index].data)
          const value = total === undefined ? '—' : formatMoney(total, side.currency)
          return (
            <Row
              key={account.address}
              divided={index > 0}
              leading={<Blockie address={account.address} />}
              title={account.name}
              subtitle={capability(account.type)}
              value={account.address === selected?.address ? undefined : value}
              trailing={
                account.address === selected?.address ? (
                  <Icon name='check' tone='action-primary' />
                ) : undefined
              }
              onPress={() => {
                // A receive-only account can be chosen to show its code and balance; Send refuses it.
                setSetting('account', account.address)
                void refreshLocal()
                router.back()
              }}
            />
          )
        })}
      </Card>
      <Button
        label='Import from Newframe'
        appearance='subtle'
        icon={<Icon name='scan' />}
        onPress={() => router.push('/import/scan')}
      />
    </Sheet>
  )
}
