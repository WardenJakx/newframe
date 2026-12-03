import type { ReactNode } from 'react'
import { KeyboardAvoidingView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { color, space } from './theme.ts'

/** A full screen: safe area, the app background, the screen gutter, and a footer that stays above the keyboard. */
export function Screen({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior='padding' style={styles.screen}>
        <View style={styles.body}>{children}</View>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color['bg-primary'] },
  body: { flex: 1, paddingHorizontal: space[10], paddingTop: space[4], gap: space[10] },
  footer: { paddingHorizontal: space[10], paddingBottom: space[4], gap: space[6] }
})
