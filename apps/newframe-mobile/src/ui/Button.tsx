import type { ButtonAppearance } from '@newframe/ui/variants'
import { useContext, type ReactNode } from 'react'
import { Pressable, StyleSheet } from 'react-native'

import { InSheet } from './Sheet.tsx'
import { Text } from './Text.tsx'
import { border, color, opacity, radius, size, space } from './theme.ts'

/** primary: the action; outlinedSelection: the loudest after it; subtle and ghost: filled quiet; row: text only. */
type PhoneButtonAppearance = Extract<
  ButtonAppearance,
  'primary' | 'outlinedSelection' | 'subtle' | 'ghost' | 'row'
>
const labelTone = {
  primary: 'inverse',
  outlinedSelection: 'accent',
  subtle: 'primary',
  ghost: 'primary',
  row: 'secondary'
} as const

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
  // On a sheet the subtle colour is the sheet's own, so the button would lose its shape.
  const inSheet = useContext(InSheet)
  const shape = appearance === 'subtle' && inSheet ? 'ghost' : appearance
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.base, styles[shape], (disabled || pressed) && styles.dimmed]}
    >
      {icon}
      <Text variant='control' tone={labelTone[shape]}>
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
  ghost: { backgroundColor: color['bg-hover'] },
  outlinedSelection: { borderWidth: border.thin, borderColor: color['action-primary'] },
  row: {},
  dimmed: { opacity: opacity.disabled }
})
