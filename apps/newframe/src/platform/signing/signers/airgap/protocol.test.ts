import { describe, expect, it } from 'bun:test'

import { UR, URDecoder, UREncoder } from '@ngraveio/bc-ur'
import { HDNodeWallet, Transaction } from 'ethers'

import { GasFeesSource, type TransactionData } from '../../../../features/transactions/domain/index.ts'
import { createUnsignedTransaction } from '../../../../features/transactions/main/index.ts'
import {
  AirGapUrAssembler,
  DataType,
  decodePublicAccount,
  decodeSignature,
  deriveAirGapAddresses,
  requestFrames,
  transactionPreimage
} from './protocol.ts'

const phrase = 'test test test test test test test test test test test junk'
const node = (path: string) => HDNodeWallet.fromPhrase(phrase, '', path)
const origin = node("m/44'/60'/1'")
const first = node("m/44'/60'/1'/0/0")

// CBOR is written out by hand from the definitions in BCR-2020-007 and EIP-4527, not with a library we ship.
const single = (hex: string, type = 'crypto-hdkey') =>
  UREncoder.encodeSinglePart(new UR(Buffer.from(hex, 'hex'), type))
const byteString = (hex: string) => {
  const size = hex.length / 2
  return (size < 24 ? (0x40 + size).toString(16) : `58${size.toString(16).padStart(2, '0')}`) + hex
}
const cborMap = (fields: Record<number, string | undefined>) => {
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined)
  return (
    (0xa0 + entries.length).toString(16) +
    entries.map(([key, value]) => key.padStart(2, '0') + value).join('')
  )
}

const sessionId = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'
const uuid = `d82550${sessionId.replaceAll('-', '')}`

describe('a public account', () => {
  const account = (change: Record<number, string | undefined> = {}) =>
    cborMap({
      3: byteString(origin.publicKey.slice(2)),
      4: byteString(origin.chainCode.slice(2)),
      // 44'/60'/1' of the key with fingerprint 0a0b0c0d.
      6: 'd90130a20186182cf5183cf501f5021a0a0b0c0d',
      9: '655661756c74',
      ...change
    })
  const read = (cbor: string) => {
    const received = new AirGapUrAssembler('crypto-hdkey').receive(single(cbor))
    return decodePublicAccount(received!)
  }

  it('gives the addresses the device itself derives', () => {
    const paired = read(account())
    expect(paired).toEqual({
      publicKey: origin.publicKey.slice(2),
      chainCode: origin.chainCode.slice(2),
      originPath: "m/44'/60'/1'",
      sourceFingerprint: '0a0b0c0d',
      name: 'Vault'
    })
    const addresses = deriveAirGapAddresses(paired)
    expect(addresses).toHaveLength(100)
    expect(addresses[0]).toBe(first.address)
    expect(addresses[99]).toBe(node("m/44'/60'/1'/0/99").address)
  })

  it('exported by AirGap Vault is read from its frames in any order', () => {
    const assembler = new AirGapUrAssembler('crypto-hdkey')
    const frames = [
      'ur:crypto-hdkey/2-2/lpaoaocslycyqzvwcttshdfpndidiorlhptikiamtaaddyoeadlncsdwykcsfnykaeykaocyaopacfhnaycyeoeeeeeyaskscwfpinjpflhsjocxdpcxgdgofwgsgafxcxghfegughcxhffefxghgwgmaecffnaypf',
      'ur:crypto-hdkey/1-2/lpadaocslycyqzvwcttshdfponaxhdclaxrsfnwmcnetaaleykcafwbndacmcsseiaylbdnsbsihmekobghnkimyimfloygdhdaahdcxrlpefratbeyndaasiylejklbdmvehpwmbthkrfembkcsrtlgwndleyescm'
    ]
    expect(assembler.receive(frames[0].toUpperCase())).toBeUndefined()
    expect(assembler.receive(frames[0])).toBeUndefined()
    const [address] = deriveAirGapAddresses(decodePublicAccount(assembler.receive(frames[1])!))
    expect(address).toBe('0x022b971dFF0C43305e691DEd7a14367AF19D6407')
  })

  it.each([
    ['is a private key', { 2: 'f5' }],
    ['is a master key', { 1: 'f5' }],
    ['has no chain code', { 4: undefined }],
    ['has no origin', { 6: undefined }],
    ['has a key off the curve', { 3: byteString(`02${'ff'.repeat(32)}`) }],
    ['is for another coin', { 6: 'd90130a20186182cf500f501f5021a0a0b0c0d' }],
    ['is for another purpose', { 6: 'd90130a201861831f5183cf501f5021a0a0b0c0d' }],
    ['is not hardened', { 6: 'd90130a20186182cf5183cf501f4021a0a0b0c0d' }],
    ['names no source', { 6: 'd90130a10186182cf5183cf501f5' }],
    ['says another coin than its path', { 5: 'd90131a10100' }],
    ['uses other children than its addresses', { 7: 'd90130a1018401f480f4' }],
    ['has a field we do not know', { 11: '00' }]
  ])('is refused when it %s', (_why, change) => {
    expect(() => read(account(change))).toThrow()
  })
})

describe('a QR frame', () => {
  it.each([
    ['nothing', ''],
    ['more after the message', 'a000'],
    ['a string longer than the frame', '5b0000000100000000'],
    ['a list longer than the frame', '9affffffff'],
    ['a map longer than the frame', 'baffffffff'],
    ['a number too large to count with', '1b0020000000000000'],
    ['an endless map', 'bf'],
    ['a decimal number', 'fa00000000'],
    ['a tag we do not know', 'd9012f00'],
    ['the same field twice', 'a201f401f4'],
    ['nesting without end', `${'81'.repeat(18)}00`]
  ])('that declares %s is refused', (_what, hex) => {
    expect(() => new AirGapUrAssembler('crypto-hdkey').receive(single(hex))).toThrow()
  })

  // A part is [number, count, length, checksum, fragment]; its own header must agree with the frame's.
  const part = (sequence: string, hex: string) => `ur:crypto-hdkey/${sequence}/${single(hex).split('/')[1]}`
  it.each([
    ['starts at zero', '0-2', '85000203014102'],
    ['has a padded number', '01-2', '85010203014102'],
    ['is a part no sequence reaches', '4294967296-2', '85010203014102'],
    ['is one of too many', '1-513', '8501190201190201014102'],
    ['disagrees on its number', '1-2', '85020203014102'],
    ['disagrees on the count', '1-2', '85010303014102'],
    ['announces more than its parts hold', '1-2', '85010219ffff014102'],
    ['needs fewer parts than it announces', '1-2', '85010201014102'],
    ['has a part too many', '1-2/x', '85010203014102']
  ])('that %s is refused', (_why, sequence, hex) => {
    expect(() => new AirGapUrAssembler('crypto-hdkey').receive(part(sequence, hex))).toThrow()
  })

  it('of another type, or of another sequence, is refused without losing the scan', () => {
    const cbor = Buffer.from(cborMap({ 1: uuid, 2: byteString('11'.repeat(65)) }), 'hex')
    const frames = new UREncoder(new UR(cbor, 'eth-signature'), 50).encodeWhole()
    const other = new UREncoder(new UR(Buffer.concat([cbor, cbor]), 'eth-signature'), 50).encodeWhole()
    const assembler = new AirGapUrAssembler('eth-signature')
    expect(assembler.receive(frames[0])).toBeUndefined()
    expect(() => assembler.receive(other[1])).toThrow('Different QR sequence')
    expect(() => assembler.receive(single('a0', 'crypto-hdkey'))).toThrow('eth-signature')
    expect(assembler.receive(frames[1])).toEqual(cbor)
  })
})

describe('a signing request', () => {
  const account = {
    publicKey: origin.publicKey.slice(2),
    chainCode: origin.chainCode.slice(2),
    originPath: "m/44'/60'/1'",
    sourceFingerprint: '0a0b0c0d',
    name: 'Vault'
  }
  const ask = (data: Buffer, chainId = 137) =>
    requestFrames(account, 3, sessionId, chainId, DataType.personalMessage, data, first.address)

  it('tells the device exactly what to sign, for which chain, and with which key', () => {
    const decoder = new URDecoder()
    ask(Buffer.from('00ff80c3', 'hex')).forEach((frame) => decoder.receivePart(frame))
    const { type, cbor } = decoder.resultUR()
    expect(type).toBe('eth-sign-request')
    expect(cbor.toString('hex')).toBe(
      cborMap({
        1: uuid,
        2: '4400ff80c3',
        3: '03',
        4: '1889',
        // 44'/60'/1'/0/3 below the key with fingerprint 0a0b0c0d.
        5: 'd90130a2018a182cf5183cf501f500f403f4021a0a0b0c0d',
        6: byteString(first.address.slice(2).toLowerCase()),
        7: '684e65776672616d65'
      })
    )
  })

  it('is refused when it is too large to show, or names no real chain', () => {
    expect(() => ask(Buffer.alloc(65_440))).toThrow('too large')
    for (const chainId of [0, -1, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => ask(Buffer.alloc(1), chainId)).toThrow('chain')
    }
  })
})

const transaction = (type: 0 | 1 | 2, chainId: number, change: object = {}): TransactionData => ({
  type: `0x${type}`,
  chainId: `0x${chainId.toString(16)}`,
  from: first.address,
  nonce: '0x1',
  gasFeesSource: GasFeesSource.Frame,
  gasLimit: '0xc350',
  to: `0x${'11'.repeat(20)}`,
  value: '0x1',
  data: '0x1234',
  ...(type === 2
    ? { maxFeePerGas: '0xb2d05e00', maxPriorityFeePerGas: '0x3b9aca00' }
    : { gasPrice: '0xb2d05e00' }),
  ...change
})

describe('a transaction', () => {
  it.each([
    [0, 1],
    [0, 137],
    [0, 11_155_111],
    [2, 8453]
  ] as const)('of type %i on chain %i is shown and signed as ethers encodes it', (type, chainId) => {
    const raw = transaction(type, chainId)
    const preimage = transactionPreimage(createUnsignedTransaction(raw))
    const { to, value, data, gasLimit, gasPrice, maxFeePerGas, maxPriorityFeePerGas } = raw
    const fees = type === 0 ? { gasPrice } : { maxFeePerGas, maxPriorityFeePerGas }
    const reference = Transaction.from({ type, chainId, nonce: 1, to, value, data, gasLimit, ...fees })
    expect(`0x${preimage.toString('hex')}`).toBe(reference.unsignedSerialized)

    const signed = first.signingKey.sign(reference.unsignedHash)
    const v = type === 0 ? BigInt(chainId) * 2n + 35n + BigInt(signed.yParity) : BigInt(signed.yParity)
    const encoded = v.toString(16)
    const answer =
      signed.r.slice(2) + signed.s.slice(2) + encoded.padStart(encoded.length + (encoded.length % 2), '0')
    const cbor = Buffer.from(cborMap({ 1: uuid, 2: byteString(answer) }), 'hex')
    const kind = type === 0 ? DataType.transaction : DataType.typedTransaction
    const decoded = decodeSignature(cbor, sessionId, kind, chainId)
    expect(BigInt(`0x${decoded.v}`)).toBe(v)
    expect(decoded.signature).toBe(signed.serialized)
    if (type === 0) {
      expect(() => decodeSignature(cbor, sessionId, kind, chainId + 1)).toThrow('wrong chain')
    }
  })

  it.each([
    ['creates a contract', transaction(2, 1, { to: undefined })],
    ['has an access list only', transaction(1, 1)]
  ])('that %s is refused', (_why, raw) => {
    expect(() => transactionPreimage(createUnsignedTransaction(raw))).toThrow('AirGap')
  })
})

describe('a signature', () => {
  const signed = first.signingKey.sign(`0x${'42'.repeat(32)}`)
  const [r, s] = [signed.r.slice(2), signed.s.slice(2)]
  const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
  const highS = (order - BigInt(signed.s)).toString(16).padStart(64, '0')
  const decode = (signature: string, id: string | undefined = uuid) => {
    const cbor = Buffer.from(cborMap({ 1: id, 2: byteString(signature) }), 'hex')
    return decodeSignature(cbor, sessionId, DataType.personalMessage, 1).signature
  }

  it('counts its recovery from 0 or from 27', () => {
    expect(decode(`${r}${s}0${signed.yParity}`)).toBe(signed.serialized)
    expect(decode(`${r}${s}${signed.v.toString(16)}`)).toBe(signed.serialized)
  })

  it('for another request is refused', () => {
    expect(() => decode(`${r}${s}1b`, `d82550${'00'.repeat(16)}`)).toThrow('different signing request')
  })

  it.each([
    ['has a zero r', `${'00'.repeat(32)}${s}1b`],
    ['has an r outside the curve', `${order.toString(16)}${s}1b`],
    ['has a zero s', `${r}${'00'.repeat(32)}1b`],
    ['is the malleable twin of another', `${r}${highS}1b`],
    ['has an impossible recovery', `${r}${s}02`],
    ['has a recovery of two bytes', `${r}${s}001b`],
    ['is cut short', `${r}${s}`]
  ])('that %s is refused', (_why, signature) => {
    expect(() => decode(signature)).toThrow()
  })
})
