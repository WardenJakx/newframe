import { portfolioGroups } from '@newframe/flash/portfolio'

import { matchFilter } from '../../../shared/domain/text.ts'
import type { BalanceSummary } from '../../asset-data/domain/balance/index.ts'

export interface PositionGroups {
  dust: BalanceSummary[]
  important: BalanceSummary[]
  secondary: BalanceSummary[]
  secondaryValue: number
}

export function createPositionGroups({
  balances,
  chains,
  query,
  selectedChainId
}: {
  balances: BalanceSummary[]
  chains: Record<string | number, { name?: string }>
  query: string
  selectedChainId: number
}): PositionGroups {
  const matched = balances.filter((balance) => {
    if (selectedChainId !== 0 && balance.chainId !== selectedChainId) {
      return false
    }
    const chainName = chains[balance.chainId]?.name ?? ''
    return matchFilter(query, [chainName, balance.name, balance.symbol])
  })
  return portfolioGroups(matched)
}
