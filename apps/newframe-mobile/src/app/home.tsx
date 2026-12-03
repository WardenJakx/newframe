import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { currencyInfo } from '../currencies.ts'
import { useSideValue } from '../data/money.ts'
import { useActivity, useHoldings, usePeople, useSelectedAccount } from '../data/queries.ts'
import { ActivityRows } from '../ui/ActivityList.tsx'
import { Amount } from '../ui/Amount.tsx'
import { Blockie, CurrencyIcon } from '../ui/Avatar.tsx'
import { Button } from '../ui/Button.tsx'
import { IconButton, Pill } from '../ui/Controls.tsx'
import { Icon } from '../ui/Icon.tsx'
import { TabBar } from '../ui/TabBar.tsx'
import { Text } from '../ui/Text.tsx'
import { size, space } from '../ui/theme.ts'

export default function Home() {
  const router = useRouter()
  const account = useSelectedAccount()
  const holdings = useHoldings(account?.address)
  // Only a pull shows the spinner; a refresh in the background never moves Home down.
  const [pulling, setPulling] = useState(false)
  const people = usePeople().data ?? []
  const activity = useActivity().data ?? []
  const side = useSideValue()
  const totalUsd = (holdings.data ?? []).reduce((sum, holding) => sum + holding.usd, 0)
  const total = side.fromUsd(totalUsd)

  return (
    <SafeAreaView style={styles.fill} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={() => {
              setPulling(true)
              void holdings.refetch().finally(() => setPulling(false))
            }}
          />
        }
      >
        <View style={styles.top}>
          {account ? (
            <Pressable
              accessibilityRole='button'
              accessibilityLabel='Accounts'
              onPress={() => router.push('/accounts')}
            >
              <Blockie address={account.address} />
            </Pressable>
          ) : null}
          <View style={styles.chip}>
            <Pill
              testID='your-currency'
              label={currencyInfo[side.currency].code}
              leading={<CurrencyIcon currency={side.currency} avatar='avatar-small' />}
              caret
              onPress={() => router.push('/currency')}
            />
          </View>
          <IconButton icon='clock' label='Activity' onPress={() => router.push('/activity')} />
        </View>

        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Balance'
          onPress={() => router.push('/balance')}
          style={styles.balance}
        >
          <Text variant='supporting' tone='secondary'>
            Balance
          </Text>
          {total === undefined ? (
            <Text variant='amount'>—</Text>
          ) : (
            <Amount value={total} currency={side.currency} testID='balance' />
          )}
        </Pressable>

        <View style={styles.actions}>
          <View style={styles.action}>
            <Button
              label='Send'
              icon={<Icon name='up' tone='text-inverse' />}
              onPress={() => router.push('/send')}
            />
          </View>
          <View style={styles.action}>
            <Button
              label='Receive'
              appearance='subtle'
              icon={<Icon name='down' />}
              onPress={() => router.push('/receive')}
            />
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
          {people.map((person) => (
            <Pressable
              key={person.address}
              accessibilityRole='button'
              style={styles.person}
              onPress={() => router.push(`/person/${person.address}`)}
            >
              <Blockie address={person.address} avatar='avatar-large' />
              <Text variant='caption' numberOfLines={1}>
                {person.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {activity.length > 0 ? (
          <View>
            <Text variant='supporting' tone='muted'>
              Recent
            </Text>
            <ActivityRows rows={activity.slice(0, 5)} people={people} />
          </View>
        ) : null}
      </ScrollView>
      <TabBar active='home' />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { paddingHorizontal: space[10], gap: space[10], paddingBottom: space[13] },
  top: { flexDirection: 'row', alignItems: 'center', minHeight: size['icon-button'] },
  chip: { flex: 1 },
  balance: { alignItems: 'center', gap: space[2] },
  actions: { flexDirection: 'row', gap: space[5] },
  action: { flex: 1 },
  people: { gap: space[8] },
  person: { alignItems: 'center', gap: space[2], width: size['avatar-large'] }
})
