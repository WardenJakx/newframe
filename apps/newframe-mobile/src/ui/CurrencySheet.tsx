import { useRef, useState } from 'react'
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native'

import { OFFERED_CURRENCIES, currencyInfo, deliveryChain, tokenFor, type Currency } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { usePriced, useSideValue } from '../data/money.ts'
import { currencyPrice } from '../data/prices.ts'
import { formatMoney, formatRate } from '../format.ts'
import { networkOf, networks } from '../networks.ts'
import { heldAmount } from '../pay/plan.ts'
import { CurrencyIcon } from './Avatar.tsx'
import { Icon } from './Icon.tsx'
import { Card, Row } from './List.tsx'
import { Sheet } from './Sheet.tsx'
import { Text } from './Text.tsx'
import { space } from './theme.ts'

/** The currency in Your currency: `€1 = $1.10`, `Rp10,000 = $0.54`. */
function useRate() {
  const side = useSideValue()
  return (currency: Currency) => {
    const usd = currencyPrice(side.prices, currency)
    const price = usd === undefined ? undefined : side.fromUsd(usd)
    return price && currency !== side.currency ? formatRate(currency, price, side.currency) : undefined
  }
}

/** The sheet opens on the chosen row: scrolled to it once it and its card are laid out. */
function useReveal() {
  const scroll = useRef<ScrollViewInstance>(null)
  const at = useRef<{ card?: number; row?: number; done?: boolean }>({})
  const go = () => {
    const { card, row, done } = at.current
    if (!done && card !== undefined && row !== undefined) {
      at.current.done = true
      scroll.current?.scrollTo({ y: card + row, animated: false })
    }
  }
  return {
    scroll,
    card: (event: LayoutChangeEvent) => {
      at.current.card = event.nativeEvent.layout.y
      go()
    },
    row: (event: LayoutChangeEvent) => {
      at.current.row = event.nativeEvent.layout.y
      go()
    }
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
  const reveal = useReveal()
  usePriced(OFFERED_CURRENCIES)
  return (
    <Sheet scrollRef={reveal.scroll}>
      <Text variant='control'>Your currency</Text>
      <View onLayout={reveal.card}>
        <Card raised>
          {OFFERED_CURRENCIES.map((currency, index) => (
            <View key={currency} onLayout={currency === selected ? reveal.row : undefined}>
              <Row
                divided={index > 0}
                testID={`currency-${currency}`}
                leading={<CurrencyIcon currency={currency} />}
                title={currencyInfo[currency].name}
                subtitle={rate(currency)}
                trailing={currency === selected ? <Icon name='check' tone='action-primary' /> : undefined}
                onPress={() => onPick(currency)}
              />
            </View>
          ))}
        </Card>
      </View>
    </Sheet>
  )
}

/** Networks a person can be paid on: only those that have the currency they receive. */
export function NetworkSheet({
  chainId,
  currency,
  onPick,
  onClose
}: {
  chainId: number | null
  currency: Currency
  onPick: (chainId: number) => void
  onClose: () => void
}) {
  const current = chainId ?? deliveryChain(null, currency)
  return (
    <Sheet overlay onClose={onClose}>
      <Text variant='control'>Network</Text>
      <Card raised>
        {networks.map((network, index) => {
          const has = tokenFor(currency, network.chainId) !== undefined
          return (
            <Row
              key={network.chainId}
              divided={index > 0}
              testID={`network-${network.chainId}`}
              title={network.name}
              subtitle={has ? undefined : `No ${currencyInfo[currency].name}`}
              trailing={network.chainId === current ? <Icon name='check' tone='action-primary' /> : undefined}
              onPress={has ? () => onPick(network.chainId) : undefined}
            />
          )
        })}
      </Card>
    </Sheet>
  )
}

/**
 * What a person receives: the currencies, what each costs to send from what is held, and the network. Marks the
 * chosen one; `onFollowYours` adds a first row that follows Your currency. A currency the person's network does not
 * have says so and cannot be picked.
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
  const receives = selected ?? yours
  const network = chainId ?? deliveryChain(null, receives) ?? networks[0].chainId
  // A person kept to a network is paid only in what that network has.
  const missing = (currency: Currency) =>
    paying && chainId !== null && tokenFor(currency, chainId) === undefined
  const notHere = `Not on ${networkOf(network).name}`
  const subtitleOf = (currency: Currency, held: number) => {
    if (missing(currency)) {
      return notHere
    }
    return held > 0 && !rate(currency) ? 'No conversion' : rate(currency)
  }
  const mark = (on: boolean) => (on ? <Icon name='check' tone='action-primary' /> : undefined)
  const reveal = useReveal()
  usePriced(OFFERED_CURRENCIES)
  return (
    <>
      <Sheet overlay={overlay} onClose={onClose} scrollRef={reveal.scroll}>
        <Text variant='control'>{title}</Text>
        <View onLayout={reveal.card}>
          <Card raised>
            {onFollowYours ? (
              <Row
                testID='receives-yours'
                leading={<CurrencyIcon currency={yours} />}
                title='Your currency'
                subtitle={
                  missing(yours) ? `${currencyInfo[yours].name} · ${notHere}` : currencyInfo[yours].name
                }
                trailing={mark(selected === null)}
                onPress={missing(yours) ? undefined : onFollowYours}
              />
            ) : null}
            {OFFERED_CURRENCIES.map((currency, index) => {
              const amount = heldAmount(holdings, currency)
              return (
                <View key={currency} onLayout={currency === selected ? reveal.row : undefined}>
                  <Row
                    divided={index > 0 || onFollowYours !== undefined}
                    testID={`receives-${currency}`}
                    leading={<CurrencyIcon currency={currency} />}
                    title={currencyInfo[currency].name}
                    subtitle={subtitleOf(currency, amount)}
                    value={amount > 0 ? formatMoney(amount, currency) : undefined}
                    detail={paying && !missing(currency) ? payingCaption(amount) : undefined}
                    trailing={mark(currency === selected)}
                    onPress={missing(currency) ? undefined : () => onPick(currency)}
                  />
                </View>
              )
            })}
          </Card>
        </View>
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
      </Sheet>
      {/* Over the whole screen, not inside this sheet's scrolling body. */}
      {choosingNetwork && onNetwork ? (
        <NetworkSheet
          chainId={chainId}
          currency={receives}
          onClose={() => setChoosingNetwork(false)}
          onPick={(picked) => {
            setChoosingNetwork(false)
            onNetwork(picked)
          }}
        />
      ) : null}
    </>
  )
}

const payingCaption = (held: number) => (held > 0 ? 'you have' : 'Converts as you pay')

const styles = StyleSheet.create({
  advanced: { gap: space[4] },
  network: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space[6] }
})
