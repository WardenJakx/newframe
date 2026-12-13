import { parseQuery, parseRequestCode, type RequestCode } from '@newframe/schema/requestCode'
import { formatUnits } from 'ethers'

import { ADDRESS_REFUSED, AMOUNT_REFUSED, payableAddress, payableAmount } from './address.ts'
import { currencyInfo, currencyOfToken, deliveryChain, isSupportedNetwork, tokenFor } from './currencies.ts'
import { networkOf, networks } from './networks.ts'

type Scanned =
  | { kind: 'import' }
  | { kind: 'request'; code: RequestCode }
  | { kind: 'refused'; reason: string }

/** EIP-681's default network when a link names none. */
const EIP681_DEFAULT_CHAIN = 1

function eip681(value: string): RequestCode | string | undefined {
  // ethereum:<address>[@chain][?value=wei] or ethereum:<token>[@chain]/transfer?address=<to>&uint256=<amount>
  const match = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d+))?(\/transfer)?(?:\?(.*))?$/.exec(value)
  if (!match) {
    return undefined
  }
  const [, target, chain, transfer, query] = match as unknown as [
    string,
    string,
    string | undefined,
    string | undefined,
    string | undefined
  ]
  let params: Record<string, string>
  try {
    params = parseQuery(query ?? '')
  } catch {
    return 'This code is not readable.'
  }
  const chainId = chain ? Number(chain) : EIP681_DEFAULT_CHAIN
  if (!transfer) {
    const wei = params.value
    const recipient = payableAddress(target)
    if (!recipient) {
      return ADDRESS_REFUSED
    }
    return {
      v: 1,
      recipient,
      currency: wei ? 'ETH' : 'USD',
      network: chainId,
      ...(wei && /^\d+$/.test(wei) ? { amount: formatUnits(wei, 18) } : {})
    }
  }
  const currency = isSupportedNetwork(chainId) ? currencyOfToken(chainId, target) : undefined
  const token = currency && tokenFor(currency, chainId)
  if (!currency || !token) {
    return 'This code asks for a currency Newframe does not pay.'
  }
  const recipient = payableAddress(params.address)
  if (!recipient) {
    return ADDRESS_REFUSED
  }
  const raw = params.uint256
  return {
    v: 1,
    recipient,
    currency,
    network: chainId,
    // `15000`, not ethers' `15000.0`: a whole amount fits a currency written without places.
    ...(raw && /^\d+$/.test(raw) ? { amount: formatUnits(raw, token.decimals).replace(/\.0$/, '') } : {})
  }
}

/**
 * One scanner reads Newframe request codes, the desktop import, plain addresses and EIP-681 links from other wallets.
 * A code is refused, never half-read: an expired one, one on a network this app does not pay on, one in a currency
 * its network (or, naming none, every network) does not have, one whose amount has more places than its currency
 * shows (review would round what is paid exactly).
 */
export function readScan(text: string, now = Date.now()): Scanned {
  const value = text.trim()
  if (value.toLowerCase().startsWith('ur:bytes/')) {
    return { kind: 'import' }
  }
  let code: RequestCode | undefined
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) {
    code = { v: 1, recipient: value, currency: 'USD' }
  } else if (value.startsWith('newframe:')) {
    code = parseRequestCode(value)
    if (!code) {
      return { kind: 'refused', reason: 'This Newframe code is not readable.' }
    }
  } else {
    const read = eip681(value)
    if (typeof read === 'string') {
      return { kind: 'refused', reason: read }
    }
    code = read
  }
  if (!code) {
    return { kind: 'refused', reason: 'This is not a payment code.' }
  }
  const recipient = payableAddress(code.recipient)
  if (!recipient) {
    return { kind: 'refused', reason: ADDRESS_REFUSED }
  }
  code = { ...code, recipient }
  if (code.amount !== undefined && !payableAmount(code.amount)) {
    return { kind: 'refused', reason: AMOUNT_REFUSED }
  }
  if (code.expires !== undefined && code.expires * 1000 < now) {
    return { kind: 'refused', reason: 'This request has expired.' }
  }
  if (code.network !== undefined && !networks.some((network) => network.chainId === code.network)) {
    return { kind: 'refused', reason: 'This code is for a network Newframe does not pay on.' }
  }
  if (deliveryChain(code.network ?? null, code.currency) === undefined) {
    const { name } = currencyInfo[code.currency]
    return {
      kind: 'refused',
      reason:
        code.network === undefined
          ? `This code asks for ${name}, which Newframe does not pay.`
          : `This code asks for ${name} on ${networkOf(code.network).name}, where Newframe does not pay it.`
    }
  }
  const places = code.amount?.split('.')[1]?.length ?? 0
  if (places > currencyInfo[code.currency].places) {
    return { kind: 'refused', reason: 'This code asks for an amount more exact than its currency shows.' }
  }
  return { kind: 'request', code }
}
