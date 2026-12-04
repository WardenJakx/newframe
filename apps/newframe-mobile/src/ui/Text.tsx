import type { TextTone, TextVariant } from '@newframe/ui/variants'
import { Text as NativeText, StyleSheet, type TextProps as NativeTextProps } from 'react-native'

import { color, font, fontSize, letterSpacing } from './theme.ts'

type PhoneTextVariant = Extract<
  TextVariant,
  | 'caption'
  | 'supporting'
  | 'label'
  | 'body'
  | 'control'
  | 'heading'
  | 'title'
  | 'numeric'
  | 'code'
  | 'amount'
  | 'displayFraction'
>
type PhoneTextTone = Extract<
  TextTone,
  'primary' | 'secondary' | 'muted' | 'accent' | 'danger' | 'warning' | 'special' | 'inverse'
>

type TextProps = NativeTextProps & { variant?: PhoneTextVariant; tone?: PhoneTextTone }

export function Text({ variant = 'body', tone = 'primary', style, ...props }: TextProps) {
  return <NativeText {...props} style={[variants[variant], { color: color[tones[tone]] }, style]} />
}

const tones = {
  primary: 'text-primary',
  secondary: 'text-secondary',
  muted: 'text-muted',
  accent: 'action-primary',
  danger: 'status-danger',
  warning: 'status-warning',
  special: 'status-special',
  inverse: 'text-inverse'
} as const satisfies Record<PhoneTextTone, keyof typeof color>

const variants = StyleSheet.create({
  caption: { fontFamily: font.body, fontSize: fontSize.caption },
  supporting: { fontFamily: font.body, fontSize: fontSize.supporting },
  label: { fontFamily: font['body-medium'], fontSize: fontSize.label },
  body: { fontFamily: font.body, fontSize: fontSize.body },
  control: { fontFamily: font['body-medium'], fontSize: fontSize.control },
  heading: { fontFamily: font['body-medium'], fontSize: fontSize.heading },
  title: { fontFamily: font['body-medium'], fontSize: fontSize.title },
  numeric: { fontFamily: font.mono, fontSize: fontSize.label },
  code: { fontFamily: font.mono, fontSize: fontSize.supporting },
  amount: { fontFamily: font.mono, fontSize: fontSize.amount, letterSpacing: letterSpacing.amount },
  displayFraction: { fontFamily: font.mono, fontSize: fontSize['display-fraction'] }
})
