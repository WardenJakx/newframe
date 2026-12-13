import { create } from 'qrcode'
import { useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

import { color, radius, size, space } from './theme.ts'

export function QrCode({ value }: { value: string }) {
  const { path, count } = useMemo(() => {
    const { modules } = create(value, { errorCorrectionLevel: 'M' })
    let d = ''
    for (let y = 0; y < modules.size; y += 1) {
      for (let x = 0; x < modules.size; x += 1) {
        // The matrix is read by row, then column: the other way round draws the code mirrored.
        if (modules.get(y, x)) {
          d += `M${x} ${y}h1v1h-1z`
        }
      }
    }
    return { path: d, count: modules.size }
  }, [value])
  return (
    <View style={styles.frame} accessible accessibilityLabel='QR code' testID='qr-code'>
      <Svg width='100%' height='100%' viewBox={`0 0 ${count} ${count}`}>
        <Path d={path} fill={color['qr-foreground']} />
      </Svg>
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    alignSelf: 'center',
    width: size.qr,
    height: size.qr,
    padding: space[9],
    borderRadius: radius.qr,
    backgroundColor: color['qr-background']
  }
})
