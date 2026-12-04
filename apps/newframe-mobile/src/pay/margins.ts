import { formatUnits, parseUnits } from 'ethers'

/**
 * The margin per pair: the price tolerance a conversion is quoted and ordered with (as a fraction: 0.0001 is 0.01%),
 * and so how much more the payer spends, so that the quote less it still meets the typed amount. A pair is
 * `<symbol paid with>-><symbol delivered>`; an entry here overrides the defaults for it.
 *
 * Measured against Flash's quote endpoint on 3 December 2026:
 * - A tolerance of zero is refused ("maxSlippage must be a positive decimal"), as is any value written in exponent
 *   form. Any positive plain decimal is accepted on one network, down to 0.0000000000000000001 (USDC to EURC on Base).
 *   The default is 0.000000000000000001, one part in 10^18: below one base unit of any token here, so as near zero
 *   as an order can say.
 * - Across networks (USDC on Base to USDC on Ethereum, 25 and 100 USDC), 0.000099 and less answer "no bridge routes
 *   available for this cross-chain transfer"; 0.0001 quotes. With no tolerance named Flash recommended 0.0015.
 */
const SAME_NETWORK = '0.000000000000000001'
const CROSS_NETWORK = '0.0001'
const margins: Record<string, string> = {}

// How much more than typed a payee can receive: the solver accepts a spend whose quote overshoots the floor by up to
// 0.1%, so with the cross-network margin a payee can receive up to about 0.11% more than typed, not 0.01%.

/** A margin is a positive plain decimal below 1 with at most 18 places; anything else stops the app at start-up. */
export function checkedMargin(name: string, fraction: string) {
  if (!/^0\.\d{1,18}$/.test(fraction) || !/[1-9]/.test(fraction)) {
    throw new Error(
      `Margin ${name} must be a plain decimal above 0 and below 1 with at most 18 places: ${fraction}`
    )
  }
  return fraction
}
checkedMargin('same network', SAME_NETWORK)
checkedMargin('cross network', CROSS_NETWORK)
for (const [pair, fraction] of Object.entries(margins)) {
  checkedMargin(pair, fraction)
}

export function marginFor(spendSymbol: string, receiveSymbol: string, crossNetwork: boolean) {
  return margins[`${spendSymbol}->${receiveSymbol}`] ?? (crossNetwork ? CROSS_NETWORK : SAME_NETWORK)
}

const SCALE = 10n ** 18n
/** A margin as parts of 10^18; throws for anything that is not a plain decimal of at most 18 places. */
export const marginParts = (fraction: string) => parseUnits(fraction, 18)

/**
 * What an order can guarantee from a quoted amount (in base units) under a margin: the amount less the margin,
 * rounded against the payee, so a quote that meets the floor after this always meets it at settlement.
 */
export function afterMargin(delivered: bigint, fraction: string) {
  const cut = (delivered * marginParts(fraction) + SCALE - 1n) / SCALE
  return delivered - cut
}

/** The margin as the percentage sent to Flash and shown on Details: exact, never in exponent form. */
export const marginPercent = (fraction: string) =>
  formatUnits(marginParts(fraction) * 100n, 18).replace(/\.0$/, '')
