import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { border, color, radius, size } from './theme.ts'

export function Viewfinder({ children }: { children?: ReactNode }) {
  return <View style={styles.frame}>{children}</View>
}

const styles = StyleSheet.create({
  frame: {
    alignSelf: 'center',
    width: size.viewfinder,
    height: size.viewfinder,
    borderRadius: radius.viewfinder,
    borderWidth: border.strong,
    borderColor: color['text-primary'],
    alignItems: 'center',
    justifyContent: 'center'
  }
})
