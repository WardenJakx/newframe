import { useRouter } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'

import { CURRENCIES, currencyInfo, currencyOfToken, tokenFor } from '../currencies.ts'
import { useSideValue } from '../data/money.ts'
import { useHoldings, useSelectedAccount } from '../data/queries.ts'
import { formatMoney } from '../format.ts'
import { Amount } from '../ui/Amount.tsx'
import { CurrencyIcon } from '../ui/Avatar.tsx'
import { TopBar } from '../ui/Controls.tsx'
import { Card, Row } from '../ui/List.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'
import { HoldingIcon } from './send/pay-with.tsx'

/** The five you can pay in on top; everything else still pays for you by converting. */
export default function Balance() {
  const router = useRouter()
  const holdings = useHoldings(useSelectedAccount()?.address).data ?? []
  const side = useSideValue()
  const total = side.fromUsd(holdings.reduce((sum, holding) => sum + holding.usd, 0))
  const rows = CURRENCIES.map((currency) => {
    const held = holdings.filter((holding) => holding.address === tokenFor(currency, holding.chainId).address)
    return {
      currency,
      amount: held.reduce((sum, holding) => sum + holding.balance, 0),
      usd: held.reduce((sum, holding) => sum + holding.usd, 0)
    }
  }).sort((a, b) => b.usd - a.usd)
  const others = holdings
    .filter((holding) => !currencyOfToken(holding.chainId, holding.address))
    .sort((a, b) => b.usd - a.usd)
  const othersUsd = others.reduce((sum, holding) => sum + holding.usd, 0)

  return (
    <Screen>
      <TopBar title='Balance' leading='back' onLeading={() => router.back()} />
      <ScrollView contentContainerStyle={styles.list}>
        <View style={styles.total}>
          {total === undefined ? null : <Amount value={total} currency={side.currency} />}
        </View>
        <Text variant='supporting' tone='muted'>
          You can pay in
        </Text>
        <Card>
          {rows.map((row, index) => (
            <Row
              key={row.currency}
              divided={index > 0}
              leading={<CurrencyIcon currency={row.currency} />}
              title={currencyInfo[row.currency].name}
              subtitle={
                row.amount > 0 && row.currency !== side.currency
                  ? formatMoney(row.amount, row.currency)
                  : undefined
              }
              value={row.amount > 0 ? side.format(row.usd) : 'None'}
            />
          ))}
        </Card>
        {others.length > 0 ? (
          <>
            <Text variant='supporting' tone='muted'>{`Other assets · ${side.format(othersUsd)}`}</Text>
            <Card>
              {others.slice(0, 1).map((holding) => (
                <Row
                  key={holding.address}
                  leading={<HoldingIcon holding={holding} />}
                  title={holding.symbol}
                  value={side.format(holding.usd)}
                />
              ))}
              {others.length > 1 ? (
                <Row
                  divided
                  title={`${others.length - 1} more`}
                  value={side.format(others.slice(1).reduce((sum, holding) => sum + holding.usd, 0))}
                />
              ) : null}
            </Card>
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
