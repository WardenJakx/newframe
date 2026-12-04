import { FetchRequest, JsonRpcProvider } from 'ethers'

import { rpcUrl } from '../config.ts'

/** No node call waits longer than this: a hung node must not hold a payment or a screen. */
export const NODE_TIMEOUT_MS = 15_000

/**
 * A provider for one network's node, every request bounded by `NODE_TIMEOUT_MS`. ethers' 250 ms answer cache is off:
 * a receipt read again right after the nonce is seen used must reach the node, not repeat the earlier "not mined".
 */
export function nodeProvider(chainId: number) {
  const request = new FetchRequest(rpcUrl(chainId))
  request.timeout = NODE_TIMEOUT_MS
  return new JsonRpcProvider(request, chainId, { staticNetwork: true, cacheTimeout: -1 })
}
