import { createPhoneExportReceiver } from '@newframe/schema/phoneExport'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useImport } from '../../import/store.ts'
import { IconButton } from '../../ui/Controls.tsx'
import { Scanner } from '../../ui/Scanner.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'
import { Viewfinder } from '../../ui/Viewfinder.tsx'

export default function ImportScan() {
  const router = useRouter()
  const receiver = useMemo(() => createPhoneExportReceiver(), [])
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const onScan = (frame: string) => {
    if (done) {
      return
    }
    try {
      const result = receiver.receive(frame)
      if (result.complete) {
        setDone(true)
        useImport.setState({ data: result.data, payload: undefined })
        router.replace('/import/password')
      } else {
        setProgress(result.progress)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  return (
    <View style={styles.fill}>
      <Scanner onScan={onScan} />
      <SafeAreaView style={styles.content}>
        <IconButton icon='close' label='Close' onPress={() => router.back()} />
        <View style={styles.middle}>
          <Text variant='label' style={styles.center}>
            {'On your computer, open\nSettings, Move to phone'}
          </Text>
          <Viewfinder>
            <Text variant='title' testID='import-progress'>{`${Math.round(progress * 100)}%`}</Text>
          </Viewfinder>
          <Text variant='label' tone={error ? 'danger' : 'primary'} style={styles.center}>
            {error || 'Hold steady'}
          </Text>
        </View>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flex: 1, paddingHorizontal: space[10] },
  middle: { flex: 1, justifyContent: 'center', gap: space[11] },
  center: { textAlign: 'center' }
})
