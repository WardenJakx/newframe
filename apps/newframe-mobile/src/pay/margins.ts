/**
 * The margin per pair: the slippage tolerance a conversion is quoted and ordered with, and how much more the payer
 * spends so that the quote less it still meets the typed amount. Zero to start for every pair; a pair is
 * `<symbol paid with>-><symbol delivered>`.
 */
const margins: Record<string, number> = {}

export const marginFor = (spendSymbol: string, receiveSymbol: string) =>
  margins[`${spendSymbol}->${receiveSymbol}`] ?? 0
