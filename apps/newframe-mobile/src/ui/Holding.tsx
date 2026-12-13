import { getFlashChainIcon, getFlashChainName } from '@newframe/flash/chains'
import { Image, StyleSheet, View } from 'react-native'
import { SvgUri } from 'react-native-svg'

import { currencyInfo, currencyOfToken } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { formatMoney, shortTokenAmount } from '../format.ts'
import { CurrencyIcon } from './Avatar.tsx'
import { Text } from './Text.tsx'
import { border, color, radius, size } from './theme.ts'

export const holdingName = (holding: Pick<Holding, 'chainId' | 'address' | 'symbol'>) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency ? currencyInfo[currency].name : holding.symbol
}

/** The holding's picture: a currency icon, the image Flash returns for any other token, or a “⋯” circle. */
function TokenIcon({ holding }: { holding: Holding }) {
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

/** The token's picture with its chain's in a badge at the bottom right, as the desktop draws a token on a chain. */
export function HoldingIcon({ holding }: { holding: Holding }) {
  const chain = getFlashChainIcon(holding.chainId)
  return (
    <View>
      <TokenIcon holding={holding} />
      {chain ? (
        <View style={styles.badge}>
          {chain.endsWith('.svg') ? (
            <SvgUri uri={chain} width='100%' height='100%' />
          ) : (
            <Image accessibilityIgnoresInvertColors source={{ uri: chain }} style={styles.chain} />
          )}
        </View>
      ) : null}
    </View>
  )
}

/** A row's line under the holding's name as VoiceOver reads it: the badge's chain in words. */
export const onChain = (holding: Pick<Holding, 'chainId'>, line: string) =>
  `${line}, on ${getFlashChainName(holding.chainId)}`

/** A balance: a currency as money; any other token shortened, its exact figure left to Details. */
export const holdingAmount = (holding: Holding) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency
    ? formatMoney(holding.balance, currency)
    : `${shortTokenAmount(holding.amount)} ${holding.symbol}`
}

const styles = StyleSheet.create({
  image: { width: size.avatar, height: size.avatar, borderRadius: radius.pill },
  fallback: { backgroundColor: color['bg-hover'], alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: size['chain-badge'],
    height: size['chain-badge'],
    borderRadius: radius.pill,
    borderWidth: border.strong,
    borderColor: color['bg-card'],
    backgroundColor: color['bg-control'],
    overflow: 'hidden'
  },
  chain: { width: '100%', height: '100%' }
})
