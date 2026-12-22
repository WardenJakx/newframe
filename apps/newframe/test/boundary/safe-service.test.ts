import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import {
  concat,
  getAddress,
  hashMessage,
  hexlify,
  id,
  Interface,
  recoverAddress,
  toBeHex,
  toUtf8Bytes,
  Transaction,
  TypedDataEncoder,
  verifyTypedData,
  Wallet,
  ZeroAddress,
  ZeroHash
} from 'ethers'

import { createSafeHandler } from '../../scripts/local-safe/handler.ts'
import type { TransactionRequest } from '../../src/features/requests/contract/requests.ts'
import { EXTENSION_ORIGIN, HOT, startCore } from '../core/index.ts'

type Fields = Record<string, unknown>
type Json = Fields & { results: Fields[]; confirmations: Fields[] }

const SAFE = getAddress('0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe')
const safeId = SAFE.toLowerCase()
const recipient = '0x1111111111111111111111111111111111111111'
const hot = new Wallet(HOT.privateKey)
const other = new Wallet(`0x${'34'.repeat(32)}`)
const stranger = new Wallet(`0x${'56'.repeat(32)}`)

const domain = { chainId: 1, verifyingContract: SAFE }
const uint = (name: string) => ({ name, type: 'uint256' })
const address = (name: string) => ({ name, type: 'address' })
const safeTx = {
  SafeTx: [
    address('to'),
    uint('value'),
    { name: 'data', type: 'bytes' },
    { name: 'operation', type: 'uint8' },
    uint('safeTxGas'),
    uint('baseGas'),
    uint('gasPrice'),
    address('gasToken'),
    address('refundReceiver'),
    uint('nonce')
  ]
}
const erc20 = new Interface(['function transfer(address to, uint256 value)'])
const transfer = erc20.encodeFunctionData('transfer', [recipient, 1n])

function proposal(nonce: number) {
  const fields = {
    safe: SAFE,
    to: recipient,
    value: '1',
    data: transfer,
    operation: 0 as const,
    safeTxGas: '0',
    baseGas: '0',
    gasPrice: '0',
    gasToken: ZeroAddress,
    refundReceiver: ZeroAddress,
    nonce: String(nonce),
    confirmations: []
  }
  return { ...fields, safeTxHash: TypedDataEncoder.hash(domain, safeTx, fields) }
}

const described = (value: string) => ({
  dataDecoded: {
    method: 'transfer',
    parameters: [
      { name: 'to', type: 'address', value: recipient },
      { name: 'value', type: 'uint256', value }
    ]
  }
})
/** What the service says about each proposal it holds, and what Newframe must make of it. */
const claims: [claim: string, lie: Fields, verdict: 'matched' | 'mismatch' | 'unavailable'][] = [
  ['nothing false', {}, 'matched'],
  ['a true description', described('1'), 'matched'],
  ['a false description', described('2'), 'mismatch'],
  ['another recipient', { to: stranger.address }, 'mismatch'],
  ['another value', { value: '2' }, 'mismatch'],
  ['other calldata', { data: erc20.encodeFunctionData('transfer', [stranger.address, 1n]) }, 'mismatch'],
  ['no calldata', { data: null }, 'mismatch'],
  ['a delegatecall', { operation: 1 }, 'mismatch'],
  ['another safeTxGas', { safeTxGas: '1' }, 'mismatch'],
  ['another baseGas', { baseGas: '1' }, 'mismatch'],
  ['another gasPrice', { gasPrice: '1' }, 'mismatch'],
  ['another gasToken', { gasToken: stranger.address }, 'mismatch'],
  ['another refundReceiver', { refundReceiver: stranger.address }, 'mismatch'],
  ['another nonce', { nonce: '99' }, 'mismatch'],
  ['another hash', { safeTxHash: `0x${'ab'.repeat(32)}` }, 'mismatch'],
  ['no gas price', { gasPrice: undefined }, 'unavailable'],
  ['no refund receiver', { refundReceiver: undefined }, 'unavailable']
]
const held = claims.map(([claim, lie, verdict], index) => ({ claim, lie, verdict, ...proposal(5 + index) }))
const honest = held[0]

const service = createSafeHandler({
  chainId: 1,
  safe: SAFE,
  owners: [other.address, hot.address],
  threshold: 2,
  nonce: '5',
  pageSize: 10,
  messageConfirmationPrivateKeys: [other.privateKey],
  proposals: held.map(({ claim: _claim, lie: _lie, verdict: _verdict, ...rest }) => rest)
})
const posted: { path: string; body: Fields }[] = []
/** Changes what the service answers, given the path and page asked for. */
let distort: (body: Json, path: string, page: string) => unknown = (body) => body
let beforeReply = () => Promise.resolve()

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    // Lets the time Newframe leaves between two requests pass.
    core.rest()
    const { pathname: path, search } = new URL(request.url)
    if (request.method === 'POST') {
      posted.push({ path, body: (await request.clone().json()) as Fields })
      return service.fetch(request)
    }
    const response = await service.fetch(request)
    await beforeReply()
    const reply = distort((await response.json()) as Json, path, search)
    return reply instanceof Response ? reply : Response.json(reply, { status: response.status })
  }
})
const core = await startCore({
  env: { NEWFRAME_SAFE_SERVICE_URL: `${server.url}api`, NEWFRAME_SAFE_CHAIN_ID: '1' }
})
afterAll(() => {
  core.stop()
  return server.stop(true)
})

const HASH_FUNCTION =
  'getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256)'
const safeContract = new Interface([
  'function VERSION() view returns (string)',
  'function getOwners() view returns (address[])',
  'function getThreshold() view returns (uint256)',
  'function nonce() view returns (uint256)',
  'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)'
])
const multicall = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[]) returns ((bool success, bytes returnData)[])'
])
const deployed = () => ({
  VERSION: '1.4.1',
  getOwners: [other.address, hot.address],
  getThreshold: 2n,
  nonce: 5n
})
/** The Safe contracts on the chain, by address. */
const contracts: Record<string, Partial<ReturnType<typeof deployed>> | undefined> = { [SAFE]: deployed() }
const safeMessageHash = (digest: string) =>
  TypedDataEncoder.hash(domain, { SafeMessage: [{ name: 'message', type: 'bytes' }] }, { message: digest })
const signersOf = (hash: string, signatures: string) =>
  (signatures.slice(2).match(/.{130}/g) ?? []).map((signature) => recoverAddress(hash, `0x${signature}`))
const ascending = [other.address, hot.address].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))

const node = core.nodes[1]
node.answer('eth_call', ([raw]) => {
  const call = raw as { to: string; data: string }
  if (getAddress(call.to) === SAFE && call.data.startsWith(id(HASH_FUNCTION).slice(0, 10))) {
    return honest.safeTxHash
  }
  if (getAddress(call.to) === SAFE) {
    // EIP-1271, as the Safe contract checks it: enough owners in ascending order, over the Safe's own message hash.
    const { hash, signature } = safeContract.decodeFunctionData('isValidSignature', call.data)
    const signers = signersOf(safeMessageHash(String(hash)), String(signature))
    const { getOwners = [], getThreshold = 0n } = contracts[SAFE] ?? {}
    if (
      signers.length < getThreshold ||
      signers.some(
        (signer, index) => !getOwners.includes(signer) || BigInt(signers[index - 1] ?? 0) >= BigInt(signer)
      )
    ) {
      throw new Error('GS026')
    }
    return safeContract.encodeFunctionResult('isValidSignature', ['0x1626ba7e'])
  }
  const batch = multicall.parseTransaction({ data: call.data })
  return batch
    ? multicall.encodeFunctionResult('aggregate3', [
        (batch.args[0] as { target: string; callData: string }[]).map(({ target, callData }) => {
          const method = safeContract.getFunction(callData.slice(0, 10))?.name
          const value = contracts[target]?.[method as keyof ReturnType<typeof deployed>]
          return {
            success: true,
            returnData: value ? safeContract.encodeFunctionResult(String(method), [value]) : ZeroHash
          }
        })
      ])
    : '0x'
})

let operations = 0
/** Runs a command to its end and gives the operation as the tray sees it. */
async function run(command: Fields) {
  const operationId = `safe-${++operations}`
  await core.tray.command({ ...command, operationId })
  return core.tray.until((state) =>
    Object.values(state.operations).find((entry) => entry.id === operationId && entry.status !== 'pending')
  )
}
const deployment = () => core.tray.state().accounts[safeId]?.safe?.['1']
const shown = (safeTxHash: string) =>
  deployment()?.pending?.find((candidate) => candidate.safeTxHash === safeTxHash)
const importSafe = (safe = SAFE) => run({ type: 'account.create', source: 'safe', address: safe, chainId: 1 })
const refresh = () =>
  core.tray.command({ type: 'account.refresh', accountId: safeId, chainId: 1, force: true })
const identity = (safeTxHash = honest.safeTxHash) => ({ accountId: safeId, chainId: 1, safeTxHash })
const confirm = (safeTxHash?: string) =>
  run({ type: 'request.approve', ownerId: HOT.address, ...identity(safeTxHash) })
/** Why an execution cannot be prepared, or nothing when it can. */
const refusal = async (safeTxHash?: string) => {
  const query = { type: 'safe.execution-prepare', executorId: HOT.address, ...identity(safeTxHash) } as const
  const result = await core.tray.query(query)
  return 'error' in result ? result.error : undefined
}
const execution = () => ({
  type: 'request.approve',
  action: 'execute-safe',
  executorId: HOT.address,
  ...identity()
})

const lies = new Map(held.map(({ safeTxHash, lie }) => [safeTxHash, lie]))
const lieAbout = (raw: Fields) => ({ ...raw, ...lies.get(String(raw.safeTxHash)) })
const tellLies = (body: Json) => ('results' in body ? { ...body, results: body.results.map(lieAbout) } : body)

await core.tray.until(({ chains }) => chains.ethereum[1].connection.primary.connected)
await core.addHotAccount()
await importSafe()
await core.tray.command({ type: 'account.select', accountId: safeId })

it.each([
  ['has no owner', { ...deployed(), getOwners: [] }],
  ['needs more owners than it has', { ...deployed(), getThreshold: 3n }],
  ['lists an owner twice', { ...deployed(), getOwners: [hot.address, hot.address] }],
  ['does not say its version', { ...deployed(), VERSION: undefined }]
])('a contract that %s is not added as a Safe wallet', async (_why, contract) => {
  contracts[recipient] = contract
  expect(await importSafe(recipient)).toMatchObject({ status: 'failed' })
  expect(core.tray.state().accounts).not.toHaveProperty(recipient)
})

describe('a Safe wallet', () => {
  beforeEach(() => {
    distort = (body) => body
    contracts[SAFE] = deployed()
  })

  it('shows each proposal as matched, mismatch or not verified, and only a matched one can be confirmed or executed', async () => {
    distort = tellLies
    await refresh()
    const pending = deployment()?.pending ?? []
    expect(pending.map(({ integrity }, index) => [held[index].claim, integrity?.status])).toEqual(
      held.map(({ claim, verdict }) => [claim, verdict])
    )

    for (const { safeTxHash } of pending.filter(({ integrity }) => integrity?.status !== 'matched')) {
      expect(await confirm(safeTxHash)).toMatchObject({ status: 'failed', phase: 'validation_failed' })
      expect(await refusal(safeTxHash)).toContain('changed')
      expect(shown(safeTxHash)).not.toHaveProperty('local')
    }
    expect(posted).toEqual([])
  })

  it('of a version Newframe does not know can have nothing verified or confirmed', async () => {
    contracts[SAFE] = { ...deployed(), VERSION: '9.0.0' }
    await refresh()
    expect(new Set(deployment()?.pending?.map(({ integrity }) => integrity?.status))).toEqual(
      new Set(['unavailable'])
    )
    expect(await confirm()).toMatchObject({ phase: 'validation_failed' })
    expect(posted).toEqual([])
  })

  const first = (fields: Fields) => (body: Json) => ({
    ...body,
    results: [{ ...body.results[0], ...fields }, ...body.results.slice(1)]
  })
  const confirmedBy = (...confirmations: Fields[]) => first({ confirmations })
  const signature = (wallet: Wallet, hash = honest.safeTxHash) => wallet.signingKey.sign(hash).serialized
  it.each<[string, (body: Json) => unknown]>([
    ['is not JSON', () => new Response('<html>')],
    ['is an error', (body) => Response.json(body, { status: 500 })],
    ['has no proposals', () => ({ next: null })],
    ['holds a proposal of another Safe', first({ safe: recipient })],
    ['has a nonce too large to be exact', first({ nonce: 2 ** 60 })],
    ['has a negative value', first({ value: '-1' })],
    ['has a value beyond uint256', first({ value: String(2n ** 256n) })],
    ['has an unknown operation', first({ operation: 2 })],
    ['has broken calldata', first({ data: '0x123' })],
    ['continues on another host', (body) => ({ ...body, next: 'https://evil.example/' })],
    ['continues with another query', (body) => ({ ...body, next: '?executed=true&nonce__gte=5' })],
    ['continues from another nonce', (body) => ({ ...body, next: '?executed=false&nonce__gte=0' })],
    ['never ends', (body) => ({ ...body, next: '?executed=false&nonce__gte=5&offset=0' })],
    [
      'has a confirmation by a stranger',
      confirmedBy({ owner: stranger.address, signature: signature(stranger) })
    ],
    [
      'has a confirmation someone else signed',
      confirmedBy({ owner: other.address, signature: signature(stranger) })
    ],
    [
      'has a confirmation of another proposal',
      confirmedBy({ owner: other.address, signature: signature(other, held[1].safeTxHash) })
    ],
    ['has a confirmation that is no signature', confirmedBy({ owner: other.address, signature: '0x00' })],
    [
      'counts one owner twice',
      confirmedBy(...Array<Fields>(2).fill({ owner: other.address, signature: signature(other) }))
    ]
  ])('keeps the proposals it knew when the answer %s', async (_why, answer) => {
    await refresh()
    const before = deployment()
    expect(before?.error).toBeUndefined()
    distort = answer
    await refresh()
    const { error, ...after } = deployment()!
    expect(error).toBeTruthy()
    expect(after).toEqual(before!)
    expect(core.desktop.refused.filter((url) => url.includes('evil.example'))).toEqual([])
  })

  it('drops a proposal that was executed or whose nonce has passed', async () => {
    contracts[SAFE] = { ...deployed(), nonce: 6n }
    distort = (body) => ({
      ...body,
      results: [
        { ...proposal(4), isExecuted: false },
        ...body.results.map((raw) => ({ ...raw, isExecuted: raw.nonce === '7' }))
      ]
    })
    await refresh()
    expect(deployment()?.pending?.map(({ nonce }) => nonce)).toEqual(
      held.map(({ nonce }) => nonce).filter((nonce) => nonce !== '5' && nonce !== '7')
    )
  })

  it.each([
    ['the account no longer owns it', { getOwners: [other.address, stranger.address] }],
    ['the nonce has passed', { nonce: 6n }]
  ])('cannot be confirmed for once %s on the chain', async (_why, changed) => {
    await refresh()
    contracts[SAFE] = { ...deployed(), ...changed }
    expect(await confirm()).toMatchObject({ phase: 'validation_failed' })
    expect(posted).toEqual([])
  })

  it('is executed once, and only with the confirmations its owners really signed', async () => {
    await refresh()
    expect(await confirm()).toMatchObject({ status: 'succeeded', phase: 'published' })
    const [{ path, body }] = posted
    expect(path).toContain(honest.safeTxHash)
    expect(verifyTypedData(domain, safeTx, honest, String(body.signature))).toBe(hot.address)
    await confirm()
    expect(posted.splice(0)).toHaveLength(1)

    for (const lie of [
      { owner: other.address, signature: signature(stranger) },
      { owner: other.address, signature: signature(hot) },
      { owner: other.address, signature: signature(other, held[1].safeTxHash) },
      { owner: stranger.address, signature: signature(stranger) },
      { owner: other.address, signature: `0x${'00'.repeat(65)}`, signatureType: 'CONTRACT_SIGNATURE' }
    ]) {
      distort = (body, path) => (path.endsWith('/confirmations/') ? { next: null, results: [lie] } : body)
      expect(await refusal()).toContain('threshold')
    }

    const genuine = { owner: other.address, signature: signature(other) }
    distort = (body, path) =>
      path.endsWith('/confirmations/') ? { next: `https://evil.example${path}`, results: [genuine] } : body
    expect(await refusal()).toContain('pagination')

    distort = (body, path, page) => {
      if (!path.endsWith('/confirmations/')) {
        return body
      }
      return page
        ? { next: null, results: [genuine] }
        : { next: '?offset=1', results: [{ owner: other.address, signature: null }] }
    }
    expect(await refusal()).toBeUndefined()
    contracts[SAFE] = { ...deployed(), nonce: 6n }
    expect(await run(execution())).toMatchObject({ status: 'failed' })
    expect(node.broadcast).toEqual([])

    contracts[SAFE] = deployed()
    expect(await refusal()).toBeUndefined()
    const [executed] = await Promise.all([
      run(execution()),
      core.tray.command({ ...execution(), operationId: 'again' })
    ])
    expect(executed).toMatchObject({ status: 'succeeded' })
    await core.tray.command({ ...execution(), operationId: 'once more' })
    expect(node.broadcast).toHaveLength(1)
    const sent = Transaction.from(node.broadcast[0])
    expect(sent).toMatchObject({ to: SAFE, value: 0n, from: hot.address })
    const call = safeContract.decodeFunctionData('execTransaction', sent.data).toObject()
    expect(call).toMatchObject({ to: recipient, value: 1n, data: transfer, operation: 0n })
    expect(signersOf(honest.safeTxHash, String(call.signatures))).toEqual(ascending)
  })

  it('counts its owners whichever of them confirmed first', async () => {
    const [, second] = held
    contracts[SAFE] = { ...deployed(), nonce: 6n }
    await service.fetch(
      new Request(`${server.url}api/v1/multisig-transactions/${second.safeTxHash}/confirmations/`, {
        method: 'POST',
        body: JSON.stringify({ signature: signature(other, second.safeTxHash) })
      })
    )
    await refresh()
    await confirm(second.safeTxHash)
    expect(posted.splice(0)).toHaveLength(1)
    expect(await refusal(second.safeTxHash)).toBeUndefined()
  })

  describe('asked by a dapp', () => {
    let dapp: Awaited<ReturnType<typeof core.connectDapp>>
    beforeAll(async () => {
      await core.trustExtension()
      const extensionId = new URL(EXTENSION_ORIGIN).hostname
      await core.tray.command({ type: 'extension.access-open', extensionId })
      await core.tray.command({
        type: 'extension.access-respond',
        extensionId,
        grant: { all: true, accountIds: [] }
      })
      dapp = await core.connectDapp()
      const connected = dapp.ask('eth_requestAccounts')
      const { requestId } = await core.pending('access', safeId)
      await core.tray.command({ type: 'request.access-resolve', requestId, approved: true })
      await connected
    })

    const approve = (requestId: string) =>
      core.tray.command({ type: 'request.approve', requestId, ownerId: HOT.address })

    it('proposes exactly that, and is not called published while the service shows something else', async () => {
      await refresh()
      const asked = { to: recipient, value: 7n, data: '0x1234' }
      void dapp.ask('eth_sendTransaction', [{ ...asked, from: SAFE, value: '0x7', chainId: '0x1' }])
      const { requestId, safeTxHash } = (await core.pending('transaction', safeId)) as TransactionRequest
      const publication = (status: string) =>
        core.tray.until(() => shown(String(safeTxHash))?.local?.publication.status === status)

      distort = (body) => (body.safeTxHash === safeTxHash ? { ...body, to: stranger.address } : body)
      await approve(requestId)
      await publication('failed')
      distort = (body) => body
      await approve(requestId)
      await publication('published')

      const [sent, again] = posted.splice(0).map(({ body }) => body)
      expect({ ...sent, value: BigInt(String(sent.value)) }).toMatchObject(asked)
      expect(verifyTypedData(domain, safeTx, sent, String(sent.signature))).toBe(hot.address)
      expect(again).toEqual(sent)
    })

    it('gives it only a signature the Safe contract accepts, whatever the service makes of it', async () => {
      const text = 'hello'
      const forged = { owner: other.address, signature: signature(stranger) }
      const answers: ((body: Json) => unknown)[] = [
        (body) => ({ ...body, confirmations: [...body.confirmations.slice(0, 1), forged] }),
        (body) => ({ ...body, message: 'goodbye' }),
        (body) => body
      ]
      distort = (body, path) => {
        // The message is not there until the first owner has signed it.
        return path.includes('/messages/') && posted.length ? answers.shift()!(body) : body
      }
      const reply = dapp.ask('personal_sign', [hexlify(toUtf8Bytes(text)), SAFE])
      await approve((await core.pending('sign', safeId)).requestId)
      const { result } = await reply
      expect(answers).toEqual([])
      expect(signersOf(safeMessageHash(hashMessage(text)), String(result))).toEqual(ascending)
    })

    it('signs without the service when the owners here are enough', async () => {
      contracts[SAFE] = { ...deployed(), getThreshold: 1n }
      await refresh()
      distort = () => new Response(null, { status: 503 })
      const reply = dapp.ask('personal_sign', [hexlify(toUtf8Bytes('alone')), SAFE])
      await approve((await core.pending('sign', safeId)).requestId)
      const { result } = await reply
      expect(signersOf(safeMessageHash(hashMessage('alone')), String(result))).toEqual([hot.address])
    })
  })

  describe('has a proposal previewed', () => {
    const succeeded = (hash: string) => ({
      status: '0x1',
      returnData: toBeHex(1, 32),
      logs: [
        { address: SAFE, topics: [id('ExecutionSuccess(bytes32,uint256)')], data: concat([hash, ZeroHash]) }
      ]
    })
    const failed = (hash: string) => ({
      status: '0x1',
      returnData: ZeroHash,
      logs: [
        { address: SAFE, topics: [id('ExecutionFailure(bytes32,uint256)')], data: concat([hash, ZeroHash]) }
      ]
    })
    /** A node that runs the proposal with this outcome, and by default applies the overrides it is asked to. */
    const simulating =
      (outcome: object, read?: string) =>
      ([request]: unknown[]) => {
        const { blockStateCalls } = request as {
          blockStateCalls: [
            { calls: { data: string }[]; stateOverrides: Record<string, { stateDiff: Fields }> }
          ]
        }
        const [{ calls, stateOverrides }] = blockStateCalls
        const { stateDiff } = stateOverrides[SAFE]
        const slots: Record<string, number> = { getThreshold: 4, nonce: 5 }
        return [
          {
            calls: calls.map(({ data }) => {
              const slot = slots[String(safeContract.getFunction(data.slice(0, 10))?.name)]
              return slot ? { status: '0x1', returnData: read ?? stateDiff[toBeHex(slot, 32)] } : outcome
            })
          }
        ]
      }

    it.each<[string, string, (params: unknown[]) => unknown]>([
      ['success', 'it runs', simulating(succeeded(honest.safeTxHash))],
      ['error', 'its call fails', simulating(failed(honest.safeTxHash))],
      ['error', 'it reverts', simulating({ status: '0x0', returnData: '0x' })],
      ['unavailable', 'the node ran another proposal', simulating(succeeded(held[1].safeTxHash))],
      [
        'unavailable',
        'the node shows no sign of it running',
        simulating({ ...succeeded(ZeroHash), logs: [] })
      ],
      [
        'unavailable',
        'the outcome and the log disagree',
        simulating({ ...succeeded(honest.safeTxHash), returnData: ZeroHash })
      ],
      [
        'unavailable',
        'the node ignores the state it was asked to assume',
        simulating(succeeded(honest.safeTxHash), toBeHex(99, 32))
      ],
      ['unavailable', 'the node answers nonsense', () => [{ calls: [] }]]
    ])('as %s when %s', async (status, _why, answer) => {
      node.answer('eth_getStorageAt', () => ZeroHash)
      node.answer('eth_simulateV1', answer)
      expect(await core.tray.query({ type: 'safe.simulate', ...identity() })).toMatchObject({ status })
    })
  })

  // Last: the Safe wallet is gone afterwards.
  it('changes nothing when the answer arrives after it was removed', async () => {
    const asked = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    beforeReply = () => {
      asked.resolve()
      return released.promise
    }
    const refreshed = refresh()
    await asked.promise
    await core.tray.command({ type: 'account.remove', address: safeId })
    released.resolve()
    await refreshed
    expect(core.tray.state().accounts).not.toHaveProperty(safeId)
  })
})
