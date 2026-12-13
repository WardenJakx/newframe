import { useContext, type ReactNode } from 'react'
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native'

import { Icon } from './Icon.tsx'
import type { IconName } from './iconPaths.ts'
import { InSheet } from './Sheet.tsx'
import { Text } from './Text.tsx'
import { border, color, font, fontSize, radius, size, space } from './theme.ts'

export function IconButton({
  icon,
  label,
  onPress,
  plain = false
}: {
  icon: IconName
  label: string
  onPress: () => void
  plain?: boolean
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.iconButton, plain && styles.plain]}
    >
      <Icon name={icon} />
    </Pressable>
  )
}

/** The top of a screen: back or close, a title, an optional action. */
export function TopBar({
  title,
  leading,
  onLeading,
  action,
  onAction,
  actionLabel,
  center
}: {
  title?: string
  leading?: 'back' | 'close'
  onLeading?: () => void
  action?: IconName
  onAction?: () => void
  actionLabel?: string
  center?: ReactNode
}) {
  return (
    <View style={styles.top}>
      {leading && onLeading ? (
        <IconButton icon={leading} label={leading === 'back' ? 'Back' : 'Close'} onPress={onLeading} plain />
      ) : (
        <View style={styles.slot} />
      )}
      <View style={styles.title}>{center ?? (title ? <Text variant='control'>{title}</Text> : null)}</View>
      {action && onAction ? (
        <IconButton icon={action} label={actionLabel ?? action} onPress={onAction} />
      ) : (
        <View style={styles.slot} />
      )}
    </View>
  )
}

export function Pill({
  label,
  leading,
  onPress,
  caret = false,
  testID
}: {
  label: string
  leading?: ReactNode
  onPress?: () => void
  caret?: boolean
  testID?: string
}) {
  return (
    <Pressable
      accessibilityRole='button'
      onPress={onPress}
      disabled={!onPress}
      style={styles.pill}
      testID={testID}
    >
      {leading}
      <Text variant='label'>{label}</Text>
      {caret ? <Icon name='caret' small /> : null}
    </Pressable>
  )
}

export function Input(props: TextInputProps & { icon?: IconName }) {
  const { icon, style, ...rest } = props
  // On a sheet the control colour is the sheet's own, so the field takes the hover colour, as a button there does.
  const inSheet = useContext(InSheet)
  return (
    <View style={[styles.input, inSheet && styles.inputInSheet]}>
      {icon ? <Icon name={icon} tone='text-muted' /> : null}
      <TextInput
        placeholderTextColor={color['text-muted']}
        autoCapitalize='none'
        autoCorrect={false}
        style={[styles.field, style]}
        {...rest}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  iconButton: {
    width: size['icon-button'],
    height: size['icon-button'],
    borderRadius: radius.pill,
    backgroundColor: color['bg-control'],
    alignItems: 'center',
    justifyContent: 'center'
  },
  plain: { backgroundColor: 'transparent' },
  slot: { width: size['icon-button'] },
  top: { flexDirection: 'row', alignItems: 'center', gap: space[6], minHeight: size['icon-button'] },
  title: { flex: 1, alignItems: 'center' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: space[4],
    minHeight: size.pill,
    paddingHorizontal: space[8],
    borderRadius: radius.pill,
    backgroundColor: color['bg-control']
  },
  input: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[5],
    height: size.input,
    borderRadius: radius.control,
    backgroundColor: color['bg-control'],
    paddingHorizontal: space[7],
    borderWidth: border.thin,
    borderColor: color['bg-control']
  },
  inputInSheet: { backgroundColor: color['bg-hover'], borderColor: color['bg-hover'] },
  field: { flex: 1, color: color['text-primary'], fontFamily: font.body, fontSize: fontSize.body }
})
