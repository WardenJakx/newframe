import { useRouter } from 'expo-router'

import type { ActivityRow, Person } from '../db.ts'
import { formatMoney, relativeDay, shortAddress } from '../format.ts'
import { Blockie } from './Avatar.tsx'
import { Row } from './List.tsx'

function activityName(row: ActivityRow, people: Person[]) {
  if (!row.counterparty) {
    return 'Someone'
  }
  return (
    people.find((person) => person.address === row.counterparty.toLowerCase())?.name ??
    shortAddress(row.counterparty)
  )
}

const tones = { sent: 'muted', sending: 'accent', failed: 'warning' } as const

/** Payments only: sent and received. Approvals and contract calls never appear as rows. */
export function ActivityRows({ rows, people }: { rows: ActivityRow[]; people: Person[] }) {
  const router = useRouter()
  return rows.map((row, index) => {
    const name = activityName(row, people)
    const amount = formatMoney(Number(row.amount), row.currency)
    const when = relativeDay(row.createdAt)
    let subtitle = row.note ? `${row.note} · ${when}` : when
    if (row.status === 'sending') {
      subtitle = 'Sending'
    } else if (row.status === 'failed') {
      subtitle = 'Not sent'
    }
    return (
      <Row
        key={row.id}
        divided={index > 0}
        testID={`activity-${row.kind}`}
        leading={row.counterparty ? <Blockie address={row.counterparty} /> : undefined}
        title={name}
        subtitle={subtitle}
        subtitleTone={tones[row.status]}
        value={row.kind === 'received' ? `+${amount}` : amount}
        valueTone={row.kind === 'received' ? 'accent' : 'primary'}
        onPress={
          row.counterparty ? () => router.push(`/person/${row.counterparty.toLowerCase()}`) : undefined
        }
      />
    )
  })
}
