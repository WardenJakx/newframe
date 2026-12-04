import { URDecoder } from '@ngraveio/bc-ur'
import { Gunzip, strFromU8 } from 'fflate'

const maxCompressedBytes = 1_000_000
const maxEnvelopeBytes = 2_000_000

export type QrReceiverMessages = {
  /** The frame is not a `ur:bytes` frame of a supported sender. */
  invalidQr: string
  /** Too many frames or characters arrived. */
  streamTooLarge: string
  /** The fountain decoder failed. */
  unreadable: string
  /** The compressed or expanded payload is over its bound. */
  tooLarge: string
  /** The completed payload is not valid gzip, JSON or the expected envelope. */
  invalidExport: string
}

function unzipEnvelope(bytes: Uint8Array, tooLarge: string) {
  let length = 0
  const chunks: Uint8Array[] = []
  const decoder = new Gunzip((chunk) => {
    length += chunk.length
    if (length > maxEnvelopeBytes) {
      throw new Error(tooLarge)
    }
    chunks.push(chunk)
  })
  for (let offset = 0; offset < bytes.length; offset += 1024) {
    decoder.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length)
  }
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return strFromU8(output)
}

/**
 * Reassembles an animated `ur:bytes` QR whose UR.cbor holds raw gzip bytes without a CBOR
 * byte-string wrapper, as Rabby Mobile Sync and Newframe Move to phone show it.
 */
export function createQrReceiver(
  messages: QrReceiverMessages,
  /** True for the expected envelope; false, or the refusal to show, for anything else. */
  isEnvelope: (envelope: unknown) => boolean | string
) {
  const decoder = new URDecoder()
  const seen = new Set<string>()
  let receivedCharacters = 0
  return {
    receive(frame: string): { complete: false; progress: number } | { complete: true; data: string } {
      if (frame.length > 4096 || !frame.toLowerCase().startsWith('ur:bytes/')) {
        throw new Error(messages.invalidQr)
      }
      const normalized = frame.toLowerCase()
      if (seen.has(normalized)) {
        return { complete: false, progress: decoder.getProgress() }
      }
      receivedCharacters += frame.length
      if (seen.size >= 10_000 || receivedCharacters > 8_000_000) {
        throw new Error(messages.streamTooLarge)
      }
      seen.add(normalized)
      try {
        const [, components] = URDecoder.parse(normalized)
        if (components.length === 2) {
          const [sequence, count] = URDecoder.parseSequenceComponent(components[0])
          if (!Number.isSafeInteger(count) || count > 5000 || sequence > 1_000_000) {
            throw new Error(messages.invalidQr)
          }
        }
        decoder.receivePart(frame)
      } catch {
        throw new Error(messages.invalidQr)
      }
      if (decoder.isError()) {
        throw new Error(messages.unreadable)
      }
      if (!decoder.isComplete()) {
        return { complete: false, progress: decoder.getProgress() }
      }
      const bytes: Uint8Array = decoder.resultUR().cbor
      if (bytes.length > maxCompressedBytes) {
        throw new Error(messages.tooLarge)
      }
      let data: string
      let envelope: unknown
      try {
        data = unzipEnvelope(bytes, messages.tooLarge)
        envelope = JSON.parse(data)
      } catch {
        throw new Error(messages.invalidExport)
      }
      const verdict = isEnvelope(envelope)
      if (verdict !== true) {
        throw new Error(verdict || messages.invalidExport)
      }
      return { complete: true, data }
    }
  }
}
