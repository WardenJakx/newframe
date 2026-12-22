import { describe, expect, it } from 'bun:test'

import { inspectSiweMessage } from './siwe.ts'

const address = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
const signIn = (authority = 'example.com', change: { from?: string; to?: string } = {}) =>
  `${authority} wants you to sign in with your Ethereum account:
${address}

Sign in to Example.

URI: https://example.com/login
Version: 1
Chain ID: 1
Nonce: 32891756
Issued At: 2021-09-30T16:25:24Z`.replace(change.from ?? '', change.to ?? '')

/** Why signing in is blocked, or nothing when it is allowed. */
function blocked(authority: string, origin?: string, signingAddress = address) {
  const result = inspectSiweMessage(signIn(authority), origin, { signingAddress })
  if (result.kind !== 'siwe') {
    throw new Error('Not read as a sign-in message')
  }
  return result.blockedReason
}

describe('an EIP-4361 sign-in message', () => {
  it('reads every field, required and optional', () => {
    const message = `${signIn('https://example.com')}
Expiration Time: 2021-10-01T16:25:24Z
Not Before: 2021-09-30T16:25:24Z
Request ID: sign-in%2F123
Resources:
- ipfs://bafybeiemxf5abjwjbikoz4mc3a3dla6ual3jsgpdr4cjr3oz3evfyavhwq/
- https://example.com/claim.json`
    expect(inspectSiweMessage(message, 'https://example.com')).toMatchObject({
      kind: 'siwe',
      warnings: [],
      parsed: {
        scheme: 'https',
        domain: 'example.com',
        address,
        statement: 'Sign in to Example.',
        uri: 'https://example.com/login',
        chainId: 1,
        nonce: '32891756',
        issuedAt: '2021-09-30T16:25:24Z',
        expirationTime: '2021-10-01T16:25:24Z',
        notBefore: '2021-09-30T16:25:24Z',
        requestId: 'sign-in%2F123',
        resources: [
          'ipfs://bafybeiemxf5abjwjbikoz4mc3a3dla6ual3jsgpdr4cjr3oz3evfyavhwq/',
          'https://example.com/claim.json'
        ]
      }
    })
  })

  it.each([
    ['text before it', `prefix\n${signIn()}`],
    ['text after it', `${signIn()}\nextra`],
    ['another kind of line break', signIn().replaceAll('\n', '\r\n')],
    ['a nonce that can be guessed', signIn('example.com', { from: '32891756', to: '123' })],
    ['no nonce', signIn('example.com', { from: 'Nonce: 32891756\n', to: '' })],
    ['two nonces', signIn('example.com', { from: 'Nonce:', to: 'Nonce: 12345678\nNonce:' })],
    ['another version', signIn('example.com', { from: 'Version: 1', to: 'Version: 2' })],
    ['a date that is none', signIn('example.com', { from: '2021-09-30T16:25:24Z', to: 'yesterday' })],
    ['an address with a wrong checksum', signIn('example.com', { from: address, to: address.toLowerCase() })]
  ])('with %s is called out as malformed', (_what, message) => {
    expect(inspectSiweMessage(message, 'https://example.com').kind).toBe('invalid')
  })

  it('is told apart from any other message', () => {
    expect(inspectSiweMessage('Approve this message.', 'https://example.com')).toEqual({ kind: 'message' })
  })

  it('may name a contract account without a checksum, but nothing else about it is relaxed', () => {
    const plain = address.toLowerCase()
    const message = signIn('example.com', { from: address, to: plain })
    const contract = { isContractAccount: true, signingAddress: plain }
    const accepted = inspectSiweMessage(message, 'https://example.com', contract)
    expect(accepted).toMatchObject({ kind: 'siwe', parsed: { address: plain } })
    expect(accepted).not.toHaveProperty('blockedReason')
    expect(inspectSiweMessage(message, 'https://evil.example', contract)).toHaveProperty('blockedReason')
    expect(inspectSiweMessage(`${message}\nextra`, 'https://example.com', contract).kind).toBe('invalid')
  })
})

describe('signing in', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['example.com:443', 'https://example.com'],
    ['HTTPS://EXAMPLE.com', 'https://example.com/'],
    ['https://example.com:8443', 'https://example.com:8443']
  ])('as %s from %s is allowed', (authority, origin) => {
    expect(blocked(authority, origin, address.toLowerCase())).toBeUndefined()
  })

  it.each([
    ['example.com', 'https://evil.example', 'domain'],
    ['example.com', 'https://sub.example.com', 'domain'],
    ['sub.example.com', 'https://example.com', 'domain'],
    ['example.com', 'https://example.com:8443', 'port'],
    ['example.com:8443', 'https://example.com', 'port'],
    ['example.com', 'http://example.com', 'scheme does not match'],
    ['http://example.com', 'http://example.com', 'unsupported scheme'],
    ['wss://example.com', 'https://example.com', 'unsupported scheme'],
    ['evil.example@example.com', 'https://example.com', 'not a valid origin'],
    ['example.com:65536', 'https://example.com', 'not a valid origin'],
    // Origins the browser would never send, which a URL parser quietly repairs.
    ['example.com', undefined, 'could not be verified'],
    ['example.com', 'null', 'could not be verified'],
    ['example.com', 'example.com', 'could not be verified'],
    ['example.com', 'https:///example.com', 'could not be verified'],
    ['example.com', 'https://user@example.com', 'could not be verified'],
    ['example.com', 'https://example.com/login', 'could not be verified'],
    ['example.com', 'https://example.com#', 'could not be verified'],
    ['example.com', 'https://example.com\\', 'could not be verified'],
    ['example.com', ' https://example.com', 'could not be verified'],
    ['example.com', 'https://example.com\n', 'could not be verified']
  ])('as %s from %s is blocked', (authority, origin, reason) => {
    expect(blocked(authority, origin)).toContain(reason)
  })

  it('with an account other than the one named is blocked', () => {
    expect(blocked('example.com', 'https://example.com', `0x${'11'.repeat(20)}`)).toContain('signing account')
  })

  it.each(['localhost', '127.10.20.30', '[::1]'])(
    'over HTTP from this computer (%s) is allowed with a warning',
    (host) => {
      const own = `http://${host}:3000`
      const result = inspectSiweMessage(signIn(own), own)
      expect(result).not.toHaveProperty('blockedReason')
      expect(result).toMatchObject({ warnings: [expect.stringContaining('HTTP')] })
      expect(blocked(own, `http://${host}:4000`)).toContain('port')
    }
  )

  it.each(['localhost.evil.example', '127.0.0.1.evil.example', '128.0.0.1', '[::2]', '192.168.0.1'])(
    'over HTTP from elsewhere (%s) is blocked',
    (host) => {
      expect(blocked(`http://${host}`, `http://${host}`)).toContain('unsupported scheme')
    }
  )
})
