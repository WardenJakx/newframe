import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import { CryptoHDKey, CryptoKeypath, PathComponent } from '@keystonehq/bc-ur-registry'
import { DataType, ETHSignature, EthSignRequest } from '@keystonehq/bc-ur-registry-eth'
import { UREncoder, URDecoder, type UR } from '@ngraveio/bc-ur'
import {
  hashMessage,
  HDNodeWallet,
  hexlify,
  toUtf8Bytes,
  Transaction,
  TypedDataEncoder,
  verifyMessage,
  verifyTypedData,
  type TypedDataDomain,
  type TypedDataField
} from 'ethers'

import { PASSWORD, startCore } from '../core/index.ts'

const recipient = '0x1111111111111111111111111111111111111111'

/** A virtual air-gapped wallet: a key that never leaves it, reached only through QR frames. */
function createDevice(seed: string) {
  const master = HDNodeWallet.fromPhrase(seed, '', 'm')
  const origin = master.derivePath("m/44'/60'/0'")
  const key = (path: string) => master.derivePath(path)
  const show = (ur: UR) => new UREncoder(ur, 100).encodeWhole()
  const bytes = (hex: string) => Buffer.from(hex.slice(2), 'hex')

  return {
    address: key("m/44'/60'/0'/0/0").address.toLowerCase(),
    /** The QR sequence that exports its public account. */
    account: () =>
      show(
        new CryptoHDKey({
          isMaster: false,
          key: bytes(origin.publicKey),
          chainCode: bytes(origin.chainCode),
          origin: new CryptoKeypath(
            [44, 60, 0].map((index) => new PathComponent({ index, hardened: true })),
            bytes(master.fingerprint)
          ),
          name: 'Test device'
        }).toUR()
      ),
    read(frames: string[]) {
      const decoder = new URDecoder()
      frames.forEach((frame) => decoder.receivePart(frame))
      return EthSignRequest.fromCBOR(decoder.resultUR().cbor)
    },
    /** Signs what it was shown. `sent` overrides what it answers with, which is how a test makes it lie. */
    sign(request: EthSignRequest, sent: { id?: Buffer; data?: Buffer } = {}) {
      const data = sent.data ?? request.getSignData()
      const { signingKey } = key(`m/${request.getDerivationPath()}`)
      let digest: string
      if (request.getDataType() === DataType.personalMessage) {
        digest = hashMessage(data)
      } else if (request.getDataType() === DataType.typedData) {
        const { domain, types, primaryType, message } = JSON.parse(data.toString()) as {
          domain: TypedDataDomain
          types: Record<string, TypedDataField[]>
          primaryType: string
          message: Record<string, unknown>
        }
        digest = TypedDataEncoder.hash(domain, { [primaryType]: types[primaryType] }, message)
      } else {
        digest = Transaction.from(hexlify(data)).unsignedHash
      }
      const { r, s, v, yParity } = signingKey.sign(digest)
      let recovery: number = v
      if (request.getDataType() === DataType.typedTransaction) {
        recovery = yParity
      } else if (request.getDataType() === DataType.transaction) {
        recovery = request.getChainId()! * 2 + 35 + yParity
      }
      const encoded = recovery.toString(16)
      return show(
        new ETHSignature(
          Buffer.concat([
            bytes(r),
            bytes(s),
            Buffer.from(encoded.padStart(encoded.length + (encoded.length % 2), '0'), 'hex')
          ]),
          sent.id ?? request.getRequestId()
        ).toUR()
      )
    }
  }
}

const device = createDevice('test test test test test test test test test test test junk')
const otherDevice = createDevice(
  'legal winner thank year wave sausage worth useful legal winner thank yellow'
)

const core = await startCore()
afterAll(() => core.stop())
beforeEach(() => core.rest())
const { tray } = core

const operation = (id: string) =>
  tray.until(({ operations }) =>
    Object.values(operations).find((candidate) => candidate.id === id && candidate.status !== 'pending')
  )

async function pair(frames: string[]) {
  const operationId = crypto.randomUUID()
  await tray.command({ type: 'signer.import', source: 'airgap', operationId })
  const replies = []
  for (const frame of frames) {
    replies.push(await tray.command({ type: 'signer.session-input', operationId, frame }))
  }
  return { operationId, replies }
}

describe('pairing', () => {
  it('refuses a QR that is not a public account, and frames for a scan that is not running', async () => {
    const signature = new UREncoder(new ETHSignature(Buffer.alloc(65, 1)).toUR(), 1000).encodeWhole()
    for (const frame of [...signature, 'ur:crypto-hdkey/zzzz', 'https://example.com', device.address]) {
      const { replies } = await pair([frame])
      expect(replies[0]).toMatchObject({ ok: false })
    }
    const [frame] = device.account()
    expect(
      await tray.command({ type: 'signer.session-input', operationId: crypto.randomUUID(), frame })
    ).toMatchObject({ ok: false })
    expect(tray.state().signers).toEqual({})
  })

  it('adds the signer the device exported', async () => {
    const { operationId } = await pair(device.account())
    expect(await operation(operationId)).toMatchObject({ status: 'succeeded', phase: 'paired' })
    const [signer] = Object.values(tray.state().signers)
    expect(signer.addresses[0].toLowerCase()).toBe(device.address)
  })
})

describe('signing', () => {
  const node = core.nodes[137]
  let dapp: Awaited<ReturnType<typeof core.connectDapp>>

  beforeAll(async () => {
    const [signer] = Object.values(tray.state().signers)
    // Creates the vault, without which Newframe cannot lock.
    await core.addHotAccount()
    await tray.command({
      type: 'account.create',
      source: 'signer',
      operationId: crypto.randomUUID(),
      signerId: signer.id,
      address: device.address
    })
    await tray.until((state) => state.currentAccount === device.address)
    await core.trustExtension(device.address)
    dapp = await core.connectDapp()
    await core.grantAccess(dapp, device.address)
  })

  const send = (transaction: object = {}) =>
    dapp.ask('eth_sendTransaction', [
      { from: device.address, to: recipient, value: '0x5', chainId: '0x89', gas: '0x5208', ...transaction }
    ])
  const pendingExchange = () => Object.values(tray.state().signers).find(({ airgapRequest }) => airgapRequest)

  /** The human approves the waiting request, and the tray shows its QR sequence to the device. */
  async function present(type: string) {
    const { requestId } = await core.pending(type, device.address)
    await tray.command({ type: 'request.approve', requestId })
    const signer = await tray.until(pendingExchange)
    const reference = { signerId: signer.id, requestId, sessionId: signer.airgapRequest!.sessionId }
    const shown = await tray.query({ type: 'signer.session-frames', ...reference })
    if (!shown.ok) {
      throw new Error('No QR to show')
    }
    return {
      reference,
      request: device.read(shown.frames),
      scan: async (frames: string[], overrides: object = {}) => {
        let last
        for (const frame of frames) {
          last = await tray.command({ type: 'signer.session-input', ...reference, ...overrides, frame })
        }
        return last
      }
    }
  }

  it('returns a signature over the message and the typed data shown', async () => {
    const message = 'Hello, device'
    const signed = dapp.ask('personal_sign', [hexlify(toUtf8Bytes(message)), device.address])
    const first = await present('sign')
    await first.scan(device.sign(first.request))
    expect(verifyMessage(message, String((await signed).result)).toLowerCase()).toBe(device.address)

    const domain = { name: 'Dapp', chainId: 137 }
    const types = { Note: [{ name: 'text', type: 'string' }] }
    const typed = {
      domain,
      message: { text: 'hello' },
      primaryType: 'Note',
      types: {
        ...types,
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'chainId', type: 'uint256' }
        ]
      }
    }
    const typedSigned = dapp.ask('eth_signTypedData_v4', [device.address, JSON.stringify(typed)])
    const second = await present('signTypedData')
    await second.scan(device.sign(second.request))
    expect(
      verifyTypedData(domain, types, typed.message, String((await typedSigned).result)).toLowerCase()
    ).toBe(device.address)
  })

  it('refuses every response but the one to this request, then broadcasts once', async () => {
    const reply = send()
    const { request, reference, scan } = await present('transaction')
    const shown = Transaction.from(hexlify(request.getSignData()))
    expect(shown).toMatchObject({ to: recipient, value: 5n, chainId: 137n })

    const altered = shown.clone()
    altered.to = device.address
    const refused = [
      ['another request', device.sign(request, { id: Buffer.alloc(16, 7) })],
      ['another account', otherDevice.sign(request)],
      [
        'altered contents',
        device.sign(request, { data: Buffer.from(altered.unsignedSerialized.slice(2), 'hex') })
      ],
      ['no signature at all', device.account()]
    ] as const
    for (const [why, frames] of refused) {
      expect([why, (await scan(frames))?.ok]).toEqual([why, false])
    }
    const answer = device.sign(request)
    for (const stale of [
      { sessionId: crypto.randomUUID() },
      { requestId: 'another' },
      { signerId: 'another' }
    ]) {
      expect(await scan(answer, stale)).toMatchObject({ ok: false })
      expect(await tray.query({ type: 'signer.session-frames', ...reference, ...stale })).toMatchObject({
        ok: false
      })
    }
    expect(node.broadcast).toEqual([])

    await scan(answer)
    const { result } = await reply
    expect(node.broadcast).toHaveLength(1)
    const sent = Transaction.from(node.broadcast[0])
    expect(sent.hash).toBe(String(result))
    expect(sent.unsignedSerialized).toBe(shown.unsignedSerialized)
    expect(sent.from?.toLowerCase()).toBe(device.address)

    expect(await scan(answer)).toMatchObject({ ok: false })
    expect(node.broadcast).toHaveLength(1)
  })

  it('of a contract creation is refused before the device is shown anything', async () => {
    const sent = node.broadcast.length
    const reply = dapp.ask('eth_sendTransaction', [
      { from: device.address, data: '0x6000', chainId: '0x89', gas: '0x30d40' }
    ])
    const { requestId } = await core.pending('transaction', device.address)
    await tray.command({ type: 'request.approve', requestId })
    expect((await reply).error?.message).toContain('contract creation')
    expect(pendingExchange()).toBeUndefined()
    expect(node.broadcast).toHaveLength(sent)
  })

  it.each([
    ['cancels it', (reference: object) => tray.command({ type: 'signer.session-finish', ...reference })],
    [
      'locks Newframe, even if it is unlocked again',
      async () => {
        await tray.command({ type: 'wallet.lock', operationId: 'lock' })
        await tray.until((state) => state.appLock.locked)
        await tray.command({
          type: 'security.unlock',
          operationId: 'unlock',
          method: 'password',
          password: PASSWORD
        })
        await tray.until((state) => !state.appLock.locked)
      }
    ],
    // Last: the signer is gone afterwards.
    [
      'removes the signer',
      ({ signerId }: { signerId: string }) =>
        tray.command({ type: 'signer.disconnect', operationId: 'disconnect', signerId })
    ]
  ])('is over once the human %s, and a response that comes later broadcasts nothing', async (_what, stop) => {
    const sent = node.broadcast.length
    const reply = send()
    const { request, reference, scan } = await present('transaction')
    await stop(reference)
    expect((await reply).error?.code).toBe(4001)
    expect(await scan(device.sign(request))).toMatchObject({ ok: false })
    expect(await tray.query({ type: 'signer.session-frames', ...reference })).toMatchObject({ ok: false })
    expect(node.broadcast).toHaveLength(sent)
  })
})
