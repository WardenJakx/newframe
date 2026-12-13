import { borderTokens } from '@newframe/ui/tokens/borders'
import {
  darkColorSemantics,
  resolveSemanticColor,
  resolveSystemColor,
  systemColors,
  type SemanticColorName,
  type SystemColorName
} from '@newframe/ui/tokens/colors'
import { opacityTokens } from '@newframe/ui/tokens/opacity'
import { phoneRadiusTokens, radiusTokens } from '@newframe/ui/tokens/radius'
import { phoneSizingTokens } from '@newframe/ui/tokens/sizing'
import { spacingTokens } from '@newframe/ui/tokens/spacing'
import { phoneFontFaceTokens, phoneTypographyTokens } from '@newframe/ui/tokens/typography'

// The only source of design values on the phone: the token files the web reads, with their prefixes removed.
type Unprefixed<T, P extends string> = { [K in keyof T as K extends `${P}${infer R}` ? R : never]: T[K] }

function unprefixed<T extends Record<string, unknown>, P extends string>(tokens: T, prefix: P) {
  return Object.fromEntries(
    Object.entries(tokens)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, value]) => [name.slice(prefix.length), value])
  ) as Unprefixed<T, P>
}

export const color = {
  ...(Object.fromEntries(
    Object.keys(darkColorSemantics).map((name) => [name, resolveSemanticColor(name as SemanticColorName)])
  ) as Record<SemanticColorName, string>),
  ...(Object.fromEntries(
    Object.keys(systemColors).map((name) => [name, resolveSystemColor(name as SystemColorName)])
  ) as Record<SystemColorName, string>)
}

export const space = unprefixed(spacingTokens, 'nf-space-')
export const radius = {
  ...unprefixed(radiusTokens, 'nf-radius-'),
  ...unprefixed(phoneRadiusTokens, 'nf-phone-radius-')
}
export const size = unprefixed(phoneSizingTokens, 'nf-phone-size-')
export const fontSize = unprefixed(phoneTypographyTokens, 'nf-phone-font-size-')
export const letterSpacing = unprefixed(phoneTypographyTokens, 'nf-phone-letter-spacing-')
export const font = unprefixed(phoneFontFaceTokens, 'nf-phone-font-')
export const opacity = unprefixed(opacityTokens, 'nf-opacity-')
export const border = unprefixed(borderTokens, 'nf-border-width-')
