import type { TextTone, TextVariant } from '@newframe/ui/variants'
import { Text as NativeText, StyleSheet, type TextProps as NativeTextProps } from 'react-native'

import { color, font, fontSize, letterSpacing } from './theme.ts'

type PhoneTextVariant = Extract<
  TextVariant,
  | 'body'
  | 'label'
  | 'detail'
  | 'supporting'
  | 'caption'
  | 'heading'
  | 'pageTitle'
  | 'title'
  | 'control'
  | 'numeric'
  | 'amount'
  | 'displayFraction'
>
type PhoneTextTone = Extract<
  TextTone,
  'primary' | 'secondary' | 'muted' | 'accent' | 'danger' | 'warning' | 'special' | 'inverse'
>

export type TextProps = NativeTextProps & { variant?: PhoneTextVariant; tone?: PhoneTextTone }

export function Text({ variant = 'body', tone = 'primary', style, ...props }: TextProps) {
  return <NativeText {...props} style={[variants[variant], { color: tones[tone] }, style]} />
}

const tones: Record<PhoneTextTone, string> = {
  primary: color['text-primary'],
  secondary: color['text-secondary'],
  muted: color['text-muted'],
  accent: color['action-primary'],
  danger: color['status-danger'],
  warning: color['status-warning'],
  special: color['status-special'],
  inverse: color['text-inverse']
}

const variants = StyleSheet.create({
  body: { fontFamily: font.body, fontSize: fontSize.text },
  label: { fontFamily: font['body-medium'], fontSize: fontSize.body },
  detail: { fontFamily: font.body, fontSize: fontSize.label },
  supporting: { fontFamily: font.body, fontSize: fontSize.supporting },
  caption: { fontFamily: font.body, fontSize: fontSize.caption },
  control: { fontFamily: font['body-medium'], fontSize: fontSize.control },
  heading: { fontFamily: font['body-medium'], fontSize: fontSize.control },
  pageTitle: { fontFamily: font['body-medium'], fontSize: fontSize.heading },
  title: { fontFamily: font['body-medium'], fontSize: fontSize.title },
  numeric: { fontFamily: font.mono, fontSize: fontSize.body },
  amount: { fontFamily: font.mono, fontSize: fontSize.amount, letterSpacing: letterSpacing.amount },
  displayFraction: { fontFamily: font.mono, fontSize: fontSize['amount-fraction'] }
})
