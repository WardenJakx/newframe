import { describe, expect, it } from 'bun:test'

import { resolveSemanticColor } from '@newframe/ui/tokens/colors'
import { spacingTokens } from '@newframe/ui/tokens/spacing'
import { phoneTypographyTokens } from '@newframe/ui/tokens/typography'

import { color, fontSize, size, space } from './theme.ts'

describe('mobile theme', () => {
  it('reads spacing, colour and type from the token files the web reads', () => {
    expect(space[8]).toBe(spacingTokens['nf-space-8'])
    expect(color['bg-primary']).toBe(resolveSemanticColor('bg-primary'))
    expect(color['text-secondary']).toBe('rgba(223, 223, 237, 0.7)')
    expect(fontSize.amount).toBe(phoneTypographyTokens['nf-phone-font-size-amount'])
  })

  it('keeps touch targets at 44 points or more', () => {
    expect(size['icon-button']).toBeGreaterThanOrEqual(44)
    expect(size.button).toBeGreaterThanOrEqual(44)
  })
})
