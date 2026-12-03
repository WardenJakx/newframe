import { definePreset } from '@pandacss/dev'

import { borderTokens } from './src/tokens/borders.ts'
import {
  colorPrimitives,
  darkColorSemantics,
  systemColors,
  semanticColorPath,
  type ColorReference
} from './src/tokens/colors.ts'
import { elevationTokens, type Shadow } from './src/tokens/elevation.ts'
import { layerTokens } from './src/tokens/layers.ts'
import { motionTokens } from './src/tokens/motion.ts'
import { opacityTokens } from './src/tokens/opacity.ts'
import { radiusTokens } from './src/tokens/radius.ts'
import { sizingTokens } from './src/tokens/sizing.ts'
import { spacingTokens } from './src/tokens/spacing.ts'
import { fontFamilyTokens, typographyTokens, type FontFamily } from './src/tokens/typography.ts'

function tokensWithPrefix<T>(tokens: Record<string, T>, prefix: string, toCss: (value: T) => string) {
  return Object.fromEntries(
    Object.entries(tokens)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, value]) => [name.replace(prefix, ''), { value: toCss(value) }])
  )
}

const px = (value: number) => (value === 0 ? '0' : `${value}px`)
const ms = (value: number) => `${value}ms`
const deg = (value: number) => `${value}deg`
const font = ({ name, fallback }: FontFamily) => `'${name}', ${fallback}`
const shadow = ({ x, y, blur, spread, color }: Shadow) =>
  `${[x, y, blur, ...(spread === undefined ? [] : [spread])].map(px).join(' ')} {colors.${semanticColorPath(color)}}`

function semanticColor(reference: ColorReference) {
  if (typeof reference === 'string') {
    return { value: `{colors.${reference}}` }
  }

  return {
    value: `color-mix(in srgb, {colors.${reference.color}} ${reference.alpha * 100}%, transparent)`
  }
}

type ColorTokenGroup = { [name: string]: ColorTokenGroup | { value: string } }

function semanticColorTokens() {
  const values = {
    ...Object.fromEntries(
      Object.entries(darkColorSemantics).map(([name, reference]) => [name, semanticColor(reference)])
    ),
    ...Object.fromEntries(Object.entries(systemColors).map(([name, value]) => [name, { value }]))
  }
  const colors: ColorTokenGroup = {}
  for (const [name, token] of Object.entries(values)) {
    const parts = semanticColorPath(name).split('.')
    let group = colors
    for (const part of parts) {
      group[part] ??= {}
      group = group[part] as ColorTokenGroup
    }
    // DEFAULT gives both a group and its nested colors the same public token names.
    group.DEFAULT = token
  }
  return colors
}

export const newframePreset = definePreset({
  name: 'newframe',
  theme: {
    extend: {
      tokens: {
        borderWidths: {
          ...tokensWithPrefix(borderTokens, 'nf-border-width-', px),
          focus: { value: px(borderTokens['nf-focus-outline-width']) }
        },
        colors: Object.fromEntries(Object.entries(colorPrimitives).map(([name, value]) => [name, { value }])),
        durations: {
          fast: { value: ms(motionTokens['nf-motion-fast']) },
          reduced: { value: ms(motionTokens['nf-motion-reduced']) },
          standard: { value: ms(motionTokens['nf-motion-standard']) }
        },
        easings: { standard: { value: `cubic-bezier(${motionTokens['nf-easing-standard'].join(', ')})` } },
        fonts: {
          body: { value: font(fontFamilyTokens['nf-font-family-body']) },
          mono: { value: font(fontFamilyTokens['nf-font-family-mono']) }
        },
        fontSizes: tokensWithPrefix(typographyTokens, 'nf-font-size-', px),
        fontWeights: tokensWithPrefix(typographyTokens, 'nf-font-weight-', String),
        letterSpacings: { title: { value: px(typographyTokens['nf-letter-spacing-title']) } },
        lineHeights: { amount: { value: px(typographyTokens['nf-line-height-amount']) } },
        opacity: tokensWithPrefix(opacityTokens, 'nf-opacity-', String),
        radii: tokensWithPrefix(radiusTokens, 'nf-radius-', px),
        shadows: tokensWithPrefix(elevationTokens, 'nf-', shadow),
        sizes: {
          ...tokensWithPrefix(sizingTokens, 'nf-size-', px),
          'focus-outline-offset': { value: px(borderTokens['nf-focus-outline-offset']) },
          'focus-outline-offset-inset': { value: px(borderTokens['nf-focus-outline-offset-inset']) },
          'motion-distance-overlay': { value: px(motionTokens['nf-motion-distance-overlay']) },
          'motion-distance-hover': { value: px(motionTokens['nf-motion-distance-hover']) },
          'motion-rotation-half': { value: deg(motionTokens['nf-motion-rotation-half']) }
        },
        spacing: {
          ...tokensWithPrefix(spacingTokens, 'nf-space-', px),
          'focus-outline-offset': { value: px(borderTokens['nf-focus-outline-offset']) },
          'focus-outline-offset-inset': { value: px(borderTokens['nf-focus-outline-offset-inset']) },
          'selection-offset': { value: px(sizingTokens['nf-size-selection-offset']) },
          'selection-menu-space': { value: px(sizingTokens['nf-size-selection-menu-space']) }
        },
        zIndex: tokensWithPrefix(layerTokens, 'nf-layer-', String)
      },
      semanticTokens: { colors: semanticColorTokens() },
      keyframes: {
        overlayShow: {
          from: { opacity: 0, transform: 'translateX(calc(-1 * token(sizes.motion-distance-overlay)))' },
          to: { opacity: 1, transform: 'translateX(0)' }
        },
        spin: {
          to: { transform: 'rotate(360deg)' }
        }
      }
    }
  }
})
