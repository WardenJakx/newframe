import { expect, it } from 'bun:test'

import type { ActivityRow } from '../db.ts'
import { fillTransaction, payerOf } from './payer.ts'

const contract = '0x0000000000000000000000000000000000005e77'
const main = '0xbcd4042de499d14e55001ccbb24a551f3b954096'
const savings = '0x71be63f3384f5fb98995898a86b02fb2426c5788'
const stranger = '0x2546bcd3c84621e976d8185a91a922ae77ecec30'
const fill = `0x${'ab'.repeat(32)}`

const sent = (change: Partial<ActivityRow> = {}): ActivityRow => ({
  id: 'row',
  kind: 'sent',
  account: main,
  counterparty: savings,
  amount: '3',
  currency: 'EUR',
  chainId: 31337,
  note: '',
  status: 'sent',
  detail: JSON.stringify({ orderId: 'order', fillTx: fill }),
  createdAt: 0,
  ...change
})
const delivered = { from: contract, to: savings, currency: 'EUR', chainId: 31337, transactionHash: fill }

it('names a plain transfer by its sender', () => {
  expect(payerOf({ ...delivered, from: stranger }, contract, [sent()])).toBe(stranger)
})

it("names this phone's account only for the fill of its own order", () => {
  expect(payerOf(delivered, contract, [sent()])).toBe(main)
})

it('names no one for any other delivery by the order contract', () => {
  // Someone else paid Savings through Flash, after Main once paid Savings the same way.
  const other = { ...delivered, transactionHash: `0x${'cd'.repeat(32)}` }
  expect(payerOf(other, contract, [sent()])).toBe('')
  // A payment still sending, failed, or with no fill reported, is no evidence either.
  expect(payerOf(delivered, contract, [sent({ status: 'sending' })])).toBe('')
  expect(payerOf(delivered, contract, [sent({ status: 'failed' })])).toBe('')
  expect(payerOf(delivered, contract, [sent({ detail: JSON.stringify({ orderId: 'order' }) })])).toBe('')
  expect(payerOf(delivered, contract, [sent({ counterparty: stranger })])).toBe('')
  expect(payerOf(delivered, contract, [sent({ currency: 'USD' })])).toBe('')
})

it("reads an order's fill transaction only when it is one", () => {
  expect(fillTransaction({ fillTransactionHash: fill.toUpperCase().replace('0X', '0x') })).toBe(fill)
  expect(fillTransaction({ fillTransactionHash: null })).toBeUndefined()
  expect(fillTransaction({ fillTransactionHash: '0x12' })).toBeUndefined()
})
