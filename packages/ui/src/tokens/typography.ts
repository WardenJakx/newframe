export type FontFamily = { name: string; fallback: string }

export const fontFamilyTokens = {
  'nf-font-family-body': { name: 'MainFont', fallback: 'sans-serif' },
  'nf-font-family-mono': { name: 'FiraCode', fallback: 'monospace' }
} as const satisfies Record<string, FontFamily>

export const typographyTokens = {
  'nf-font-size-nano': 8,
  'nf-font-size-micro': 9,
  'nf-font-size-caption': 10,
  'nf-font-size-detail': 11,
  'nf-font-size-supporting': 12,
  'nf-font-size-body': 13,
  'nf-font-size-label': 14,
  'nf-font-size-control': 15,
  'nf-font-size-heading': 16,
  'nf-font-size-page-title': 20,
  'nf-font-size-amount': 28,
  'nf-font-size-display-fraction': 24,
  'nf-font-size-display': 46,
  'nf-font-weight-body': 300,
  'nf-font-weight-regular': 300,
  'nf-font-weight-medium': 400,
  'nf-font-weight-bold': 500,
  'nf-letter-spacing-title': 1.5,
  'nf-line-height-amount': 34
} as const
