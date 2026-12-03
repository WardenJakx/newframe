import { useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { canSend, useHoldings, usePeople, useSelectedAccount, useYourCurrency } from '../data/queries.ts'
import { transferReview } from '../pay/build.ts'
import { startDraft, useDraft } from '../pay/draft.ts'
import { heldBalance } from '../pay/plan.ts'
import { readScan } from '../scan.ts'
import { IconButton, Pill } from '../ui/Controls.tsx'
import { Scanner } from '../ui/Scanner.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'
import { Viewfinder } from '../ui/Viewfinder.tsx'

/** One scanner for addresses, requests and the desktop import. */
export default function Scan() {
  const router = useRouter()
  const people = usePeople().data ?? []
  const account = useSelectedAccount()
  const holdings = useHoldings(account?.address).data ?? []
  const yours = useYourCurrency()
  const [message, setMessage] = useState('Point at a Newframe or wallet code')
  const handled = useRef(false)

  const onScan = (text: string) => {
    if (handled.current) {
      return
    }
    const scanned = readScan(text)
    if (scanned.kind === 'import') {
      handled.current = true
      router.replace('/import/scan')
      return
    }
    if (scanned.kind === 'unknown' || !account || !canSend(account)) {
      setMessage('This code cannot be paid from here.')
      return
    }
    handled.current = true
    const { code } = scanned
    const person = people.find((candidate) => candidate.address === code.recipient.toLowerCase())
    // A name from a code is never trusted: the address book's name wins, and a code's name is labelled unchecked.
    const recipient = person
      ? { address: person.address, name: person.name, known: true }
      : { address: code.recipient, known: false, ...(code.name ? { nameFromCode: code.name } : {}) }
    const currency = code.amount || code.currency !== 'USD' ? code.currency : (person?.currency ?? yours)
    startDraft(
      recipient,
      currency,
      code.network ?? person?.chainId ?? null,
      code.amount ?? '',
      code.note ?? ''
    )
    const draft = useDraft.getState()
    const holding = code.amount ? heldBalance(holdings, currency, code.amount, draft.chainId) : undefined
    if (code.amount && holding) {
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
      router.replace('/send/amount')
      router.push('/send/review')
    } else {
      router.replace(code.amount ? '/send/pay-with' : '/send/amount')
    }
  }

  return (
    <View style={styles.fill}>
      <Scanner onScan={onScan} />
      <SafeAreaView style={styles.content}>
        <IconButton icon='close' label='Close' onPress={() => router.back()} />
        <View style={styles.middle}>
          <Viewfinder />
          <Text variant='label' style={styles.center} testID='scan-message'>
            {message}
          </Text>
        </View>
        <Pill label='My code' onPress={() => router.replace('/receive')} />
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flex: 1, paddingHorizontal: space[10], paddingBottom: space[8] },
  middle: { flex: 1, justifyContent: 'center', gap: space[11] },
  center: { textAlign: 'center' }
})
