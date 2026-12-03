import { StyleSheet, View } from 'react-native'

import { groupedAddress, shortAddress } from '../format.ts'
import { Icon } from './Icon.tsx'
import { Text } from './Text.tsx'
import { space } from './theme.ts'

/** The address under a name: a green mark when it is in the address book, a yellow one when it is not. */
export function AddressMark({
  address,
  known,
  full = !known
}: {
  address: string
  known: boolean
  full?: boolean
}) {
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${known ? 'In your address book' : 'Not in your address book'} ${address}`}
    >
      <Icon
        name={known ? 'shieldCheck' : 'shieldAlert'}
        tone={known ? 'status-special' : 'status-warning'}
        small
      />
      <Text variant='code' tone={known ? 'special' : 'warning'} style={styles.address}>
        {full ? groupedAddress(address) : shortAddress(address)}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[3] },
  address: { textAlign: 'center', flexShrink: 1 }
})
