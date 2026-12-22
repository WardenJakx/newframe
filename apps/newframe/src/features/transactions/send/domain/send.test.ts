import { expect, it } from 'bun:test'

import { Interface, MaxUint256, ZeroAddress } from 'ethers'

import { buildSendTransaction } from './send.ts'

const recipientAddress = '0x92d4Ba061336C223f774A23f9a385B7eAdFA64A6'
const token = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const erc20 = new Interface(['function transfer(address to, uint256 value)'])

it.each([1n, 25_000_000n, MaxUint256])(
  'sending %i units of a token pays the recipient and nobody else',
  (amount) => {
    expect(buildSendTransaction({ amount, asset: { address: token, chainId: 1 }, recipientAddress })).toEqual(
      {
        to: token,
        value: '0x0',
        data: erc20.encodeFunctionData('transfer', [recipientAddress, amount])
      }
    )
  }
)

it('sending the native currency carries the amount and no data', () => {
  const sent = buildSendTransaction({
    amount: 255n,
    asset: { address: ZeroAddress, chainId: 1 },
    recipientAddress
  })
  expect(sent).toEqual({ to: recipientAddress, value: '0xff' })
})
