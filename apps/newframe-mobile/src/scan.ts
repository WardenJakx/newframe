import { parseQuery, parseRequestCode, type RequestCode } from '@newframe/schema/requestCode'
import { formatUnits, getAddress, isAddress } from 'ethers'

import { CURRENCIES, currencyOfToken, tokenFor } from './currencies.ts'

type Scanned = { kind: 'import' } | { kind: 'request'; code: RequestCode } | { kind: 'unknown' }

/** One scanner reads Newframe request codes, the desktop import, plain addresses and EIP-681 links from other wallets. */
export function readScan(text: string): Scanned {
  const value = text.trim()
  if (value.toLowerCase().startsWith('ur:bytes/')) {
    return { kind: 'import' }
  }
  const code = parseRequestCode(value)
  if (code) {
    return { kind: 'request', code }
  }
  if (isAddress(value)) {
    return { kind: 'request', code: { v: 1, recipient: getAddress(value), currency: CURRENCIES[0] } }
  }
  // EIP-681: ethereum:<address>[@chain][?value=wei] or ethereum:<token>[@chain]/transfer?address=<to>&uint256=<amount>
  const eip681 = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d+))?(\/transfer)?(?:\?(.*))?$/.exec(value)
  if (!eip681) {
    return { kind: 'unknown' }
  }
  const [, target, chain, transfer, query] = eip681 as unknown as [
    string,
    string,
    string | undefined,
    string | undefined,
    string | undefined
  ]
  const params = parseQuery(query ?? '')
  const chainId = chain ? Number(chain) : undefined
  if (!transfer) {
    const wei = params.value
    return {
      kind: 'request',
      code: {
        v: 1,
        recipient: getAddress(target),
        currency: wei ? 'ETH' : CURRENCIES[0],
        ...(wei && /^\d+$/.test(wei) ? { amount: formatUnits(wei, 18) } : {}),
        ...(chainId ? { network: chainId } : {})
      }
    }
  }
  const recipient = params.address
  const currency = chainId ? currencyOfToken(chainId, target) : undefined
  if (!recipient || !isAddress(recipient) || !currency || !chainId) {
    return { kind: 'unknown' }
  }
  const raw = params.uint256
  return {
    kind: 'request',
    code: {
      v: 1,
      recipient: getAddress(recipient),
      currency,
      network: chainId,
      ...(raw && /^\d+$/.test(raw) ? { amount: formatUnits(raw, tokenFor(currency, chainId).decimals) } : {})
    }
  }
}
