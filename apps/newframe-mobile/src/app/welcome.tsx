import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { Button } from '../ui/Button.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { color, radius, size, space } from '../ui/theme.ts'

export default function Welcome() {
  const router = useRouter()
  return (
    <Screen
      footer={
        <>
          <Button label='Import from Newframe' onPress={() => router.push('/import/scan')} />
          <Text variant='supporting' tone='muted' style={styles.center}>
            You need Newframe on your computer
          </Text>
        </>
      }
    >
      <View style={styles.middle}>
        <View style={styles.logo}>
          <Text variant='title' tone='inverse'>
            N
          </Text>
        </View>
        <Text variant='title' style={styles.center}>
          {'Send money\nlike a message'}
        </Text>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[10] },
  logo: {
    width: size['avatar-hero'],
    height: size['avatar-hero'],
    borderRadius: radius.card,
    backgroundColor: color['action-primary'],
    alignItems: 'center',
    justifyContent: 'center'
  },
  center: { textAlign: 'center' }
})
