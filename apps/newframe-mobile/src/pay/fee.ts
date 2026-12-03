import { useQuery } from '@tanstack/react-query'
import { JsonRpcProvider } from 'ethers'

import { rpcUrl } from '../config.ts'
import { tokenFor, tokenKey } from '../currencies.ts'
import { usePrices } from '../data/prices.ts'
import { transferTransaction } from './check.ts'
import type { Review } from './review.ts'

/** The network fee of a plain transfer, in dollars. Network fees are assumed payable; a payment that cannot pay fails. */
export function useTransferFee(review: Review | undefined) {
  const prices = usePrices((state) => state.prices)
  return useQuery({
    queryKey: [
      'fee',
      review?.payer.address,
      review?.recipient.address,
      review?.receive.address,
      review?.amount
    ],
    enabled: review !== undefined && review.conversion === undefined,
    queryFn: async () => {
      if (!review) {
        return null
      }
      const chainId = review.receive.chainId
      const provider = new JsonRpcProvider(rpcUrl(chainId), chainId, { staticNetwork: true })
      try {
        const [gas, fees] = await Promise.all([
          provider.estimateGas({ ...transferTransaction(review), from: review.payer.address }),
          provider.getFeeData()
        ])
        const wei = gas * (fees.maxFeePerGas ?? fees.gasPrice ?? 0n)
        const etherPrice = prices[tokenKey(chainId, tokenFor('ETH', chainId).address)]
        // Without an ether price the fee cannot be put in money: say so rather than call it tiny.
        return etherPrice ? (Number(wei) / 1e18) * etherPrice : null
      } finally {
        provider.destroy()
      }
    }
  })
}
