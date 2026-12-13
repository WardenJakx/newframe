import {
  FLASH_ANVIL_CBBTC_ADDRESS,
  FLASH_ANVIL_CHAIN_ID,
  FLASH_ANVIL_EURC_ADDRESS,
  FLASH_ANVIL_PAXG_ADDRESS,
  FLASH_NATIVE_ETH_TOKEN_ADDRESS,
  FLASH_USDC_ADDRESS
} from '@newframe/flash/constants'
import { REQUEST_CURRENCIES } from '@newframe/schema/requestCode'

import { networks } from './networks.ts'

/** Every currency, in the order the request code lists them and the pickers show them. */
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
  GOLD: { name: 'Gold', code: 'XAU', sign: '', suffix: ' oz', places: 4, noun: 'gold' },
  // Local currencies: a sign no other currency here shares; places as people write them.
  ARS: { name: 'Argentine peso', code: 'ARS', sign: 'AR$', suffix: '', places: 2, noun: 'pesos' },
  AUD: { name: 'Australian dollar', code: 'AUD', sign: 'A$', suffix: '', places: 2, noun: 'dollars' },
  BRL: { name: 'Brazilian real', code: 'BRL', sign: 'R$', suffix: '', places: 2, noun: 'reais' },
  GBP: { name: 'British pound', code: 'GBP', sign: '£', suffix: '', places: 2, noun: 'pounds' },
  CAD: { name: 'Canadian dollar', code: 'CAD', sign: 'CA$', suffix: '', places: 2, noun: 'dollars' },
  COP: { name: 'Colombian peso', code: 'COP', sign: 'COL$', suffix: '', places: 0, noun: 'pesos' },
  IDR: { name: 'Indonesian rupiah', code: 'IDR', sign: 'Rp', suffix: '', places: 0, noun: 'rupiah' },
  MYR: { name: 'Malaysian ringgit', code: 'MYR', sign: 'RM', suffix: '', places: 2, noun: 'ringgit' },
  MXN: { name: 'Mexican peso', code: 'MXN', sign: 'MX$', suffix: '', places: 2, noun: 'pesos' },
  SGD: { name: 'Singapore dollar', code: 'SGD', sign: 'S$', suffix: '', places: 2, noun: 'dollars' },
  ZAR: { name: 'South African rand', code: 'ZAR', sign: 'R', suffix: '', places: 2, noun: 'rand' },
  CHF: { name: 'Swiss franc', code: 'CHF', sign: 'CHF ', suffix: '', places: 2, noun: 'francs' }
}

const token = (chainId: number, address: string, symbol: string, decimals: number): Token => ({
  chainId,
  address: address.toLowerCase(),
  symbol,
  decimals,
  isNative: address.toLowerCase() === FLASH_NATIVE_ETH_TOKEN_ADDRESS
})

/**
 * The one token each currency is paid in, per network. A currency missing from a network is not paid, received or
 * priced there. The local currencies are on Base, and on Ethereum where Flash values and converts the token at its
 * currency (`bun run check:currencies`); Anvil has none.
 */
const tokens: Record<number, Partial<Record<Currency, Token>>> = {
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
    GOLD: token(8453, '0xe904AEA5E1b110c9174728fA2efFc8aeD19E98Ef', 'PAXG', 18),
    ARS: token(8453, '0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D', 'wARS', 18),
    // Forte's AUDF, not AUDD: on Base Flash values AUDD at about 60% of an Australian dollar (13 December 2026).
    AUD: token(8453, '0xd2a530170D71a9Cfe1651Fb468E2B98F7Ed7456b', 'AUDF', 6),
    BRL: token(8453, '0xE9185Ee218cae427aF7B9764A011bb89FeA761B4', 'BRZ', 18),
    GBP: token(8453, '0x27f6c8289550fCE67f6B50BeD1F519966aFE5287', 'tGBP', 18),
    CAD: token(8453, '0x16F93eBC5320C89EfC8701577efe49d14A276a06', 'CADD', 18),
    COP: token(8453, '0x8a1D45e102e886510e891d2Ec656a708991e2D76', 'wCOP', 18),
    IDR: token(8453, '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22', 'IDRX', 2),
    MYR: token(8453, '0x3eD03E95DD894235090B3d4A49E0C3239EDcE59e', 'MYRC', 18),
    MXN: token(8453, '0xF197FFC28c23E0309B5559e7a166f2c6164C80aA', 'MXNB', 6),
    SGD: token(8453, '0x0A4C9cb2778aB3302996A34BeFCF9a8Bc288C33b', 'XSGD', 6),
    ZAR: token(8453, '0xb755506531786C8aC63B756BaB1ac387bACB0C04', 'ZARP', 18),
    CHF: token(8453, '0xD4dD9e2F021BB459D5A5f6c24C12fE09c5D45553', 'ZCHF', 18)
  },
  // Not here, though their issuers are: the Argentine peso and the real (a hundred dollars' worth sells for 23% and 66%
  // less through Flash) and the rand (Flash values ZARP at 69% of a rand), measured 13 December 2026.
  1: {
    USD: token(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6),
    EUR: token(1, '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c', 'EURC', 6),
    BTC: token(1, '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 'cbBTC', 8),
    ETH: token(1, FLASH_NATIVE_ETH_TOKEN_ADDRESS, 'ETH', 18),
    GOLD: token(1, '0x45804880De22913dAFE09f4980848ECE6EcbAf78', 'PAXG', 18),
    AUD: token(1, '0x4cCe605eD955295432958d8951D0B176C10720d5', 'AUDD', 6),
    GBP: token(1, '0x27f6c8289550fCE67f6B50BeD1F519966aFE5287', 'tGBP', 18),
    CAD: token(1, '0x16F93eBC5320C89EfC8701577efe49d14A276a06', 'CADD', 18),
    COP: token(1, '0x8a1D45e102e886510e891d2Ec656a708991e2D76', 'wCOP', 18),
    MXN: token(1, '0xF197FFC28c23E0309B5559e7a166f2c6164C80aA', 'MXNB', 6),
    SGD: token(1, '0x70e8dE73cE538DA2bEEd35d14187F6959a8ecA96', 'XSGD', 6),
    CHF: token(1, '0xB58E61C3098d85632Df34EecfB899A1Ed80921cB', 'ZCHF', 18)
  }
}

/** The currency's token on a network; undefined where the network has none. */
export function tokenFor(currency: Currency, chainId: number): Token | undefined {
  return tokens[chainId]?.[currency]
}

/** The currency's token where it is known to be: throws, never pays, when the network does not have it. */
export function tokenIn(currency: Currency, chainId: number): Token {
  const found = tokenFor(currency, chainId)
  if (!found) {
    throw new Error(`${currency} is not on network ${chainId}`)
  }
  return found
}

export const isSupportedNetwork = (chainId: number) => chainId in tokens

/** The currency's tokens on the app's networks, in the app's order. */
export const tokensOf = (currency: Currency) =>
  networks.flatMap((network) => tokenFor(currency, network.chainId) ?? [])

/** The currencies this build pays, requests and prices: those on at least one of its networks. */
export const OFFERED_CURRENCIES = CURRENCIES.filter((currency) => tokensOf(currency).length > 0)

/**
 * Where a payment in the currency lands: the person's network when they have one, else the first network that has the
 * currency. Undefined when that network does not have it: the app never pays a currency where it does not exist.
 */
export function deliveryChain(chainId: number | null, currency: Currency) {
  const chosen = chainId ?? tokensOf(currency).at(0)?.chainId
  return chosen !== undefined && tokenFor(currency, chosen) ? chosen : undefined
}

export function currencyOfToken(chainId: number, address: string): Currency | undefined {
  const normalized = address.toLowerCase()
  return CURRENCIES.find((currency) => tokens[chainId]?.[currency]?.address === normalized)
}

export const tokenKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`
