import { flashObject } from '@newframe/flash/execution'
import { useRouter } from 'expo-router'

import type { ActivityRow, Person } from '../db.ts'
import { formatMoney, relativeDay, shortAddress } from '../format.ts'
import { REASONS, UNCONFIRMED, type Reason } from '../pay/run.ts'
import { Blockie } from './Avatar.tsx'
import { Row } from './List.tsx'

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

/** A name for an address: a person's, or one of this phone's own accounts (`own`). */
type Name = Pick<Person, 'address' | 'name'> & { own?: boolean }

const named = (row: ActivityRow, names: Name[]) =>
  names.find((name) => name.address === row.counterparty.toLowerCase())

function activityName(row: ActivityRow, names: Name[]) {
  if (!row.counterparty) {
    return 'Someone'
  }
  return named(row, names)?.name ?? shortAddress(row.counterparty)
}

const tones = { sent: 'muted', sending: 'accent', failed: 'warning' } as const

/**
 * Payments only: sent and received. Approvals and contract calls never appear as rows. A sent row shows what arrived;
 * a short one and one not sent say why. `when` names the day, or nothing under a header that already does.
 */
export function ActivityRows({
  rows,
  names,
  when = (row) => relativeDay(row.createdAt)
}: {
  rows: ActivityRow[]
  /** Who an address is: people and this phone's own accounts. */
  names: Name[]
  when?: (row: ActivityRow) => string | undefined
}) {
  const router = useRouter()
  return rows.map((row, index) => {
    const name = activityName(row, names)
    const detail = flashObject(safeJson(row.detail))
    const delivered = typeof detail.delivered === 'string' ? detail.delivered : row.amount
    const amount = formatMoney(Number(delivered), row.currency)
    let subtitle = [row.note, when(row)].filter(Boolean).join(' · ')
    let tone: 'muted' | 'accent' | 'warning' = tones[row.status]
    if (row.status === 'sending') {
      const unconfirmed = UNCONFIRMED[detail.unconfirmed as keyof typeof UNCONFIRMED] as string | undefined
      subtitle = unconfirmed ? `Sending · ${unconfirmed}` : 'Sending'
    } else if (row.status === 'failed') {
      const reason = REASONS[detail.reason as Reason] as string | undefined
      subtitle = reason ? `Not sent · ${reason}` : 'Not sent'
    } else if (detail.short === true) {
      subtitle = `Less than the ${formatMoney(Number(row.amount), row.currency)} sent`
      tone = 'warning'
    }
    return (
      <Row
        key={row.id}
        divided={index > 0}
        testID={`activity-${row.kind}`}
        leading={row.counterparty ? <Blockie address={row.counterparty} /> : undefined}
        title={name}
        subtitle={subtitle}
        subtitleTone={tone}
        value={row.kind === 'received' ? `+${amount}` : amount}
        valueTone={row.kind === 'received' ? 'accent' : 'primary'}
        // A person opens their page; one of this phone's own accounts is no one to add or edit.
        onPress={
          row.counterparty && !named(row, names)?.own
            ? () => router.push(`/person/${row.counterparty.toLowerCase()}`)
            : undefined
        }
      />
    )
  })
}
