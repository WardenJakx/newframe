import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useOpenCode } from '../pay/openCode.ts'
import { readScan } from '../scan.ts'
import { IconButton, Pill } from '../ui/Controls.tsx'
import { Scanner } from '../ui/Scanner.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'
import { Viewfinder } from '../ui/Viewfinder.tsx'

const PROMPT = 'Point at a Newframe or wallet code'

/** One scanner for addresses, requests and the desktop import. A `newframe:` link opened from elsewhere lands here too. */
export default function Scan() {
  const router = useRouter()
  const { link } = useLocalSearchParams<{ link?: string }>()
  const openCode = useOpenCode()
  const [message, setMessage] = useState(PROMPT)
  const handled = useRef(false)

  const onScan = (text: string) => {
    if (handled.current) {
      return
    }
    const scanned = readScan(text)
    if (scanned.kind === 'import') {
      handled.current = true
      router.replace('/import/scan')
      return
    }
    if (scanned.kind === 'refused') {
      setMessage(scanned.reason)
      return
    }
    const refused = openCode(scanned.code, true)
    if (refused) {
      setMessage(refused)
    } else {
      handled.current = true
    }
  }

  const latest = useRef(onScan)
  useEffect(() => {
    latest.current = onScan
  })
  // A link is read once, when the screen opens with it.
  useEffect(() => {
    if (link) {
      latest.current(link)
    }
  }, [link])

  return (
    <View style={styles.fill}>
      <Scanner onScan={onScan} />
      <SafeAreaView style={styles.content}>
        <IconButton icon='close' label='Close' onPress={() => router.back()} />
        <View style={styles.middle}>
          <Viewfinder />
          <Text variant='label' style={styles.center} testID='scan-message'>
            {message}
          </Text>
        </View>
        <Pill label='My code' onPress={() => router.replace('/receive')} />
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flex: 1, paddingHorizontal: space[10], paddingBottom: space[8] },
  middle: { flex: 1, justifyContent: 'center', gap: space[11] },
  center: { textAlign: 'center' }
})
