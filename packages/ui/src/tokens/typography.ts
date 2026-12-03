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
  'nf-font-weight-regular': 300,
  'nf-font-weight-medium': 400,
  'nf-font-weight-bold': 500,
  'nf-letter-spacing-title': 1.5,
  'nf-line-height-amount': 34
} as const

/** The phone's type scale. Desktop text runs too small for a phone; the web preset does not read these. */
export const phoneTypographyTokens = {
  'nf-phone-font-size-caption': 12,
  'nf-phone-font-size-detail': 13,
  'nf-phone-font-size-supporting': 14,
  'nf-phone-font-size-label': 15,
  'nf-phone-font-size-body': 16,
  'nf-phone-font-size-text': 17,
  'nf-phone-font-size-control': 18,
  'nf-phone-font-size-heading': 21,
  'nf-phone-font-size-keypad': 29,
  'nf-phone-font-size-title': 30,
  'nf-phone-font-size-amount-fraction': 35,
  'nf-phone-font-size-amount': 60,
  'nf-phone-letter-spacing-amount': -2.5
} as const

/** Font files the phone embeds, by weight. The same files the web's font rules load. */
export const phoneFontFaceTokens = {
  'nf-phone-font-body': 'Ubuntu-Regular',
  'nf-phone-font-body-medium': 'Ubuntu-Medium',
  'nf-phone-font-mono': 'FiraCode-Medium'
} as const
