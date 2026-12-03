import { FLASH_ANVIL_CHAIN_ID } from '@newframe/flash/constants'

export type Network = { chainId: number; name: string }

/** Anvil in harness builds; Base and Ethereum otherwise. The first is where payments land by default. */
export const networks: Network[] =
  process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1'
    ? [{ chainId: FLASH_ANVIL_CHAIN_ID, name: 'Anvil' }]
    : [
        { chainId: 8453, name: 'Base' },
        { chainId: 1, name: 'Ethereum' }
      ]

export function networkOf(chainId: number) {
  const network = networks.find((candidate) => candidate.chainId === chainId)
  if (!network) {
    throw new Error(`Network ${chainId} is not supported`)
  }
  return network
}
