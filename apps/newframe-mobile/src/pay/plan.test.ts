import { describe, expect, it } from 'bun:test'

import { tokenFor } from '../currencies.ts'
import type { Holding } from '../data/flash.ts'
import { networks } from '../networks.ts'
import { heldAmount, heldBalance, payWithOptions } from './plan.ts'

const chainId = networks[0].chainId
const ether = tokenFor('ETH', chainId)
const holding = (overrides: Partial<Holding>): Holding => ({
  chainId,
  address: ether.address,
  symbol: 'ETH',
  decimals: 18,
  isNative: true,
  balance: 1,
  amount: '1',
  usd: 2000,
  hasPrice: true,
  imageUrl: '',
  ...overrides
})

describe('what pays', () => {
  // Ether on Arbitrum has the same native address as ether on the app's network: only the chain tells them apart.
  const elsewhere = holding({ chainId: 42161, balance: 5, amount: '5', usd: 10_000 })
  const here = holding({})

  it('a holding off the app’s networks counts in no amount the phone can pay', () => {
    expect(heldAmount([elsewhere], 'ETH')).toBe(0)
    expect(heldAmount([elsewhere, here], 'ETH')).toBe(1)
    expect(heldBalance([elsewhere], 'ETH', '0.5', null)).toBeUndefined()
    expect(heldBalance([elsewhere, here], 'ETH', '0.5', null)).toBe(here)
  })

  it('is never offered to pay with', () => {
    expect(payWithOptions([elsewhere, here], 'USD', chainId)).toEqual([here])
  })
})
