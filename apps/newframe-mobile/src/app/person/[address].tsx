import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { payableAddress } from '../../address.ts'
import { currencyInfo } from '../../currencies.ts'
import { refreshLocal, useActivity, usePeople, useYourCurrency } from '../../data/queries.ts'
import { removePerson } from '../../db.ts'
import { formatMoney, relativeDay, shortAddress } from '../../format.ts'
import { startDraft, useDraft } from '../../pay/draft.ts'
import { Blockie, CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Pill, TopBar } from '../../ui/Controls.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Card, Row } from '../../ui/List.tsx'
import { Sheet } from '../../ui/Sheet.tsx'
import { Text } from '../../ui/Text.tsx'
import { color, radius, space } from '../../ui/theme.ts'

/**
 * A person, or any address from Activity: their currency under the address, and the history as a conversation of
 * what was actually sent and received. Notes stay on this phone.
 */
export default function PersonPage() {
  const router = useRouter()
  const { address } = useLocalSearchParams<{ address: string }>()
  const person = (usePeople().data ?? []).find((candidate) => candidate.address === address.toLowerCase())
  const yours = useYourCurrency()
  const [menu, setMenu] = useState(false)
  const history = (useActivity().data ?? [])
    .filter((row) => row.counterparty === address.toLowerCase() && row.status === 'sent')
    .reverse()
  const currency = person?.currency ?? yours
  const edit = (name: string) => {
    useDraft.setState({ newPerson: { address: payableAddress(address) ?? address, name } })
    router.push('/person/new')
  }

  return (
    <SafeAreaView style={styles.fill}>
      <ScrollView contentContainerStyle={styles.body}>
        <TopBar
          leading='back'
          onLeading={() => router.back()}
          action={person ? 'menu' : undefined}
          actionLabel='More'
          onAction={() => setMenu(true)}
        />
        <View style={styles.head}>
          <Blockie address={address} avatar='avatar-hero' />
          <Text variant='heading'>{person?.name ?? 'Not in People'}</Text>
          <Text variant='code' tone='secondary'>
            {shortAddress(address)}
          </Text>
          {person ? (
            <Pill
              testID='person-receives'
              label={`Receives ${currencyInfo[currency].name}`}
              leading={<CurrencyIcon currency={currency} avatar='avatar-small' />}
              caret
              onPress={() =>
                router.push({ pathname: '/person/currency', params: { address: person.address } })
              }
            />
          ) : (
            <Pill label='Save to People' onPress={() => edit('')} />
          )}
        </View>
        {person ? (
          <View style={styles.buttons}>
            <View style={styles.button}>
              <Button
                label='Send'
                icon={<Icon name='up' tone='text-inverse' />}
                onPress={() => {
                  startDraft(
                    { address: person.address, name: person.name, known: true },
                    currency,
                    person.chainId
                  )
                  router.push('/send/amount')
                }}
              />
            </View>
            <View style={styles.button}>
              <Button
                label='Request'
                appearance='subtle'
                icon={<Icon name='down' />}
                onPress={() => router.push({ pathname: '/request', params: { currency } })}
              />
            </View>
          </View>
        ) : null}
        {history.map((row) => (
          <View
            key={row.id}
            style={[styles.bubble, row.kind === 'sent' && styles.mine]}
            testID={`history-${row.kind}`}
          >
            <Text variant='numeric'>{formatMoney(Number(row.amount), row.currency)}</Text>
            <Text variant='caption' tone='secondary'>
              {[row.note, relativeDay(row.createdAt)].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ))}
      </ScrollView>
      {menu && person ? (
        <Sheet overlay onClose={() => setMenu(false)}>
          <Card raised>
            <Row
              title='Rename'
              onPress={() => {
                setMenu(false)
                edit(person.name)
              }}
            />
            <Row
              divided
              title='Remove from People'
              onPress={() => {
                removePerson(person.address)
                void refreshLocal()
                setMenu(false)
                router.back()
              }}
            />
          </Card>
        </Sheet>
      ) : null}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color['bg-primary'] },
  body: { paddingHorizontal: space[10], gap: space[8] },
  head: { alignItems: 'center', gap: space[3] },
  buttons: { flexDirection: 'row', gap: space[5] },
  button: { flex: 1 },
  bubble: {
    alignSelf: 'flex-start',
    padding: space[7],
    borderRadius: radius.card,
    backgroundColor: color['bg-card'],
    gap: space[1]
  },
  mine: { alignSelf: 'flex-end', backgroundColor: color['action-primary-subtle'] }
})
