import makeBlockie from 'ethereum-blockies-base64'
import { useMemo } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { SvgXml } from 'react-native-svg'

import type { Currency } from '../currencies.ts'
import { currencyIcons } from './currencyIcons.ts'
import { radius, size } from './theme.ts'

type AvatarSize = 'avatar-small' | 'avatar' | 'avatar-large' | 'avatar-hero'

/** The blockie of the address, as the desktop draws it from the lowercase address. */
export function Blockie({ address, avatar = 'avatar' }: { address: string; avatar?: AvatarSize }) {
  const uri = useMemo(() => makeBlockie(address.toLowerCase()), [address])
  return (
    <Image
      accessibilityIgnoresInvertColors
      source={{ uri }}
      style={[styles.round, { width: size[avatar], height: size[avatar] }]}
    />
  )
}

export function CurrencyIcon({ currency, avatar = 'avatar' }: { currency: Currency; avatar?: AvatarSize }) {
  return (
    <View style={[styles.round, { width: size[avatar], height: size[avatar] }]}>
      <SvgXml xml={currencyIcons[currency]} width='100%' height='100%' />
    </View>
  )
}

const styles = StyleSheet.create({ round: { borderRadius: radius.pill, overflow: 'hidden' } })
