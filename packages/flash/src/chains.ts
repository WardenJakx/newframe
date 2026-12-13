import {
  FLASH_ANVIL_CHAIN_ID,
  FLASH_BASE_USDC_ADDRESS,
  FLASH_BASE_WETH_ADDRESS,
  FLASH_USDC_ADDRESS,
  FLASH_WETH_ADDRESS
} from './constants.ts'
import type { FlashRuntime } from './schemas.ts'

// Anvil is a fork of Ethereum, so it takes Ethereum's picture.
const ETHEREUM_ICON = 'https://chain-icons.s3.amazonaws.com/ethereum.png'

type FlashProfile = 'dev' | 'prod'

export interface FlashChainConfig {
  chainId: number
  order: number
  slug: string
  name: string
  /** The picture apps draw for the chain, as a badge on a token's icon. */
  icon: string
  profiles: readonly FlashProfile[]
  weth?: string | undefined
  usdc?: string | undefined
}

const FLASH_CHAIN_REGISTRY: readonly FlashChainConfig[] = [
  {
    chainId: 1,
    order: 0,
    slug: 'ethereum',
    name: 'Ethereum',
    icon: ETHEREUM_ICON,
    profiles: ['dev', 'prod'],
    weth: FLASH_WETH_ADDRESS,
    usdc: FLASH_USDC_ADDRESS
  },
  {
    chainId: 10,
    order: 1,
    slug: 'optimism',
    name: 'Optimism',
    icon: 'https://frame.nyc3.cdn.digitaloceanspaces.com/icons/optimism.svg',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 56,
    order: 2,
    slug: 'bsc',
    name: 'BNB Chain',
    icon: 'https://chain-icons.s3.amazonaws.com/bsc.png',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 137,
    order: 3,
    slug: 'polygon',
    name: 'Polygon',
    icon: 'https://frame.nyc3.cdn.digitaloceanspaces.com/icons/polygon.svg',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 999,
    order: 4,
    slug: 'hyperevm',
    name: 'HyperEVM',
    icon: 'https://chain-icons.s3.amazonaws.com/chainlist/999',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 8453,
    order: 5,
    slug: 'base',
    name: 'Base',
    icon: 'https://frame.nyc3.cdn.digitaloceanspaces.com/baseiconcolor.png',
    profiles: ['dev', 'prod'],
    weth: FLASH_BASE_WETH_ADDRESS,
    usdc: FLASH_BASE_USDC_ADDRESS
  },
  {
    chainId: 9745,
    order: 6,
    slug: 'plasma',
    name: 'Plasma',
    icon: 'https://chain-icons.s3.amazonaws.com/plasma.png',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 81457,
    order: 7,
    slug: 'blast',
    name: 'Blast',
    icon: 'https://chain-icons.s3.amazonaws.com/chainlist/81457',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 42161,
    order: 8,
    slug: 'arbitrum',
    name: 'Arbitrum',
    icon: 'https://frame.nyc3.cdn.digitaloceanspaces.com/icons/arbitrum.svg',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 43114,
    order: 9,
    slug: 'avalanche',
    name: 'Avalanche',
    icon: 'https://chain-icons.s3.amazonaws.com/avalanche.png',
    profiles: ['dev', 'prod']
  },
  {
    chainId: 143,
    order: 10,
    slug: 'monad',
    name: 'Monad',
    icon: 'https://chain-icons.s3.us-east-1.amazonaws.com/monad.png',
    profiles: ['dev', 'prod']
  },
  {
    chainId: FLASH_ANVIL_CHAIN_ID,
    order: 11,
    slug: 'anvil',
    name: 'Anvil',
    icon: ETHEREUM_ICON,
    profiles: ['dev'],
    weth: FLASH_WETH_ADDRESS,
    usdc: FLASH_USDC_ADDRESS
  }
]

function flashProfile(runtime: FlashRuntime): FlashProfile {
  return runtime.profile === 'dev' || runtime.isDev === true || runtime.environment === 'development'
    ? 'dev'
    : 'prod'
}

export function getFlashChainConfig(chainId: number) {
  return FLASH_CHAIN_REGISTRY.find((config) => config.chainId === Number(chainId))
}

export function getFlashSupportedChainIds(runtime: FlashRuntime = {}): number[] {
  const profile = flashProfile(runtime)
  return FLASH_CHAIN_REGISTRY.filter((config) => config.profiles.includes(profile)).map(
    (config) => config.chainId
  )
}

export function isFlashChainSupported(chainId: number, runtime: FlashRuntime = {}) {
  return getFlashSupportedChainIds(runtime).includes(Number(chainId))
}

export function getFlashChainSlug(chainId: number) {
  return getFlashChainConfig(chainId)?.slug ?? ''
}

export function getFlashChainName(chainId: number) {
  return getFlashChainConfig(chainId)?.name ?? ''
}

export function getFlashChainIcon(chainId: number) {
  return getFlashChainConfig(chainId)?.icon ?? ''
}

export function getFlashChainIdFromSlug(slug: string) {
  return FLASH_CHAIN_REGISTRY.find((config) => config.slug === slug.trim().toLowerCase())?.chainId
}

export function getFlashDefaultChainId(runtime: FlashRuntime = {}, availableChainIds?: readonly number[]) {
  const supported = getFlashSupportedChainIds(runtime)
  const available = (availableChainIds ?? [])
    .map(Number)
    .filter((chainId) => Number.isInteger(chainId) && supported.includes(chainId))

  if (flashProfile(runtime) === 'dev' && available.includes(FLASH_ANVIL_CHAIN_ID)) {
    return FLASH_ANVIL_CHAIN_ID
  }

  return (
    available.at(0) ??
    (flashProfile(runtime) === 'dev' ? FLASH_ANVIL_CHAIN_ID : supported.at(0)) ??
    FLASH_ANVIL_CHAIN_ID
  )
}
