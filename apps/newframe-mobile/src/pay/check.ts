import { getFlashChainConfig } from '@newframe/flash/chains'
import { FLASH_NATIVE_ETH_TOKEN_ADDRESS } from '@newframe/flash/constants'
import { flashObject, flashTypedDataChainId } from '@newframe/flash/execution'
import { Interface, getAddress, parseUnits } from 'ethers'

import type { Review } from './review.ts'

/** Thrown before Face ID when what would be signed differs from what the person saw. */
export class PayloadMismatch extends Error {}

const erc20 = new Interface(['function transfer(address to, uint256 amount) returns (bool)'])
const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
const NATIVE_OUT = [FLASH_NATIVE_ETH_TOKEN_ADDRESS, '0x0000000000000000000000000000000000000000']

function ensure(condition: boolean, field: string): asserts condition {
  if (!condition) {
    throw new PayloadMismatch(`The ${field} to be signed differs from the review. Nothing was sent.`)
  }
}

/** The plain transfer for a review: the token's `transfer`, or ether straight to the recipient. */
export function transferTransaction(review: Review) {
  const amount = parseUnits(review.amount, review.receive.decimals)
  return review.receive.isNative
    ? { to: getAddress(review.recipient.address), data: '0x', value: amount }
    : {
        to: getAddress(review.receive.address),
        data: erc20.encodeFunctionData('transfer', [getAddress(review.recipient.address), amount]),
        value: 0n
      }
}

/** Every field of a transfer that will be signed, read back from its bytes. */
export function checkTransfer(review: Review, transaction: { to: string; data: string; value: bigint }) {
  const amount = parseUnits(review.amount, review.receive.decimals)
  ensure(review.spend.address === review.receive.address && review.spendAmount === review.amount, 'amount')
  if (review.receive.isNative) {
    ensure(same(transaction.to, review.recipient.address), 'recipient')
    ensure(transaction.value === amount && transaction.data === '0x', 'amount')
    return
  }
  ensure(same(transaction.to, review.receive.address), 'currency')
  const decoded = erc20.decodeFunctionData('transfer', transaction.data)
  ensure(same(decoded[0], review.recipient.address), 'recipient')
  ensure(decoded[1] === amount && transaction.value === 0n, 'amount')
}

/**
 * Every field of a Flash order the phone can read, against the review: network, payer, recipient (same network only;
 * across networks Flash holds it), both tokens, and that the amount spent is the cost shown. The quote must also
 * deliver the typed amount after the margin.
 */
export function checkConversion(review: Review) {
  const conversion = review.conversion
  ensure(conversion !== undefined, 'order')
  const { quote, orderTypedData } = conversion
  const message = flashObject(flashObject(orderTypedData).message)
  ensure(flashTypedDataChainId(orderTypedData, 0) === review.spend.chainId, 'network')
  ensure(same(message.funder ?? message.swapper, review.payer.address), 'payer')

  const spendToken = review.spend.isNative
    ? (getFlashChainConfig(review.spend.chainId)?.weth ?? '')
    : review.spend.address
  ensure(same(message.fromToken, spendToken), 'currency paid with')
  ensure(
    String(message.fromAmount) === parseUnits(review.spendAmount, review.spend.decimals).toString(),
    'amount'
  )
  ensure(
    parseUnits(quote.inputAmount, review.spend.decimals) ===
      parseUnits(review.spendAmount, review.spend.decimals),
    'amount'
  )
  if (!review.crossNetwork) {
    ensure(same(message.recipient, review.recipient.address), 'recipient')
    ensure(
      review.receive.isNative
        ? NATIVE_OUT.some((native) => same(message.toToken, native))
        : same(message.toToken, review.receive.address),
      'currency'
    )
  }
  const delivered = parseUnits(quote.outputAmount, review.receive.decimals)
  const floor = parseUnits(review.amount, review.receive.decimals)
  const marginPpm = BigInt(Math.round(review.floorMargin * 1_000_000))
  ensure(delivered * (1_000_000n - marginPpm) >= floor * 1_000_000n, 'amount delivered')
}
