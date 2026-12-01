import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { fromUtf8 } from '@ethereumjs/util'
import log from 'electron-log'

import { decodeMessage, encodePersonalSignMessage, getRawTx, getSignedAddress } from './helpers.ts'

beforeAll(async () => {
  log.transports.console.level = false
})

afterAll(() => {
  log.transports.console.level = 'debug'
})

describe('#getRawTx', () => {
  ;(
    [
      ['valid value', { value: '0x2540be400' }, 'value', '0x2540be400'],
      ['leading-zero value', { value: '0x0a45c6' }, 'value', '0xa45c6'],
      ['empty hex value', { value: '0x' }, 'value', '0x0'],
      ['unprefixed zero', { value: '0' }, 'value', '0x0'],
      ['missing value', { value: undefined }, 'value', '0x0'],
      ['hex nonce', { nonce: '0x168' }, 'nonce', '0x168'],
      ['integer nonce', { nonce: '360' }, 'nonce', '0x168'],
      ['missing nonce', { nonce: undefined }, 'nonce', undefined]
    ] as const
  ).forEach(([description, input, field, expected]) => {
    it(`normalizes ${description}`, () =>
      expect(getRawTx({ chainId: '0x1', ...input })[field]).toBe(expected))
  })
  ;['invalid', '-360', '3.60'].forEach((nonce) => {
    it(`rejects invalid nonce ${nonce}`, () => {
      expect(() => getRawTx({ chainId: '0x1', nonce })).toThrow('Invalid nonce')
    })
  })
})

describe('#decodeMessage', () => {
  it('decodes UTF-8 hex messages', () => {
    expect(decodeMessage('0x68656c6c6f')).toBe('hello')
  })

  it('leaves invalid UTF-8 hex messages encoded', () => {
    expect(decodeMessage('0xc328')).toBe('0xc328')
  })

  it('preserves the original plaintext and hex line breaks for SIWE parsing', () => {
    const message =
      'example.test wants you to sign in with your Ethereum account:\naddress\n\nstatement\n\nURI: https://example.test'
    expect(decodeMessage(message)).toBe(message)
    expect(decodeMessage(encodePersonalSignMessage(message))).toBe(message)
  })
})

describe('#encodePersonalSignMessage', () => {
  it('preserves canonical UTF-8 bytes including newlines and a trailing zero nibble', () => {
    const message = 'Definitive Flash v1 — Cancel Order\nOrder: 7c2fec66-26cb-4455-844a-f638f3cb8680'
    const expected: `0x${string}` = `0x${Buffer.from(message, 'utf8').toString('hex')}`

    expect(encodePersonalSignMessage(message)).toBe(expected)
    expect(Buffer.from(expected.slice(2), 'hex').toString('utf8')).toBe(message)
  })

  it('leaves an existing hex message unchanged', () => {
    expect(encodePersonalSignMessage('0x68656c6c6f')).toBe('0x68656c6c6f')
  })
})

describe('#getSignedAddress', () => {
  it('returns a verified address for a valid signature', () => {
    const signature =
      '0xa4ba512820eab7022d0c88b9335425b6235c184565c84fb9e451965844a185030baec17ac9565c666675525cae41e367c458c1fdf575a80f6a44197d3b48c0ba1c'
    const message = fromUtf8('Example `personal_sign` message')

    getSignedAddress(signature, message, (err, verifiedAddress = '') => {
      expect(err).toBeFalsy()
      expect(verifiedAddress.toLowerCase()).toBe('0x3a077715f7383ad97215d1a585778bce6a9aa8af')
    })
  })

  it('returns an error if no signature is provided', () => {
    getSignedAddress('', 'some message', (err) => {
      expect(err).toBeTruthy()
    })
  })
})
