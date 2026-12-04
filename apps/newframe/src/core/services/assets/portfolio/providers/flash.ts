import type { createFlashApi } from '@newframe/flash/api'
import { FLASH_NATIVE_ETH_TOKEN_ADDRESS } from '@newframe/flash/constants'
import { loadFlashHoldings } from '@newframe/flash/portfolio'

import { NATIVE_CURRENCY } from '../../../../../features/tokens/domain/constants.ts'
import type { Address } from '../../../../../shared/domain/address.ts'
import { formatUnits } from '../../../../../shared/domain/units.ts'
import type { PortfolioChainImage, PortfolioProvider, PortfolioSnapshot } from '../types.ts'

type FlashBalancesApi = Pick<ReturnType<typeof createFlashApi>, 'balances'>

interface FlashProviderOptions {
  api: FlashBalancesApi
}

/** Flash names a native coin 0xeeee…; the store names it the zero address. */
export const storeAddress = (address: string) =>
  address === FLASH_NATIVE_ETH_TOKEN_ADDRESS ? NATIVE_CURRENCY : address

export default class FlashPortfolioProvider implements PortfolioProvider {
  readonly rateSource = 'flash'
  private readonly api: FlashBalancesApi

  constructor({ api }: FlashProviderOptions) {
    this.api = api
  }

  async getWalletPortfolio(address: Address, chainIds: number[]): Promise<PortfolioSnapshot> {
    const snapshot: PortfolioSnapshot = { tokens: [], balances: [], assetRates: [] }
    for (const holding of await loadFlashHoldings(this.api, address, chainIds)) {
      const address = holding.isNative ? NATIVE_CURRENCY : holding.address
      snapshot.balances.push({
        address,
        chainId: holding.chainId,
        balance: `0x${holding.quantity.toString(16)}`,
        displayBalance: formatUnits(holding.quantity, holding.decimals)
      })
      if (!holding.isNative && holding.decimals > 0) {
        snapshot.tokens.push({
          address,
          chainId: holding.chainId,
          name: holding.symbol || address,
          symbol: holding.symbol || address,
          decimals: holding.decimals,
          logoURI: holding.imageUrl
        })
      }
      if (holding.rate) {
        snapshot.assetRates.push({ ...holding.rate, address })
      }
    }
    return snapshot
  }

  async getChainImage(): Promise<PortfolioChainImage | undefined> {
    return undefined
  }
}
