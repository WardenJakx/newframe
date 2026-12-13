import { useRouter } from 'expo-router'
import { Pressable, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Icon } from './Icon.tsx'
import { Text } from './Text.tsx'
import { border, color, radius, size, space } from './theme.ts'

/** Home, the scan button, People. */
export function TabBar({ active }: { active: string }) {
  const router = useRouter()
  const tab = (name: 'home' | 'people', label: string) => (
    <Pressable
      accessibilityRole='tab'
      accessibilityState={{ selected: active === name }}
      accessibilityLabel={label}
      testID={`tab-${name}`}
      style={styles.tab}
      onPress={() => router.replace(`/${name}`)}
    >
      <Icon name={name} tone={active === name ? 'text-primary' : 'text-muted'} />
      <Text variant='caption' tone={active === name ? 'primary' : 'muted'}>
        {label}
      </Text>
    </Pressable>
  )
  return (
    <SafeAreaView edges={['bottom']} style={styles.bar}>
      {tab('home', 'Home')}
      <Pressable
        accessibilityRole='button'
        accessibilityLabel='Scan'
        style={styles.scan}
        onPress={() => router.push('/scan')}
      >
        <Icon name='scan' tone='text-inverse' />
      </Pressable>
      {tab('people', 'People')}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: space[4],
    borderTopWidth: border.thin,
    borderTopColor: color['border-subtle'],
    backgroundColor: color['bg-primary']
  },
  tab: { alignItems: 'center', gap: space[2], minWidth: size['tab-bar'], minHeight: size['icon-button'] },
  scan: {
    width: size['scan-button'],
    height: size['scan-button'],
    borderRadius: radius.pill,
    backgroundColor: color['action-primary'],
    alignItems: 'center',
    justifyContent: 'center'
  }
})
