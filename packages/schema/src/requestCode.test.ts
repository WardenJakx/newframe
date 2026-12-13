import { expect, it } from 'bun:test'

import { formatRequestCode, parseRequestCode } from './requestCode.ts'

it('round-trips a request code as a newframe: link and refuses anything else', () => {
  const code = {
    v: 1 as const,
    recipient: '0x91d26f0e4a11c07b52e98a3d77b00c4fe1d533bf',
    currency: 'USD' as const,
    amount: '4.50',
    note: 'Coffee',
    name: 'Corner Coffee'
  }
  const link = formatRequestCode(code)
  expect(link.startsWith('newframe:0x91d2')).toBe(true)
  expect(parseRequestCode(link)).toEqual(code)
  expect(parseRequestCode(link.replace('currency=USD', 'currency=JPY'))).toBeUndefined()
  expect(parseRequestCode(link.replace('v=1', 'v=2'))).toBeUndefined()
  expect(parseRequestCode('ethereum:0x91d26f0e4a11c07b52e98a3d77b00c4fe1d533bf')).toBeUndefined()
  expect(parseRequestCode(link.replace('currency=USD', 'currency=GBP'))?.currency).toBe('GBP')
})
