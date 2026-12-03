import { StyleSheet, View } from 'react-native'

import type { Currency } from '../currencies.ts'
import { splitMoney } from '../format.ts'
import { Text } from './Text.tsx'

/** The big amount: `$4,325` with a muted `.12`. */
export function Amount({ value, currency, testID }: { value: number; currency: Currency; testID?: string }) {
  const { whole, fraction } = splitMoney(value, currency)
  return (
    <View style={styles.row} accessible accessibilityLabel={`${whole}${fraction}`} testID={testID}>
      <Text variant='amount'>{whole}</Text>
      <Text variant='displayFraction' tone='muted'>
        {fraction}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center' }
})
