import { useRouter } from 'expo-router'
import { createContext, type ReactNode, type Ref } from 'react'
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { color, radius, size, space } from './theme.ts'

/** True inside a sheet, whose background is the control colour: a subtle button there takes the hover colour. */
export const InSheet = createContext(false)

/**
 * A sheet over the screen behind it. Tapping the dimmed part closes it. Its body scrolls when it is taller than the
 * screen leaves room for (a long list, large text on a small phone), so nothing in it goes off screen.
 * `overlay`: drawn over the screen that holds it, rather than as its own route. `scrollRef`: the body's scroll view.
 */
export function Sheet({
  children,
  onClose,
  overlay = false,
  scrollRef
}: {
  children: ReactNode
  onClose?: () => void
  overlay?: boolean
  scrollRef?: Ref<ScrollViewInstance>
}) {
  const router = useRouter()
  const close = onClose ?? (() => router.back())
  return (
    <View style={[styles.fill, overlay && styles.overlay]}>
      <View style={styles.scrim} />
      {/*
        Only the dimmed area above the sheet closes it, so a tap meant for a row never lands on it. It is not an
        accessibility element: VoiceOver would announce a second "Close" beside the sheet's own button. VoiceOver
        closes the sheet with the escape gesture instead, and reads only the sheet while it is open.
      */}
      <Pressable accessible={false} importantForAccessibility='no' style={styles.above} onPress={close} />
      <SafeAreaView
        edges={['bottom']}
        style={styles.sheet}
        accessibilityViewIsModal
        onAccessibilityEscape={close}
      >
        <View style={styles.handle} />
        <ScrollView
          ref={scrollRef}
          style={styles.body}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps='handled'
        >
          <InSheet.Provider value>{children}</InSheet.Provider>
        </ScrollView>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  overlay: { ...StyleSheet.absoluteFill },
  // However tall the sheet, a strip above it stays clear of the status bar and closes it.
  above: { flex: 1, minHeight: size['tab-bar'] },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: color.scrim },
  sheet: {
    // A sheet taller than the screen gives way; its body scrolls.
    flexShrink: 1,
    backgroundColor: color['bg-control'],
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: space[11],
    paddingTop: space[6],
    paddingBottom: space[8],
    gap: space[9]
  },
  body: { flexGrow: 0, flexShrink: 1 },
  content: { gap: space[9] },
  handle: {
    alignSelf: 'center',
    width: size['icon-button'],
    height: space[3],
    borderRadius: radius.pill,
    backgroundColor: color['bg-hover']
  }
})
