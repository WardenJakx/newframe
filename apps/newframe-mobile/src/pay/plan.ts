import { formatUnits, parseUnits } from 'ethers'

import { tokenFor, type Currency } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { networks } from '../networks.ts'

/**
 * A held balance pays with no further question: the payer holds enough of the currency on the delivery network,
 * or, when the person has no network saved, on any network.
 */
export function heldBalance(holdings: Holding[], currency: Currency, amount: string, chainId: number | null) {
  return holdings.find((holding) => {
    const token = tokenFor(currency, holding.chainId)
    return (
      (chainId === null || holding.chainId === chainId) &&
      holding.address === token.address &&
      parseUnits(holding.amount, holding.decimals) >= parseUnits(amount, holding.decimals)
    )
  })
}

/** Where a conversion delivers: the person's network, else the first network. */
export const deliveryChain = (chainId: number | null) => chainId ?? networks[0].chainId

/** The balances that could pay for a conversion, largest first. */
export function payWithOptions(holdings: Holding[], currency: Currency, deliveryChainId: number) {
  const target = tokenFor(currency, deliveryChainId)
  return holdings
    .filter((holding) => !(holding.chainId === deliveryChainId && holding.address === target.address))
    .sort((a, b) => b.usd - a.usd)
}

const PPM = 1_000_000n

/** True when `delivered` less the margin still meets `floor`. */
const meetsFloor = (delivered: bigint, floor: bigint, floorMargin: number) =>
  delivered * (PPM - BigInt(Math.round(floorMargin * 1_000_000))) >= floor * PPM

/**
 * Flash takes the amount to spend, not the amount to deliver. Find the spend whose quoted output less the floorMargin
 * meets the typed amount, asking for a new quote until it does.
 */
export async function solveSpend<Q extends { outputAmount: string }>({
  quoteAt,
  amount,
  receiveDecimals,
  spendDecimals,
  floorMargin,
  estimate,
  maxSpend,
  spendPlaces
}: {
  quoteAt: (qty: string) => Promise<Q>
  amount: string
  receiveDecimals: number
  spendDecimals: number
  floorMargin: number
  /** A first guess at the spend, from prices. */
  estimate: number
  /** The balance; asking for more ends the search. */
  maxSpend: string
  /** The places the cost is shown with: the spend is always a whole number of them, so review shows it exactly. */
  spendPlaces: number
}) {
  const floor = parseUnits(amount, receiveDecimals)
  const places = Math.min(spendDecimals, spendPlaces)
  const unit = 10n ** BigInt(spendDecimals - places)
  let spend = parseUnits(estimate.toFixed(places), spendDecimals)
  const max = parseUnits(maxSpend, spendDecimals)
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (spend > max) {
      return null
    }
    const qty = formatUnits(spend, spendDecimals)
    const quote = await quoteAt(qty)
    const delivered = parseUnits(quote.outputAmount, receiveDecimals)
    if (meetsFloor(delivered, floor, floorMargin)) {
      return { qty, quote }
    }
    const effective = (delivered * (PPM - BigInt(Math.round(floorMargin * 1_000_000)))) / PPM
    // Scale the spend by what is missing, round up to the spend's shown places, and add one step.
    const scaled = effective > 0n ? (spend * floor) / effective : spend * 2n
    spend = (scaled / unit + 1n) * unit + unit * BigInt(attempt)
  }
  return null
}
