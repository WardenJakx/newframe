import type { ButtonAppearance } from '@newframe/ui/variants'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet } from 'react-native'

import { Text } from './Text.tsx'
import { color, opacity, radius, size, space } from './theme.ts'

type PhoneButtonAppearance = Extract<ButtonAppearance, 'primary' | 'subtle' | 'ghost'>

type ButtonProps = {
  label: string
  onPress: () => void
  appearance?: PhoneButtonAppearance
  disabled?: boolean
  icon?: ReactNode
  testID?: string
}

export function Button({
  label,
  onPress,
  appearance = 'primary',
  disabled = false,
  icon,
  testID
}: ButtonProps) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.base, styles[appearance], (disabled || pressed) && styles.dimmed]}
    >
      {icon}
      <Text variant='control' tone={appearance === 'primary' ? 'inverse' : 'primary'}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    height: size.button,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[4],
    paddingHorizontal: space[10]
  },
  primary: { backgroundColor: color['action-primary'] },
  subtle: { backgroundColor: color['bg-control'] },
  // In sheets, whose background is the control colour, the second button still shows its shape.
  ghost: { backgroundColor: color['bg-hover'] },
  dimmed: { opacity: opacity.disabled }
})
