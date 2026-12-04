import { Image, StyleSheet, View } from 'react-native'

import { currencyInfo, currencyOfToken } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { formatMoney, shortTokenAmount } from '../format.ts'
import { CurrencyIcon } from './Avatar.tsx'
import { Text } from './Text.tsx'
import { color, radius, size } from './theme.ts'

export const holdingName = (holding: Pick<Holding, 'chainId' | 'address' | 'symbol'>) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency ? currencyInfo[currency].name : holding.symbol
}

/** The holding's picture: a currency icon, the image Flash returns for any other token, or a “⋯” circle. */
export function HoldingIcon({ holding }: { holding: Holding }) {
  const currency = currencyOfToken(holding.chainId, holding.address)
  if (currency) {
    return <CurrencyIcon currency={currency} />
  }
  return holding.imageUrl ? (
    <Image accessibilityIgnoresInvertColors source={{ uri: holding.imageUrl }} style={styles.image} />
  ) : (
    <View style={[styles.image, styles.fallback]}>
      <Text variant='label' tone='secondary'>
        ⋯
      </Text>
    </View>
  )
}

/** A balance: a currency as money; any other token shortened, its exact figure left to Details. */
export const holdingAmount = (holding: Holding) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency
    ? formatMoney(holding.balance, currency)
    : `${shortTokenAmount(holding.amount)} ${holding.symbol}`
}

const styles = StyleSheet.create({
  image: { width: size.avatar, height: size.avatar, borderRadius: radius.pill },
  fallback: { backgroundColor: color['bg-hover'], alignItems: 'center', justifyContent: 'center' }
})
