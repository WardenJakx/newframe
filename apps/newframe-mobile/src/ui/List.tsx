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
  /** The line under the name as VoiceOver reads it, when it says more than the line shows. */
  subtitleLabel?: string
  subtitleTone?: 'muted' | 'accent' | 'warning' | 'special'
  value?: string
  valueTone?: 'primary' | 'accent' | 'danger'
  detail?: string
  trailing?: ReactNode
  onPress?: () => void
  /** The row chosen among its siblings, as VoiceOver says it. */
  selected?: boolean
  divided?: boolean
  testID?: string
}

/** A list row: picture, name and line under it, a value on the right. */
export function Row({
  leading,
  title,
  subtitle,
  subtitleLabel,
  subtitleTone = 'muted',
  value,
  valueTone = 'primary',
  detail,
  trailing,
  onPress,
  selected,
  divided,
  testID
}: RowProps) {
  const content = (
    <>
      {leading}
      <View style={styles.middle}>
        <Text variant='label' numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant='supporting' tone={subtitleTone} numberOfLines={2} accessibilityLabel={subtitleLabel}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value || detail ? (
        <View style={styles.end}>
          {value ? (
            <Text variant='numeric' tone={valueTone} numberOfLines={1}>
              {value}
            </Text>
          ) : null}
          {detail ? (
            <Text variant='supporting' tone='muted' numberOfLines={1}>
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
    <Pressable
      accessibilityRole='button'
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={style}
      testID={testID}
    >
      {content}
    </Pressable>
  ) : (
    // One element for VoiceOver, as a pressable row is: its title, line and value read together.
    <View style={style} testID={testID} accessible>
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
  // The right column keeps its width; the name and the line under it give way.
  middle: { flex: 1, minWidth: 0, gap: space[1] },
  end: { alignItems: 'flex-end', gap: space[1], flexShrink: 0 },
  keyValue: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: space[8],
    paddingVertical: space[6]
  },
  value: { flexShrink: 1, textAlign: 'right' }
})
