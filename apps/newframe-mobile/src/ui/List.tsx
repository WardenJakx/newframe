import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { Text } from './Text.tsx'
import { border, color, radius, size, space } from './theme.ts'

export function Card({ children, raised = false }: { children: ReactNode; raised?: boolean }) {
  return <View style={[styles.card, raised && styles.raised]}>{children}</View>
}

type RowProps = {
  leading?: ReactNode
  title: string
  subtitle?: string
  subtitleTone?: 'muted' | 'accent' | 'warning' | 'special'
  value?: string
  valueTone?: 'primary' | 'accent' | 'danger'
  detail?: string
  trailing?: ReactNode
  onPress?: () => void
  divided?: boolean
  testID?: string
}

/** A list row: picture, name and line under it, a value on the right. */
export function Row({
  leading,
  title,
  subtitle,
  subtitleTone = 'muted',
  value,
  valueTone = 'primary',
  detail,
  trailing,
  onPress,
  divided,
  testID
}: RowProps) {
  const content = (
    <>
      {leading}
      <View style={styles.middle}>
        <Text variant='label'>{title}</Text>
        {subtitle ? (
          <Text variant='supporting' tone={subtitleTone}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value || detail ? (
        <View style={styles.end}>
          {value ? (
            <Text variant='numeric' tone={valueTone} numberOfLines={1} adjustsFontSizeToFit>
              {value}
            </Text>
          ) : null}
          {detail ? (
            <Text variant='supporting' tone='muted'>
              {detail}
            </Text>
          ) : null}
        </View>
      ) : null}
      {trailing}
    </>
  )
  const style = [styles.row, divided && styles.divided]
  return onPress ? (
    <Pressable accessibilityRole='button' onPress={onPress} style={style} testID={testID}>
      {content}
    </Pressable>
  ) : (
    <View style={style} testID={testID}>
      {content}
    </View>
  )
}

/** A label on the left, a value on the right, as on review and Details. */
export function KeyValue({
  label,
  value,
  mono = false,
  divided = false
}: {
  label: string
  value: string
  mono?: boolean
  divided?: boolean
}) {
  return (
    <View
      style={[styles.keyValue, divided && styles.divided]}
      accessible
      accessibilityLabel={`${label}: ${value}`}
    >
      <Text variant='label' tone='secondary'>
        {label}
      </Text>
      <Text variant={mono ? 'code' : 'label'} style={styles.value}>
        {value}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: color['bg-card'],
    borderRadius: radius.card,
    paddingHorizontal: space[8],
    paddingVertical: space[2]
  },
  raised: { backgroundColor: color['bg-secondary'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[6], minHeight: size['list-row'] },
  divided: { borderTopWidth: border.thin, borderTopColor: color['border-subtle'] },
  // The name keeps its width; a long exact amount on the right shrinks to fit instead.
  middle: { flexGrow: 1, flexShrink: 0, gap: space[1] },
  end: { alignItems: 'flex-end', gap: space[1], flexShrink: 1 },
  keyValue: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: space[8],
    paddingVertical: space[6]
  },
  value: { flexShrink: 1, textAlign: 'right' }
})
