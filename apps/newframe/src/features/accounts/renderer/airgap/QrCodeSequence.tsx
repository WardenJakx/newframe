import { Stack } from '@newframe/ui/stack'
import { Text } from '@newframe/ui/text'
import { resolveSystemColor } from '@newframe/ui/tokens/colors'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'

import { cva } from '../../../../../generated/styled-system/css/cva.js'

const canvasRecipe = cva({
  base: {
    display: 'block',
    width: '100%',
    maxWidth: '280px',
    aspectRatio: '1',
    borderRadius: 'control',
    background: 'qr.background'
  }
})

export function QrCodeSequence({
  active,
  frames,
  label = 'AirGap signing request QR',
  caption = 'Animated QR, keep scanning until Vault finishes',
  intervalMs = 200,
  displayError = 'Could not display the signing QR. Cancel and try signing again.'
}: {
  active: boolean
  frames: string[]
  label?: string
  caption?: string
  intervalMs?: number
  displayError?: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active || !canvas.current || !frames.length) {
      return
    }
    let current = true
    let index = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const draw = () => {
      if (!current || document.visibilityState === 'hidden' || !canvas.current) {
        return
      }
      void QRCode.toCanvas(canvas.current, frames[index], {
        width: 280,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: resolveSystemColor('qr-foreground'), light: resolveSystemColor('qr-background') }
      })
        .then(() => {
          if (!current) {
            return
          }
          index = (index + 1) % frames.length
          if (frames.length > 1) {
            timer = setTimeout(draw, intervalMs)
          }
        })
        .catch(() => {
          if (current) {
            setError(displayError)
          }
        })
    }
    const visibility = () => {
      clearTimeout(timer)
      draw()
    }
    document.addEventListener('visibilitychange', visibility)
    draw()
    return () => {
      current = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [active, displayError, frames, intervalMs])
  return (
    <Stack align='center' gap='small'>
      <canvas ref={canvas} aria-label={label} className={canvasRecipe()} />
      {frames.length > 1 ? <Text variant='caption'>{caption}</Text> : null}
      {error ? (
        <div role='alert'>
          <Text tone='danger'>{error}</Text>
        </div>
      ) : null}
    </Stack>
  )
}
