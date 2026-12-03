import { useLocalSearchParams, useRouter } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'

import { currencyInfo } from '../../currencies.ts'
import { useActivity, usePeople, useYourCurrency } from '../../data/queries.ts'
import { formatMoney, relativeDay, shortAddress } from '../../format.ts'
import { startDraft } from '../../pay/draft.ts'
import { Blockie, CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Pill, TopBar } from '../../ui/Controls.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Text } from '../../ui/Text.tsx'
import { color, radius, space } from '../../ui/theme.ts'

/** A person: their currency under the address, and the history as a conversation. Notes stay on this phone. */
export default function PersonPage() {
  const router = useRouter()
  const { address } = useLocalSearchParams<{ address: string }>()
  const person = (usePeople().data ?? []).find((candidate) => candidate.address === address.toLowerCase())
  const yours = useYourCurrency()
  const history = (useActivity().data ?? [])
    .filter((row) => row.counterparty === address.toLowerCase())
    .reverse()
  if (!person) {
    return null
  }
  const currency = person.currency ?? yours
  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.body}>
      <TopBar leading='back' onLeading={() => router.back()} />
      <View style={styles.head}>
        <Blockie address={person.address} avatar='avatar-hero' />
        <Text variant='heading'>{person.name}</Text>
        <Text variant='code' tone='secondary'>
          {shortAddress(person.address)}
        </Text>
        <Pill
          testID='person-receives'
          label={`Receives ${currencyInfo[currency].name}`}
          leading={<CurrencyIcon currency={currency} avatar='avatar-small' />}
          caret
          onPress={() => router.push({ pathname: '/person/currency', params: { address: person.address } })}
        />
      </View>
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
            onPress={() => router.push('/request')}
          />
        </View>
      </View>
      {history.map((row) => (
        <View key={row.id} style={[styles.bubble, row.kind === 'sent' && styles.mine]}>
          <Text variant='numeric'>{formatMoney(Number(row.amount), row.currency)}</Text>
          <Text variant='caption' tone='secondary'>
            {[row.note, relativeDay(row.createdAt)].filter(Boolean).join(' · ')}
          </Text>
        </View>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { paddingHorizontal: space[10], paddingTop: space[13], gap: space[8] },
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
