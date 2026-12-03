import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { color, radius, size, space } from './theme.ts'

/** A sheet over the screen behind it. Tapping the dimmed part closes it. */
export function Sheet({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  const router = useRouter()
  return (
    <View style={styles.fill}>
      <Pressable accessibilityLabel='Close' style={styles.scrim} onPress={onClose ?? (() => router.back())} />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.handle} />
        {children}
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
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
