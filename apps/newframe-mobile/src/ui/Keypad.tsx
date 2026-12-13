import { Pressable, StyleSheet, View } from 'react-native'

import { Text } from './Text.tsx'
import { fontSize, size } from './theme.ts'

const ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', '⌫']
]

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

/** The keys share out the height they are given, each row at least a key's height. */
export function Keypad({ onKey }: { onKey: (key: string) => void }) {
  return (
    <View style={styles.grid}>
      {ROWS.map((row) => (
        <View key={row.join('')} style={styles.row}>
          {row.map((key) => (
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
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flex: 1 },
  row: { flex: 1, flexDirection: 'row', minHeight: size['keypad-key'] },
  key: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: fontSize.keypad }
})
