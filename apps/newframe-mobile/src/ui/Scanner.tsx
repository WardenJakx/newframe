import { CameraView, useCameraPermissions } from 'expo-camera'
import { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import { harness } from '../config.ts'
import { color } from './theme.ts'

// Folded away in release bundles: the injection loop below never ships there.
const injected = process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1' ? (harness?.scan ?? []) : []

/**
 * The camera, handing every decoded string to `onScan`. In a harness build given `-scan`, the strings come from the
 * launch argument instead, ten a second, as the camera reads a moving code; the camera stays off.
 */
export function Scanner({ onScan }: { onScan: (text: string) => void }) {
  const latest = useRef(onScan)
  useEffect(() => {
    latest.current = onScan
  }, [onScan])
  const [permission, requestPermission] = useCameraPermissions()

  useEffect(() => {
    if (process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1' && injected.length > 0) {
      let index = 0
      const timer = setInterval(() => {
        if (index < injected.length) {
          latest.current(injected[index++])
        } else {
          clearInterval(timer)
        }
      }, 100)
      return () => clearInterval(timer)
    }
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestPermission()
    }
    return undefined
  }, [permission, requestPermission])

  if (injected.length > 0 || !permission?.granted) {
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
