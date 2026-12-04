import { formatUnits, parseUnits } from 'ethers'

import { isSupportedNetwork, tokenFor, type Currency } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { networks } from '../networks.ts'
import { afterMargin } from './margins.ts'

/** Balances on the app's networks: the only ones that pay. Holdings on other chains count in the balance alone. */
const payable = (holdings: Holding[]) => holdings.filter((holding) => isSupportedNetwork(holding.chainId))

/**
 * A held balance pays with no further question: the payer holds enough of the currency on the delivery network,
 * or, when the person has no network saved, on any network.
 */
export function heldBalance(holdings: Holding[], currency: Currency, amount: string, chainId: number | null) {
  return payable(holdings).find((holding) => {
    const token = tokenFor(currency, holding.chainId)
    return (
      (chainId === null || holding.chainId === chainId) &&
      holding.address === token.address &&
      Number(holding.amount) >= Number(amount)
    )
  })
}

/** How much of a currency the payer holds, on all networks. */
export const heldAmount = (holdings: Holding[], currency: Currency) =>
  payable(holdings)
    .filter((holding) => holding.address === tokenFor(currency, holding.chainId).address)
    .reduce((sum, holding) => sum + holding.balance, 0)

/** Where a conversion delivers: the person's network, else the first network. */
export const deliveryChain = (chainId: number | null) => chainId ?? networks[0].chainId

/** The balances that could pay for a conversion, largest first. */
export function payWithOptions(holdings: Holding[], currency: Currency, deliveryChainId: number) {
  const target = tokenFor(currency, deliveryChainId)
  return payable(holdings)
    .filter((holding) => !(holding.chainId === deliveryChainId && holding.address === target.address))
    .sort((a, b) => b.usd - a.usd)
}

const PPM = 1_000_000n
/** Accept a spend whose quote overshoots the typed amount by at most this many parts per million. */
const OVERSHOOT_PPM = 1_000n
const MAX_QUOTES = 10

export type Solved<Q> =
  | { kind: 'ok'; qty: string; quote: Q }
  | { kind: 'not-enough' }
  | { kind: 'no-converge' }

/**
 * Flash takes the amount to spend, not the amount to deliver. Find the smallest spend, in exact token units, whose
 * quoted output less the margin meets the typed amount, within a 0.1% overshoot or one base unit. The search starts
 * from a real quote for the pair and moves in both directions, in a bounded number of quotes.
 */
export async function solveSpend<Q extends { outputAmount: string }>({
  quoteAt,
  amount,
  receiveDecimals,
  spendDecimals,
  floorMargin,
  probe,
  maxSpend
}: {
  quoteAt: (qty: string) => Promise<Q>
  amount: string
  receiveDecimals: number
  spendDecimals: number
  /** The margin as a fraction (a decimal string), taken off every quote before it is compared with the floor. */
  floorMargin: string
  /** A first spend to quote, from which the pair's real rate is read. */
  probe: string
  /** The balance: a spend above it is not enough. */
  maxSpend: string
}): Promise<Solved<Q>> {
  const floor = parseUnits(amount, receiveDecimals)
  const max = parseUnits(maxSpend, spendDecimals)
  const ask = async (spend: bigint) => {
    const quote = await quoteAt(formatUnits(spend, spendDecimals))
    return {
      spend,
      quote,
      delivered: afterMargin(parseUnits(quote.outputAmount, receiveDecimals), floorMargin)
    }
  }
  let current = await ask(parseUnits(probe, spendDecimals) > max ? max : parseUnits(probe, spendDecimals))
  let lower = 0n
  let upper: { spend: bigint; quote: Q } | undefined
  for (let quotes = 1; ; quotes += 1) {
    if (current.delivered >= floor) {
      if (!upper || current.spend < upper.spend) {
        upper = { spend: current.spend, quote: current.quote }
      }
      if ((current.delivered - floor) * PPM <= floor * OVERSHOOT_PPM || upper.spend - lower <= 1n) {
        return { kind: 'ok', qty: formatUnits(upper.spend, spendDecimals), quote: upper.quote }
      }
    } else {
      lower = current.spend > lower ? current.spend : lower
      if (current.spend >= max) {
        return { kind: 'not-enough' }
      }
    }
    if (quotes >= MAX_QUOTES) {
      return upper
        ? { kind: 'ok', qty: formatUnits(upper.spend, spendDecimals), quote: upper.quote }
        : { kind: 'no-converge' }
    }
    // Scale by the rate just quoted, then keep the guess strictly between what is known to fall short and to suffice.
    let next =
      current.delivered > 0n
        ? (current.spend * floor + current.delivered - 1n) / current.delivered
        : current.spend * 2n
    const ceiling = upper ? upper.spend : max
    if (next <= lower || next >= ceiling) {
      next = upper ? (lower + upper.spend) / 2n : ceiling
    }
    if (next <= lower) {
      next = lower + 1n
    }
    current = await ask(next)
  }
}
