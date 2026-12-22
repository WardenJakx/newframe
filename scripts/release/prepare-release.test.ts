import { expect, it } from 'bun:test'

import { nextCalVer, utcCalVerDate } from './prepare-release.ts'

const date = new Date('2026-07-27T12:00:00Z')

it.each([
  ['2026-01-05T23:59:59-05:00', '2026', '106'],
  ['2026-11-05T00:00:00Z', '2026', '1105']
])('dates a release at %s by UTC, without leading zeroes', (at, year, datePart) => {
  expect(utcCalVerDate(new Date(at))).toEqual({ year, datePart })
})

it.each([
  ['the first of the day', [], '2026.727.1'],
  ["one more than today's highest", ['desktop-v2026.727.9', 'desktop-v2026.727.10'], '2026.727.11'],
  ['unaffected by the other product', ['extension-v2026.727.8'], '2026.727.1'],
  [
    'unaffected by other days and tags that are not versions',
    [
      'desktop-v2026.726.99',
      'desktop-v2026.0727.9',
      'desktop-v2026.727.03',
      'desktop-v2026.727.65536',
      'desktop-v2026.727.4-extra'
    ],
    '2026.727.1'
  ]
])('numbers a release %s', (_what, tags, version) => {
  expect(nextCalVer('desktop', tags, date)).toBe(version)
})

it('refuses a number the Chrome Web Store would not accept', () => {
  expect(() => nextCalVer('extension', ['extension-v2026.727.65535'], date)).toThrow('65535')
})
