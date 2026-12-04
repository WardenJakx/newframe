import { getFlashChainName } from '@newframe/flash/chains'
import { portfolioGroups } from '@newframe/flash/portfolio'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import type { Holding } from '../data/flash.ts'
import { totalOf, useSideValue } from '../data/money.ts'
import { useHoldings, useSelectedAccount } from '../data/queries.ts'
import { networks } from '../networks.ts'
import { Amount } from '../ui/Amount.tsx'
import { TopBar } from '../ui/Controls.tsx'
import { HoldingIcon, holdingAmount, holdingName } from '../ui/Holding.tsx'
import { Card, Row } from '../ui/List.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'

const valued = (holding: Holding) => ({ holding, totalValue: holding.usd, hasPrice: holding.hasPrice })

/**
 * Everything held, on every chain Flash serves, grouped as the desktop groups a portfolio: what is worth more than 1%
 * of the balance, then the rest and what is worth less than a cent, each folded until opened.
 */
export default function Balance() {
  const router = useRouter()
  const holdings = useHoldings(useSelectedAccount()?.address)
  const [pulling, setPulling] = useState(false)
  const [open, setOpen] = useState({ secondary: false, dust: false })
  const side = useSideValue()
  const total = totalOf(side, holdings.data)
  const groups = portfolioGroups(
    (holdings.data ?? []).map(valued).sort((a, b) => b.totalValue - a.totalValue)
  )
  const value = (holding: Holding) => (holding.hasPrice ? side.format(holding.usd) : '—')
  const rows = (entries: { holding: Holding }[], divided: boolean) =>
    entries.map(({ holding }, index) => (
      <Row
        key={`${holding.chainId}:${holding.address}`}
        divided={divided || index > 0}
        leading={<HoldingIcon holding={holding} />}
        title={holdingName(holding)}
        subtitle={`${holdingAmount(holding)} · ${getFlashChainName(holding.chainId)}`}
        value={value(holding)}
      />
    ))
  const fold = (key: 'secondary' | 'dust', title: string, usd?: number) => (
    <Row
      divided
      title={title}
      value={usd === undefined ? undefined : side.format(usd)}
      onPress={() => setOpen((current) => ({ ...current, [key]: !current[key] }))}
    />
  )

  return (
    <Screen>
      <TopBar title='Balance' leading='back' onLeading={() => router.back()} />
      <ScrollView
        contentContainerStyle={styles.list}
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
        <View style={styles.total}>
          {total === undefined ? (
            <Text variant='amount'>—</Text>
          ) : (
            <Amount value={total} currency={side.currency} />
          )}
        </View>
        {holdings.data?.length ? (
          <>
            <Text variant='supporting' tone='muted'>
              Assets
            </Text>
            <Card>
              {rows(groups.important, false)}
              {groups.secondary.length > 0
                ? fold(
                    'secondary',
                    `${groups.secondary.length} below 1% of the balance`,
                    groups.secondaryValue
                  )
                : null}
              {open.secondary ? rows(groups.secondary, true) : null}
              {groups.dust.length > 0 ? fold('dust', `${groups.dust.length} worth less than a cent`) : null}
              {open.dust ? rows(groups.dust, true) : null}
            </Card>
            <Text variant='supporting' tone='muted'>
              {`Payments use what you hold on ${networks.map((network) => network.name).join(' and ')}.`}
            </Text>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  list: { gap: space[6], paddingBottom: space[13] },
  total: { alignItems: 'center' }
})
