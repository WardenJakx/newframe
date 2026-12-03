import { getAddress, isAddress } from 'ethers'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'

import { useActivity, usePeople, useYourCurrency } from '../../data/queries.ts'
import type { Person } from '../../db.ts'
import { shortAddress } from '../../format.ts'
import { startDraft } from '../../pay/draft.ts'
import { Blockie } from '../../ui/Avatar.tsx'
import { Input, TopBar } from '../../ui/Controls.tsx'
import { Row } from '../../ui/List.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

/** Who: name or address in one field. Recents first; a pasted address is the first row. */
export default function Who() {
  const router = useRouter()
  const people = usePeople().data ?? []
  const activity = useActivity().data ?? []
  const yours = useYourCurrency()
  const [query, setQuery] = useState('')
  const typed = query.trim()

  const choose = (address: string, person?: Person) => {
    startDraft(
      person ? { address: person.address, name: person.name, known: true } : { address, known: false },
      person?.currency ?? yours,
      person?.chainId ?? null
    )
    router.push('/send/amount')
  }

  const matches = people.filter(
    (person) =>
      person.name.toLowerCase().includes(typed.toLowerCase()) || person.address.includes(typed.toLowerCase())
  )
  const recent = [...new Set(activity.filter((row) => row.kind === 'sent').map((row) => row.counterparty))]
    .map((address) => people.find((person) => person.address === address))
    .filter((person): person is Person => person !== undefined && matches.includes(person))
    .slice(0, 3)
  const pasted = isAddress(typed) ? getAddress(typed) : undefined
  const pastedPerson = pasted ? people.find((person) => person.address === pasted.toLowerCase()) : undefined

  const personRow = (prefix: string) => (person: Person, index: number) => (
    <Row
      key={person.address}
      divided={index > 0}
      testID={`${prefix}-${person.name}`}
      leading={<Blockie address={person.address} />}
      title={person.name}
      subtitle={shortAddress(person.address)}
      onPress={() => choose(person.address, person)}
    />
  )

  return (
    <Screen>
      <TopBar
        title='Send'
        leading='close'
        onLeading={() => router.back()}
        action='scan'
        actionLabel='Scan'
        onAction={() => router.push('/scan')}
      />
      <Input
        icon='search'
        value={query}
        onChangeText={setQuery}
        placeholder='Name or address'
        accessibilityLabel='Name or address'
        testID='who-input'
      />
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps='handled'>
        {pasted ? (
          <Row
            testID='pay-address'
            leading={<Blockie address={pasted} />}
            title={pastedPerson?.name ?? 'Pay this address'}
            subtitle={shortAddress(pasted)}
            onPress={() => choose(pasted, pastedPerson)}
          />
        ) : null}
        {recent.length > 0 ? (
          <>
            <Text variant='supporting' tone='muted'>
              Recent
            </Text>
            {recent.map(personRow('recent'))}
          </>
        ) : null}
        <Text variant='supporting' tone='muted'>
          People
        </Text>
        {matches.map(personRow('person'))}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({ list: { gap: space[2], paddingBottom: space[13] } })
