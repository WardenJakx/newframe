import type { SemanticColorName } from './colors.ts'

export type Shadow = { x: number; y: number; blur: number; spread?: number; color: SemanticColorName }

export const elevationTokens = {
  'nf-elevation-raised': { x: 0, y: 12, blur: 28, color: 'shadow-default' },
  'nf-elevation-overlay': { x: 0, y: 16, blur: 32, color: 'shadow-default' },
  'nf-focus-danger': { x: 0, y: 0, blur: 0, spread: 1, color: 'status-danger-subtle' }
} as const satisfies Record<string, Shadow>
