import { expect, it } from 'bun:test'
import { gzipSync } from 'node:zlib'

import { UR, UREncoder } from '@ngraveio/bc-ur'

import { createRabbyQrReceiver } from './qrReceiver.ts'

/** Rabby Mobile Sync shows the gzipped export itself as the UR payload, with no CBOR around it. */
const show = (payload: Buffer, size = 200) => new UREncoder(new UR(payload, 'bytes'), size).encodeWhole()
const receiveAll = (frames: string[]) => {
  const receiver = createRabbyQrReceiver()
  return frames.map((frame) => receiver.receive(frame)).at(-1)
}

it('a Rabby export is read from its frames in any order, though some repeat', () => {
  const data = JSON.stringify({ vault: { data: crypto.randomUUID().repeat(20) } })
  const frames = show(gzipSync(data), 20).reverse()
  expect(frames.length).toBeGreaterThan(3)
  expect(receiveAll([frames[0], ...frames])).toEqual({ complete: true, data })
  expect(receiveAll(frames.slice(1))).toMatchObject({ complete: false })
})

it.each([
  ['is no QR of Rabby', ['ethereum:0x1234']],
  ['is another kind of export', ['ur:crypto-account/abcd']],
  ['claims more parts than we would wait for', ['ur:bytes/1-5001/abcd']],
  ['is longer than a QR code holds', [`ur:bytes/${'a'.repeat(4100)}`]],
  ['is not compressed', show(Buffer.from('not gzip'))],
  ['holds no vault', show(gzipSync('{}'))],
  ['unpacks to far more than it shows', show(gzipSync(JSON.stringify({ vault: 'x'.repeat(4_000_000) })))]
])('a QR sequence that %s is refused', (_why, frames) => {
  expect(() => receiveAll(frames)).toThrow()
})
