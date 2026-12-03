import {
  FLASH_ANVIL_CBBTC_ADDRESS,
  FLASH_ANVIL_CHAIN_ID,
  FLASH_ANVIL_EURC_ADDRESS,
  FLASH_ANVIL_PAXG_ADDRESS,
  FLASH_NATIVE_ETH_TOKEN_ADDRESS,
  FLASH_USDC_ADDRESS
} from '@newframe/flash/constants'
import { REQUEST_CURRENCIES } from '@newframe/schema/requestCode'

/** The five currencies, in the order the request code lists them. */
export const CURRENCIES = REQUEST_CURRENCIES
export type Currency = (typeof CURRENCIES)[number]

export type Token = { chainId: number; address: string; symbol: string; decimals: number; isNative: boolean }

type CurrencyInfo = {
  name: string
  code: string
  /** Written before the amount; gold is written after, as ounces. */
  sign: string
  suffix: string
  /** Decimals shown for amounts. */
  places: number
  noun: string
}

export const currencyInfo: Record<Currency, CurrencyInfo> = {
  USD: { name: 'US dollar', code: 'USD', sign: '$', suffix: '', places: 2, noun: 'dollars' },
  EUR: { name: 'Euro', code: 'EUR', sign: '€', suffix: '', places: 2, noun: 'euros' },
  BTC: { name: 'Bitcoin', code: 'BTC', sign: '₿', suffix: '', places: 5, noun: 'bitcoin' },
  ETH: { name: 'Ether', code: 'ETH', sign: 'Ξ', suffix: '', places: 4, noun: 'ether' },
  GOLD: { name: 'Gold', code: 'XAU', sign: '', suffix: ' oz', places: 4, noun: 'gold' }
}

const token = (chainId: number, address: string, symbol: string, decimals: number): Token => ({
  chainId,
  address: address.toLowerCase(),
  symbol,
  decimals,
  isNative: address.toLowerCase() === FLASH_NATIVE_ETH_TOKEN_ADDRESS
})

/** The one token each currency is paid in, per network. */
const tokens: Record<number, Record<Currency, Token>> = {
  [FLASH_ANVIL_CHAIN_ID]: {
    USD: token(FLASH_ANVIL_CHAIN_ID, FLASH_USDC_ADDRESS, 'USDC', 6),
    EUR: token(FLASH_ANVIL_CHAIN_ID, FLASH_ANVIL_EURC_ADDRESS, 'EURC', 6),
    BTC: token(FLASH_ANVIL_CHAIN_ID, FLASH_ANVIL_CBBTC_ADDRESS, 'cbBTC', 8),
    ETH: token(FLASH_ANVIL_CHAIN_ID, FLASH_NATIVE_ETH_TOKEN_ADDRESS, 'ETH', 18),
    GOLD: token(FLASH_ANVIL_CHAIN_ID, FLASH_ANVIL_PAXG_ADDRESS, 'PAXG', 18)
  },
  8453: {
    USD: token(8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 6),
    EUR: token(8453, '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42', 'EURC', 6),
    BTC: token(8453, '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 'cbBTC', 8),
    ETH: token(8453, FLASH_NATIVE_ETH_TOKEN_ADDRESS, 'ETH', 18),
    GOLD: token(8453, '0xe904AEA5E1b110c9174728fA2efFc8aeD19E98Ef', 'PAXG', 18)
  },
  1: {
    USD: token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6),
    EUR: token(1, '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c', 'EURC', 6),
    BTC: token(1, '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 'cbBTC', 8),
    ETH: token(1, FLASH_NATIVE_ETH_TOKEN_ADDRESS, 'ETH', 18),
    GOLD: token(1, '0x45804880De22913dAFE09f4980848ECE6EcbAf78', 'PAXG', 18)
  }
}

export function tokenFor(currency: Currency, chainId: number) {
  return tokens[chainId][currency]
}

export const isSupportedNetwork = (chainId: number) => chainId in tokens

export function currencyOfToken(chainId: number, address: string): Currency | undefined {
  const normalized = address.toLowerCase()
  return CURRENCIES.find((currency) => tokens[chainId]?.[currency].address === normalized)
}

export const tokenKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`
