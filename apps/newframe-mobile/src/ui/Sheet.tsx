import { useRouter } from 'expo-router'
import { createContext, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { color, radius, size, space } from './theme.ts'

/** True inside a sheet, whose background is the control colour: a subtle button there takes the hover colour. */
export const InSheet = createContext(false)

/** A sheet over the screen behind it. Tapping the dimmed part closes it. */
/** `overlay`: drawn over the screen that holds it, rather than as its own route. */
export function Sheet({
  children,
  onClose,
  overlay = false
}: {
  children: ReactNode
  onClose?: () => void
  overlay?: boolean
}) {
  const router = useRouter()
  return (
    <View style={[styles.fill, overlay && styles.overlay]}>
      <View style={styles.scrim} />
      {/* Only the dimmed area above the sheet closes it, so a tap meant for a row never lands on it. */}
      <Pressable accessibilityLabel='Close' style={styles.above} onPress={onClose ?? (() => router.back())} />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.handle} />
        <InSheet.Provider value>{children}</InSheet.Provider>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  overlay: { ...StyleSheet.absoluteFill },
  above: { flex: 1 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: color.scrim },
  sheet: {
    backgroundColor: color['bg-control'],
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: space[11],
    paddingTop: space[6],
    paddingBottom: space[8],
    gap: space[9]
  },
  handle: {
    alignSelf: 'center',
    width: size['icon-button'],
    height: space[3],
    borderRadius: radius.pill,
    backgroundColor: color['bg-hover']
  }
})
