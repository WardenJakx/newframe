import { useRouter } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'

import { useAccountActivity, useNames } from '../data/queries.ts'
import { useCatchingUp } from '../data/received.ts'
import { relativeDay } from '../format.ts'
import { ActivityRows } from '../ui/ActivityList.tsx'
import { TopBar } from '../ui/Controls.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'

function group(time: number, now = new Date()) {
  const date = new Date(time)
  if (date.toDateString() === now.toDateString()) {
    return 'Today'
  }
  return date.toLocaleDateString('en-US', {
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' })
  })
}

/** The selected account's payments only, from the day of import. */
export default function Activity() {
  const router = useRouter()
  const rows = useAccountActivity()
  const names = useNames()
  const catchingUp = useCatchingUp((state) => state.behind.length > 0)
  const groups = [...new Set(rows.map((row) => group(row.createdAt)))]
  return (
    <Screen>
      <TopBar title='Activity' leading='back' onLeading={() => router.back()} />
      <ScrollView contentContainerStyle={styles.list}>
        {catchingUp ? (
          <Text variant='supporting' tone='secondary' testID='catching-up'>
            Catching up on payments received while you were away…
          </Text>
        ) : null}
        {groups.map((name) => (
          <View key={name}>
            <Text variant='supporting' tone='muted'>
              {name}
            </Text>
            <ActivityRows
              rows={rows.filter((row) => group(row.createdAt) === name)}
              names={names}
              when={(row) => (name === 'Today' ? undefined : relativeDay(row.createdAt))}
            />
          </View>
        ))}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({ list: { gap: space[8], paddingBottom: space[13] } })
