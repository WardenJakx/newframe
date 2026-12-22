import { expect, it } from 'bun:test'

import isUtf8 from './isUtf8.ts'

// The platform's strict decoder is the reference: it throws on anything that is not UTF-8.
const decodes = (bytes: Uint8Array) => {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

it('agrees with a strict decoder at the edge of every byte range', () => {
  const edges = [
    0x00, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec, 0xed
  ].concat([0xee, 0xef, 0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xff])
  const wrong: number[][] = []
  for (const a of edges) {
    for (const b of edges) {
      for (const c of edges) {
        for (const d of edges) {
          const bytes = Uint8Array.of(a, b, c, d)
          // Every prefix as well, so a character cut short is covered.
          for (const length of [1, 2, 3, 4]) {
            const part = bytes.subarray(0, length)
            if (isUtf8(part) !== decodes(part)) {
              wrong.push([...part])
            }
          }
        }
      }
    }
  }
  expect(wrong).toEqual([])
})
