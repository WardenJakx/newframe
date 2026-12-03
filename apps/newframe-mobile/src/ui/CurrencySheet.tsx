import { Pressable, StyleSheet, View } from 'react-native'

import { CURRENCIES, currencyInfo, tokenFor, type Currency } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { useSideValue } from '../data/money.ts'
import { currencyPrice } from '../data/prices.ts'
import { formatMoney } from '../format.ts'
import { networkOf, networks } from '../networks.ts'
import { CurrencyIcon } from './Avatar.tsx'
import { Icon } from './Icon.tsx'
import { Card, Row } from './List.tsx'
import { Sheet } from './Sheet.tsx'
import { Text } from './Text.tsx'
import { space } from './theme.ts'

/** A unit of the currency in Your currency: `€1 = $1.10`. */
function useRate() {
  const side = useSideValue()
  return (currency: Currency) => {
    const usd = currencyPrice(side.prices, currency)
    const info = currencyInfo[currency]
    const unit = currency === 'GOLD' ? '1 oz' : `${info.sign}1`
    return usd && currency !== side.currency ? `${unit} = ${side.format(usd)}` : undefined
  }
}

/** Your currency: one setting, the unit for the balance and every side value. */
export function YourCurrencySheet({
  selected,
  onPick
}: {
  selected: Currency
  onPick: (currency: Currency) => void
}) {
  const rate = useRate()
  return (
    <Sheet>
      <Text variant='control'>Your currency</Text>
      <Card raised>
        {CURRENCIES.map((currency, index) => (
          <Row
            key={currency}
            divided={index > 0}
            testID={`currency-${currency}`}
            leading={<CurrencyIcon currency={currency} />}
            title={currencyInfo[currency].name}
            subtitle={rate(currency)}
            trailing={currency === selected ? <Icon name='check' tone='action-primary' /> : undefined}
            onPress={() => onPick(currency)}
          />
        ))}
      </Card>
    </Sheet>
  )
}

/** What a person receives: the five currencies, what each costs to send from what is held, and the network. */
export function ReceiveCurrencySheet({
  title,
  holdings,
  chainId,
  onPick,
  onNetwork
}: {
  title: string
  holdings: Holding[]
  chainId: number | null
  onPick: (currency: Currency) => void
  onNetwork: (chainId: number) => void
}) {
  const rate = useRate()
  const held = (currency: Currency) =>
    holdings
      .filter((holding) => holding.address === tokenFor(currency, holding.chainId).address)
      .reduce((sum, holding) => sum + holding.balance, 0)
  const network = chainId ?? networks[0].chainId
  const next =
    networks[(networks.findIndex((candidate) => candidate.chainId === network) + 1) % networks.length]
  return (
    <Sheet>
      <Text variant='control'>{title}</Text>
      <Card raised>
        {CURRENCIES.map((currency, index) => {
          const amount = held(currency)
          return (
            <Row
              key={currency}
              divided={index > 0}
              testID={`receives-${currency}`}
              leading={<CurrencyIcon currency={currency} />}
              title={currencyInfo[currency].name}
              subtitle={amount > 0 && !rate(currency) ? 'No conversion' : rate(currency)}
              value={amount > 0 ? formatMoney(amount, currency) : undefined}
              detail={amount > 0 ? 'you have' : 'Converts as you pay'}
              onPress={() => onPick(currency)}
            />
          )
        })}
      </Card>
      <View style={styles.advanced}>
        <Text variant='supporting' tone='muted'>
          Advanced
        </Text>
        <Pressable accessibilityRole='button' style={styles.network} onPress={() => onNetwork(next.chainId)}>
          <Text variant='label'>Network</Text>
          <Text variant='label'>{`${networkOf(network).name} ›`}</Text>
        </Pressable>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  advanced: { gap: space[4] },
  network: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space[6] }
})
