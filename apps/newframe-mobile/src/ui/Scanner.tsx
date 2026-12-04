import { CameraView, useCameraPermissions } from 'expo-camera'
import { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import { harness } from '../config.ts'
import { color } from './theme.ts'

// Folded away in release bundles: the feed loop below never ships there.
const feed = process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1' ? harness?.scanFeed : undefined

/**
 * The camera, handing every decoded string to `onScan`. In a harness build given `-scanFeed`, the strings come from the
 * camera bridge instead, read ten times a second as a camera reads what it is pointed at; the camera stays off.
 */
export function Scanner({ onScan }: { onScan: (text: string) => void }) {
  const latest = useRef(onScan)
  useEffect(() => {
    latest.current = onScan
  }, [onScan])
  const [permission, requestPermission] = useCameraPermissions()

  useEffect(() => {
    if (process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1' && feed) {
      let open = true
      // A call, so each check reads the flag the cleanup below sets, however long a read took.
      const looking = () => open
      let last = ''
      const read = async () => {
        while (looking()) {
          const response = await fetch(`${feed}/frame`).catch(() => undefined)
          const text = response?.status === 200 ? await response.text().catch(() => '') : ''
          // A camera held still reads the same code again and again; each new one is handed on once, while shown.
          if (looking() && text && text !== last) {
            last = text
            latest.current(text)
          }
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      }
      void read()
      return () => {
        open = false
      }
    }
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestPermission()
    }
    return undefined
  }, [permission, requestPermission])

  if (feed || !permission?.granted) {
    return <View style={styles.fill} />
  }
  return (
    <CameraView
      style={styles.fill}
      facing='back'
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={({ data }) => latest.current(data)}
    />
  )
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, backgroundColor: color['bg-secondary'] }
})
