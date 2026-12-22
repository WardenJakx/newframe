import { expect, it } from 'bun:test'

import { parseSafeAddressBookCsv } from './safeCsv.ts'

const alice = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const treasury = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const quoted = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'

it('reads each address of a Safe export once, under its first name', () => {
  const csv = [
    '\uFEFF Name ,chainId,ADDRESS',
    `  Alice ,1,${alice.toLowerCase()}`,
    `Mallory,10,${alice}`,
    `"Treasury, main",1,${treasury}`,
    `"Two\r\nlines, ""quoted""",1,${quoted}`,
    ''
  ].join('\r\n')
  expect(parseSafeAddressBookCsv(csv)).toEqual({
    entries: [
      { address: alice, name: 'Alice' },
      { address: treasury, name: 'Treasury, main' },
      { address: quoted, name: 'Two\r\nlines, "quoted"' }
    ],
    rows: 4,
    invalidRows: 0
  })
})

it('counts and leaves out rows it cannot trust', () => {
  // One character of the checksum is wrong, as when an address was altered by hand.
  const altered = alice.replace('dA6B', 'DA6B')
  const rows = [
    `Typo,${altered}`,
    'Short,0x1234',
    `   ,${treasury}`,
    'No address',
    `${'x'.repeat(60)},${quoted}`
  ]
  expect(parseSafeAddressBookCsv(`name,address\n${rows.join('\n')}`)).toEqual({
    entries: [{ address: quoted, name: 'x'.repeat(50) }],
    rows: 5,
    invalidRows: 4
  })
  expect(parseSafeAddressBookCsv(`label,address\nAlice,${alice}`)).toEqual({
    entries: [],
    rows: 1,
    invalidRows: 1
  })
  expect(parseSafeAddressBookCsv('')).toEqual({ entries: [], rows: 0, invalidRows: 0 })
})
