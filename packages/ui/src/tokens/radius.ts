export const radiusTokens = {
  'nf-radius-compact': 6,
  'nf-radius-default': 8,
  'nf-radius-small': 10,
  'nf-radius-control': 14,
  'nf-radius-card': 20,
  'nf-radius-pill': 999
} as const

/** Phone-only corner radii. The web preset does not read these. */
export const phoneRadiusTokens = {
  'nf-phone-radius-qr': 24,
  'nf-phone-radius-sheet': 32,
  'nf-phone-radius-viewfinder': 36
} as const
