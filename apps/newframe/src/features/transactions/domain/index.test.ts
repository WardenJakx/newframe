import { describe, expect, it } from 'bun:test'

import { MaxUint256 } from 'ethers'

import {
  getPaidTransactionFee,
  getTransactionEffects,
  getTransactionIntent,
  normalizeChainId
} from './index.ts'

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const party = '0x0000000000000000000000000000000000001337'
const stranger = '0x0000000000000000000000000000000000002222'
const unlimited = `0x${MaxUint256.toString(16)}`

/** The same call as a recognized action, and as calldata decoded without recognizing the token. */
const recognized = (kind: 'transfer' | 'approve', amount: bigint) => ({
  data: { to: usdc },
  recognizedActions: [
    {
      id: `erc20:${kind}`,
      data: {
        amount: `0x${amount.toString(16)}`,
        contract: usdc,
        decimals: 6,
        symbol: 'USDC',
        [kind === 'transfer' ? 'recipient' : 'spender']: { address: party }
      }
    }
  ]
})
const decoded = (kind: 'transfer' | 'approve', amount: bigint) => ({
  data: { to: usdc },
  tokenData: { decimals: 6, name: 'USD Coin', symbol: 'USDC' },
  decodedData: {
    method: kind,
    signature: `${kind}(address,uint256)`,
    args: [{ value: party }, { value: amount.toString() }]
  }
})

describe('what a transaction is said to do', () => {
  it.each([
    ['recognized', recognized],
    ['only decoded', decoded]
  ])('names the token, the amount and who receives it when %s', (_how, call) => {
    expect(getTransactionIntent(call('transfer', 5n)).title).toBe('Send USDC')
    expect(getTransactionEffects(call('transfer', 25_000_000n))).toMatchObject([
      {
        kind: 'erc20',
        direction: 'out',
        amount: '0x17d7840',
        decimals: 6,
        assetAddress: usdc,
        counterparty: { address: party }
      }
    ])

    expect(getTransactionIntent(call('approve', 5n)).title).toBe('Approve USDC')
    expect(getTransactionEffects(call('approve', 5n))).toMatchObject([
      { kind: 'allowance', direction: 'neutral', amount: '0x5', spenderAddress: party, detail: 'For spender' }
    ])

    expect(getTransactionIntent(call('approve', 0n)).title).toBe('Revoke USDC allowance')
    expect(getTransactionEffects(call('approve', 0n))).toMatchObject([{ label: 'Allowance revoked' }])
  })

  it('says when an approval has no limit', () => {
    expect(getTransactionEffects(recognized('approve', MaxUint256))).toMatchObject([
      { amount: unlimited, detail: 'Unlimited for spender' }
    ])
  })

  it('shows the native currency sent along with a call', () => {
    const request = { ...recognized('approve', 5n), data: { to: usdc, value: '0xde0b6b3a7640000' } }
    expect(getTransactionEffects(request, 'POL')).toMatchObject([
      { kind: 'native', direction: 'out', amount: '0xde0b6b3a7640000', decimals: 18, symbol: 'POL' },
      { kind: 'allowance' }
    ])
  })

  it('keeps an approval in view when the simulation does not mention it', () => {
    const spent = {
      id: 'spent',
      kind: 'erc20',
      direction: 'out',
      label: 'Asset out',
      amount: '0x1',
      symbol: 'Token',
      assetAddress: usdc.toLowerCase()
    } as const
    const elsewhere = {
      ...spent,
      id: 'elsewhere',
      kind: 'allowance',
      direction: 'neutral',
      spenderAddress: stranger
    } as const
    const observed = { ...elsewhere, id: 'observed', spenderAddress: party, amount: '0x5' }
    const effects = (...simulated: Array<typeof spent | typeof elsewhere | typeof observed>) =>
      getTransactionEffects({
        ...recognized('approve', 5n),
        simulation: { status: 'success', effects: simulated }
      }).map(({ id }) => id)

    expect(effects(spent)).toEqual(['spent', 'erc20-approval-0'])
    expect(effects(elsewhere)).toEqual(['elsewhere', 'erc20-approval-0'])
    expect(effects(observed)).toEqual(['observed'])
  })

  it('reads a simulated amount with the real decimals of the token', () => {
    const [effect] = getTransactionEffects({
      ...recognized('transfer', 5n),
      simulation: {
        status: 'success',
        effects: [
          {
            id: 'simulated',
            kind: 'erc20',
            direction: 'out',
            label: 'Asset out',
            amount: '0x5',
            decimals: 18,
            symbol: 'Token',
            assetAddress: usdc.toLowerCase()
          }
        ]
      }
    })
    expect(effect).toMatchObject({ id: 'simulated', decimals: 6, symbol: 'USDC' })
  })
})

it('the fee paid is the gas used at the price paid, not the price offered', () => {
  const request = { data: { gasPrice: '0xffffffffff' } }
  const receipt = { gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00' }
  expect(getPaidTransactionFee({ ...request, tx: { receipt } })).toBe(
    `0x${(21_000n * 10n ** 9n).toString(16)}`
  )
  expect(getPaidTransactionFee({ ...request, tx: {} })).toBeUndefined()
})

describe('the chain a transaction names', () => {
  const transaction = { from: party, to: party } as never as Parameters<typeof normalizeChainId>[0]
  const named = (chainId: unknown, target?: number) =>
    normalizeChainId({ ...transaction, chainId: chainId as string }, target).chainId

  it('may be a number or a string, and is optional', () => {
    expect(['0xA', '10', 10].map((chainId) => named(chainId, 10))).toEqual(['0xa', '0xa', '0xa'])
    expect(normalizeChainId(transaction, 10)).toBe(transaction)
  })

  it.each(['0x1', 'a', '0x', '10n', {}])(
    'is refused when it is %p and the request is for chain 10',
    (chainId) => {
      expect(() => named(chainId, 10)).toThrow('Chain for transaction')
    }
  )
})
