import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { currencyInfo } from '../currencies.ts'
import { usePeople, useYourCurrency } from '../data/queries.ts'
import { shortAddress } from '../format.ts'
import { Blockie, CurrencyIcon } from '../ui/Avatar.tsx'
import { Input, TopBar } from '../ui/Controls.tsx'
import { Row } from '../ui/List.tsx'
import { TabBar } from '../ui/TabBar.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'

/** The address book: each row shows the currency that person is paid in. */
export default function People() {
  const router = useRouter()
  const people = usePeople().data ?? []
  const yours = useYourCurrency()
  const [query, setQuery] = useState('')
  const shown = people.filter((person) => person.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <SafeAreaView style={styles.fill} edges={['top']}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps='handled'>
        <TopBar
          title='People'
          action='plus'
          actionLabel='New person'
          onAction={() => router.push('/person/new')}
        />
        <Input
          icon='search'
          value={query}
          onChangeText={setQuery}
          placeholder='Search'
          accessibilityLabel='Search'
        />
        {shown.map((person) => {
          const currency = person.currency ?? yours
          return (
            <Row
              key={person.address}
              testID={`person-${person.name}`}
              leading={<Blockie address={person.address} />}
              title={person.name}
              subtitle={shortAddress(person.address)}
              trailing={
                <>
                  <CurrencyIcon currency={currency} avatar='avatar-small' />
                  <Text variant='supporting'>{currencyInfo[currency].name}</Text>
                </>
              }
              onPress={() => router.push(`/person/${person.address}`)}
            />
          )
        })}
      </ScrollView>
      <TabBar active='people' />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 }, body: { paddingHorizontal: space[10], gap: space[4] } })
