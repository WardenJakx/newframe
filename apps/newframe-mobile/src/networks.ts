import {
  FLASH_ANVIL_CHAIN_ID,
  FLASH_ANVIL_SETTLEMENT_ADDRESS,
  FLASH_BASE_WETH_ADDRESS,
  FLASH_WETH_ADDRESS
} from '@newframe/flash/constants'

export type Network = {
  chainId: number
  name: string
  /**
   * Flash's order contract: the `verifyingContract` the phone's orders must name and the only spender it approves.
   * Pinned only where measured; a network without one cannot pay through a conversion.
   */
  flashContract?: string
  wrappedEther: string
}

/** Anvil in harness builds; Base and Ethereum otherwise. The first is where payments land by default. */
export const networks: Network[] =
  process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1'
    ? [
        {
          chainId: FLASH_ANVIL_CHAIN_ID,
          name: 'Anvil',
          // The harness's mock settlement.
          flashContract: FLASH_ANVIL_SETTLEMENT_ADDRESS,
          wrappedEther: FLASH_WETH_ADDRESS
        }
      ]
    : [
        {
          chainId: 8453,
          name: 'Base',
          // The verifyingContract a live Flash quote on Base named.
          flashContract: '0x5d00000873b6BF41539e6f5365B0Ff7d3c368f78',
          wrappedEther: FLASH_BASE_WETH_ADDRESS
        },
        {
          chainId: 1,
          name: 'Ethereum',
          // No live Ethereum quote seen yet: the same address holds identical contract code on Ethereum as on Base.
          // If a live Ethereum quote names another contract, the check refuses it and nothing moves.
          flashContract: '0x5d00000873b6BF41539e6f5365B0Ff7d3c368f78',
          wrappedEther: FLASH_WETH_ADDRESS
        }
      ]

export function networkOf(chainId: number) {
  const network = networks.find((candidate) => candidate.chainId === chainId)
  if (!network) {
    throw new Error(`Network ${chainId} is not supported`)
  }
  return network
}
