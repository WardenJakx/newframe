import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { CURRENCIES, currencyInfo, type Currency } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { useSideValue } from '../data/money.ts'
import { currencyPrice } from '../data/prices.ts'
import { formatMoney } from '../format.ts'
import { networkOf, networks } from '../networks.ts'
import { heldAmount } from '../pay/plan.ts'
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

/** Networks a person can be paid on. */
export function NetworkSheet({
  chainId,
  onPick,
  onClose
}: {
  chainId: number | null
  onPick: (chainId: number) => void
  onClose: () => void
}) {
  const current = chainId ?? networks[0].chainId
  return (
    <Sheet overlay onClose={onClose}>
      <Text variant='control'>Network</Text>
      <Card raised>
        {networks.map((network, index) => (
          <Row
            key={network.chainId}
            divided={index > 0}
            testID={`network-${network.chainId}`}
            title={network.name}
            trailing={network.chainId === current ? <Icon name='check' tone='action-primary' /> : undefined}
            onPress={() => onPick(network.chainId)}
          />
        ))}
      </Card>
    </Sheet>
  )
}

/**
 * What a person receives: the five currencies, what each costs to send from what is held, and the network. Marks the
 * chosen one; `onFollowYours` adds a first row that follows Your currency.
 */
export function ReceiveCurrencySheet({
  title,
  holdings,
  chainId,
  selected,
  onPick,
  onNetwork,
  onFollowYours,
  overlay = false,
  onClose
}: {
  title: string
  holdings: Holding[]
  chainId: number | null
  selected?: Currency | null
  onPick: (currency: Currency) => void
  /** Without it there is no network row: a request is paid on whichever network the payer uses. */
  onNetwork?: (chainId: number) => void
  onFollowYours?: () => void
  overlay?: boolean
  onClose?: () => void
}) {
  const rate = useRate()
  const yours = useSideValue().currency
  // Only when someone is paying does what is held, or converting, matter.
  const paying = onNetwork !== undefined
  const [choosingNetwork, setChoosingNetwork] = useState(false)
  const network = chainId ?? networks[0].chainId
  const mark = (on: boolean) => (on ? <Icon name='check' tone='action-primary' /> : undefined)
  return (
    <Sheet overlay={overlay} onClose={onClose}>
      <Text variant='control'>{title}</Text>
      <Card raised>
        {onFollowYours ? (
          <Row
            testID='receives-yours'
            leading={<CurrencyIcon currency={yours} />}
            title='Your currency'
            subtitle={currencyInfo[yours].name}
            trailing={mark(selected === null)}
            onPress={onFollowYours}
          />
        ) : null}
        {CURRENCIES.map((currency, index) => {
          const amount = heldAmount(holdings, currency)
          return (
            <Row
              key={currency}
              divided={index > 0 || onFollowYours !== undefined}
              testID={`receives-${currency}`}
              leading={<CurrencyIcon currency={currency} />}
              title={currencyInfo[currency].name}
              subtitle={amount > 0 && !rate(currency) ? 'No conversion' : rate(currency)}
              value={amount > 0 ? formatMoney(amount, currency) : undefined}
              detail={paying ? payingCaption(amount) : undefined}
              trailing={mark(currency === selected)}
              onPress={() => onPick(currency)}
            />
          )
        })}
      </Card>
      {onNetwork ? (
        <View style={styles.advanced}>
          <Text variant='supporting' tone='muted'>
            Advanced
          </Text>
          <Pressable
            accessibilityRole='button'
            style={styles.network}
            onPress={() => setChoosingNetwork(true)}
          >
            <Text variant='label'>Network</Text>
            <Text variant='label'>{`${networkOf(network).name} ›`}</Text>
          </Pressable>
        </View>
      ) : null}
      {choosingNetwork && onNetwork ? (
        <NetworkSheet
          chainId={chainId}
          onClose={() => setChoosingNetwork(false)}
          onPick={(picked) => {
            setChoosingNetwork(false)
            onNetwork(picked)
          }}
        />
      ) : null}
    </Sheet>
  )
}

const payingCaption = (held: number) => (held > 0 ? 'you have' : 'Converts as you pay')

const styles = StyleSheet.create({
  advanced: { gap: space[4] },
  network: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space[6] }
})
