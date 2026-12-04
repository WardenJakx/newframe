import { Pressable, StyleSheet, View } from 'react-native'

import { Text } from './Text.tsx'
import { fontSize, size } from './theme.ts'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫']

/** Edits a typed amount: digits, one decimal point, at most `places` decimals. */
export function editAmount(value: string, key: string, places: number) {
  if (key === '⌫') {
    return value.slice(0, -1)
  }
  if (key === '.') {
    return value.includes('.') || places === 0 ? value : `${value || '0'}.`
  }
  const dot = value.indexOf('.')
  if (dot >= 0 && value.length - dot - 1 >= places) {
    return value
  }
  return value === '0' ? key : `${value}${key}`
}

export function Keypad({ onKey }: { onKey: (key: string) => void }) {
  return (
    <View style={styles.grid}>
      {KEYS.map((key) => (
        <Pressable
          key={key}
          accessibilityRole='button'
          accessibilityLabel={key === '⌫' ? 'Delete' : key}
          onPress={() => onKey(key)}
          style={styles.key}
        >
          <Text style={styles.label}>{key}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  key: { width: '33.3%', height: size['keypad-key'], alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: fontSize.keypad }
})
