import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { Input } from './Controls.tsx'
import { Keypad } from './Keypad.tsx'
import { space } from './theme.ts'

/**
 * Typing an amount: the amount under the top bar, a note, and the keypad in the rest of the screen. While the note is
 * typed only the note shows, with the keyboard; the screen leaves out its footer while `noting`.
 */
export function AmountEntry({
  amount,
  note,
  onNote,
  onKey,
  noting,
  onNoting,
  noteTestID
}: {
  amount: ReactNode
  note: string
  onNote: (note: string) => void
  onKey: (key: string) => void
  noting: boolean
  onNoting: (noting: boolean) => void
  noteTestID?: string
}) {
  return (
    <>
      {noting ? null : <View style={styles.amount}>{amount}</View>}
      <Input
        value={note}
        onChangeText={onNote}
        placeholder='Add a note'
        accessibilityLabel='Add a note'
        testID={noteTestID}
        onFocus={() => onNoting(true)}
        onBlur={() => onNoting(false)}
      />
      {noting ? null : <Keypad onKey={onKey} />}
    </>
  )
}

const styles = StyleSheet.create({ amount: { alignItems: 'center', gap: space[6] } })
