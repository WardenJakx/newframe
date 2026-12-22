import { afterEach, describe, expect, test } from 'bun:test'

import { concat, dataLength, getBytes, Interface, toBeHex, Wallet, ZeroAddress } from 'ethers'

import { createSafeHandler } from '../../../../scripts/local-safe/handler.ts'
import type { SafeProposal } from '../../../features/accounts/domain/safe.ts'
import { getEip712Digests } from '../../../platform/signing/signatures/digests.ts'
import { abi as multicallAbi, multicallAddress } from '../chains/rpc/multicall/constants.ts'
import { createSafeClient, safeServiceChains } from './client.ts'
import {
  EIP1271_MAGIC_VALUE,
  EIP1271_SIGNATURE,
  getSafeMessageHash,
  getSafeTypedMessage,
  verifySafeHash
} from './integrity.ts'

const safe = '0x1111111111111111111111111111111111111111'
const owners = ['0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333']
const servers: ReturnType<typeof Bun.serve>[] = []

interface MutableSafePage {
  results: Array<
    Record<string, unknown> & {
      dataDecoded: { parameters: Array<{ value: string }> }
    }
  >
}

const responsePage = async (response: Response) => (await response.json()) as MutableSafePage

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)))
})
function setup(transform?: (request: Request, response: Response) => Promise<Response>, version = '1.4.1') {
  const handler = createSafeHandler({
    chainId: 31337,
    safe,
    owners,
    threshold: 2,
    nonce: '9007199254740993',
    version
  })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const response = await handler.fetch(request)
      return transform ? transform(request, response) : response
    }
  })
  servers.push(server)
  const client = createSafeClient({
    request: (url, init) => fetch(url, init),
    chains: { 31337: `${server.url}api` },
    timeoutMs: 100
  })
  return { client, handler }
}

function localProposal(signer: Wallet): SafeProposal {
  const unsigned: SafeProposal = {
    safeTxHash: `0x${'00'.repeat(32)}`,
    safe,
    nonce: '7',
    to: signer.address,
    value: '1',
    operation: 0,
    data: '0x',
    safeTxGas: '0',
    baseGas: '0',
    gasPrice: '0',
    gasToken: ZeroAddress,
    refundReceiver: ZeroAddress,
    confirmations: [],
    local: {
      createdAt: 1,
      origin: 'NewFrame',
      confirmations: [],
      publication: { status: 'local' },
      execution: { status: 'idle' }
    }
  }
  return {
    ...unsigned,
    safeTxHash: getEip712Digests(getSafeTypedMessage(unsigned, 31337, safe, '1.4.1'))!.eip712Digest
  }
}
describe('Safe service client over HTTP', () => {
  test('loads every page preserving precise nonces, alternatives and confirmation counts', async () => {
    const { client } = setup()
    const configuration = await client.configuration(31337, safe)
    expect(configuration.nonce).toBe('9007199254740993')
    const pending = await client.pending(31337, safe, configuration)
    expect(pending).toHaveLength(4)
    // The fixture's summary-only owner entries have no verifiable signature or contract-owner type.
    expect(pending.map((proposal) => proposal.confirmations.length)).toEqual([0, 0, 0, 0])
    expect(pending[0].nonce).toBe(pending[1].nonce)
    expect(pending[3].nonce).toBe('9007199254740995')
  })
  test('rejects identity mismatch and unsafe numeric nonce', async () => {
    for (const replacement of [
      { address: owners[0] },
      { nonce: 9007199254740992 },
      { threshold: 3 },
      { owners: [owners[0], owners[0]] }
    ]) {
      const { client } = setup(async (_, response) =>
        Response.json({ ...(await response.json()), ...replacement })
      )
      await expect(client.configuration(31337, safe)).rejects.toThrow()
    }
  })
  test('rejects malformed transaction fields without a partial result', async () => {
    for (const replacement of [
      { safe: owners[0] },
      { to: 'invalid' },
      { value: 42 },
      { value: (2n ** 256n).toString() },
      { nonce: 9007199254740992 },
      { safeTxHash: '0x12' },
      { data: '0x1' },
      { operation: 2 }
    ]) {
      const { client } = setup(async (request, response) => {
        if (!request.url.includes('/v2/')) {
          return response
        }
        const page = await responsePage(response)
        page.results[0] = { ...page.results[0], ...replacement }
        return Response.json(page)
      })
      const configuration = await client.configuration(31337, safe)
      await expect(client.pending(31337, safe, configuration)).rejects.toThrow()
    }
  })
  test('deduplicates hashes without dropping alternative proposals', async () => {
    const { client } = setup(async (request, response) => {
      if (!request.url.includes('/v2/')) {
        return response
      }
      const page = await responsePage(response)
      page.results.push(page.results[0])
      return Response.json(page)
    })
    const configuration = await client.configuration(31337, safe)
    expect(await client.pending(31337, safe, configuration)).toHaveLength(4)
  })
  test('later-page failure rejects the complete pending refresh', async () => {
    const { client } = setup(async (request, response) =>
      new URL(request.url).searchParams.has('offset') ? Response.json({}, { status: 503 }) : response
    )
    const configuration = await client.configuration(31337, safe)
    await expect(client.pending(31337, safe, configuration)).rejects.toThrow('HTTP 503')
  })
  test('rejects foreign and repeated pagination links', async () => {
    for (const foreign of [true, false]) {
      const { client } = setup(async (request, response) => {
        if (!request.url.includes('/v2/')) {
          return response
        }
        return Response.json({
          ...(await response.json()),
          next: foreign ? 'https://example.org/api/' : request.url
        })
      })
      const configuration = await client.configuration(31337, safe)
      await expect(client.pending(31337, safe, configuration)).rejects.toThrow(
        foreign ? 'Unsafe' : 'progress'
      )
    }
  })
  test('enforces Retry-After without sending another request', async () => {
    const { client, handler } = setup()
    handler.failNext(429, '30')
    await expect(client.configuration(31337, safe)).rejects.toThrow('rate limited')
    await expect(client.configuration(31337, safe)).rejects.toThrow('rate limited')
    expect(handler.requests).toHaveLength(1)
  })
  test('timeout covers a delayed body, and external cancellation stops requests', async () => {
    const { client } = setup(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              setTimeout(() => {
                try {
                  controller.enqueue(new TextEncoder().encode('{}'))
                  controller.close()
                } catch {
                  // The timeout may already have closed the connection.
                }
              }, 300)
            }
          })
        )
    )
    await expect(client.configuration(31337, safe)).rejects.toThrow()
    const abort = new AbortController()
    abort.abort()
    await expect(client.configuration(31337, safe, abort.signal)).rejects.toThrow()
  })
  test('resolves hosted services across the supported Safe chains', () => {
    const chains = safeServiceChains({ development: false })
    expect(Object.keys(chains)).toHaveLength(53)
    expect(chains[10]).toBe('https://api.safe.global/tx-service/oeth/api')
    expect(chains[56]).toBe('https://api.safe.global/tx-service/bnb/api')
    expect(chains[137]).toBe('https://api.safe.global/tx-service/pol/api')
    expect(chains[143]).toBe('https://api.safe.global/tx-service/monad/api')
    expect(chains[999]).toBe('https://api.safe.global/tx-service/hyper/api')
    expect(chains[8453]).toBe('https://api.safe.global/tx-service/base/api')
    expect(chains[9745]).toBe('https://api.safe.global/tx-service/plasma/api')
    expect(chains[42161]).toBe('https://api.safe.global/tx-service/arb1/api')
    expect(chains[81224]).toBe('https://api.safe.global/tx-service/codex/api')
  })
  test('rejects an unsupported hosted chain before sending a request', async () => {
    let requests = 0
    const client = createSafeClient({
      request: async () => {
        requests += 1
        return Response.json({})
      }
    })
    await expect(
      client.pending(999_999, safe, {
        owners,
        threshold: 2,
        nonce: '0',
        version: '1.4.1'
      })
    ).rejects.toThrow('Safe queue service is unavailable on this network')
    expect(requests).toBe(0)
  })
  test('production ignores development overrides', () => {
    expect(
      safeServiceChains({ development: false, url: 'http://localhost:1234/api', chainId: '31337' })[31337]
    ).toBeUndefined()
  })
  test('development override replaces one hosted service without dropping the others', () => {
    const chains = safeServiceChains({
      development: true,
      url: 'http://localhost:1234/api/',
      chainId: '8453'
    })
    expect(chains[8453]).toBe('http://localhost:1234/api')
    expect(chains[1]).toBe('https://api.safe.global/tx-service/eth/api')
  })
})

test('creates, reconciles, and reads an anonymous proposal with its exact retained signature', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const proposal = localProposal(signer)
  const configuration = {
    owners: [signer.address],
    threshold: 1,
    nonce: '0',
    version: '1.4.1'
  }
  const handler = createSafeHandler({
    chainId: 31337,
    safe,
    owners: configuration.owners,
    threshold: 1,
    proposals: []
  })
  const headers: Headers[] = []
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async (url, init) => {
      headers.push(new Headers(init.headers))
      return handler.fetch(new Request(url, init))
    }
  })
  const signature = signer.signingKey.sign(proposal.safeTxHash).serialized
  const confirmation = { owner: signer.address, signature }
  await expect(client.propose(31337, proposal, confirmation, 'x'.repeat(201))).rejects.toThrow()
  expect(await client.propose(31337, proposal, confirmation, 'NewFrame')).toMatchObject({
    safeTxHash: proposal.safeTxHash,
    confirmations: [signer.address]
  })
  expect(await client.propose(31337, proposal, confirmation, 'NewFrame')).toMatchObject({
    safeTxHash: proposal.safeTxHash
  })
  expect(await client.transaction(31337, safe, proposal.safeTxHash, configuration)).toMatchObject({
    safeTxHash: proposal.safeTxHash,
    integrity: { status: 'matched' }
  })
  expect(headers.every((item) => !item.has('authorization'))).toBeTrue()
  expect(handler.requests.filter((path) => path.endsWith('/multisig-transactions/'))).toHaveLength(2)
  expect(
    handler.requests.filter((path) => path.includes(`/multisig-transactions/${proposal.safeTxHash}/`))
  ).toHaveLength(3)
})

test('rejects proposal signature, reconciliation, Safe identity, and service confirmation mismatches', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const stranger = new Wallet(`0x${'9a'.repeat(32)}`)
  const proposal = localProposal(signer)
  const configuration = {
    owners: [signer.address],
    threshold: 1,
    nonce: '0',
    version: '1.4.1'
  }
  const handler = createSafeHandler({
    chainId: 31337,
    safe,
    owners: configuration.owners,
    threshold: 1,
    proposals: []
  })
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: (url, init) => handler.fetch(new Request(url, init))
  })
  await expect(
    client.propose(31337, proposal, {
      owner: signer.address,
      signature: stranger.signingKey.sign(proposal.safeTxHash).serialized
    })
  ).rejects.toThrow('mismatch')
  await expect(
    client.propose(31337, proposal, {
      signature: stranger.signingKey.sign(proposal.safeTxHash).serialized
    })
  ).rejects.toThrow('HTTP 400')

  const signature = signer.signingKey.sign(proposal.safeTxHash).serialized
  await client.propose(31337, proposal, { signature })
  await expect(client.transaction(31337, owners[0], proposal.safeTxHash, configuration)).rejects.toThrow(
    'identity'
  )

  for (const mutate of [
    (body: Record<string, unknown>) => ({ ...body, value: '2' }),
    (body: Record<string, unknown>) => ({
      ...body,
      dataDecoded: {
        method: 'transfer',
        parameters: [
          { name: 'to', type: 'address', value: signer.address },
          { name: 'value', type: 'uint256', value: '1' }
        ]
      }
    }),
    (body: Record<string, unknown>) => ({
      ...body,
      confirmations: [{ owner: signer.address, signature: '0x12', signatureType: 'EOA' }]
    }),
    (body: Record<string, unknown>) => ({
      ...body,
      confirmations: [
        { owner: signer.address, signature, signatureType: 'EOA' },
        { owner: signer.address, signature, signatureType: 'EOA' }
      ]
    })
  ]) {
    const mismatched = createSafeClient({
      chains: { 31337: 'http://safe.example/api' },
      request: async (url, init) => {
        const response = await handler.fetch(new Request(url, init))
        if (init.method !== 'GET' || !url.includes(`/multisig-transactions/${proposal.safeTxHash}/`)) {
          return response
        }
        return Response.json(mutate((await response.json()) as Record<string, unknown>))
      }
    })
    await expect(mismatched.transaction(31337, safe, proposal.safeTxHash, configuration)).rejects.toThrow()
  }

  const unsupportedDescription = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async (url, init) => {
      const response = await handler.fetch(new Request(url, init))
      if (init.method !== 'GET' || !url.includes(`/multisig-transactions/${proposal.safeTxHash}/`)) {
        return response
      }
      return Response.json({
        ...((await response.json()) as Record<string, unknown>),
        dataDecoded: {
          method: 'batch',
          parameters: [{ name: 'recipients', type: 'address[]', value: `["${signer.address}"]` }]
        }
      })
    }
  })
  expect(
    (await unsupportedDescription.transaction(31337, safe, proposal.safeTxHash, configuration)).dataDecoded
  ).toBeUndefined()
})

test('keeps contract-owner confirmations visible without exposing them as executable signatures', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const contractOwner = owners[1]
  const proposal = localProposal(signer)
  const configuration = {
    owners: [signer.address, contractOwner],
    threshold: 2,
    nonce: '0',
    version: '1.4.1'
  }
  const signature = signer.signingKey.sign(proposal.safeTxHash).serialized
  const contractSignature = `0x${'00'.repeat(64)}1b`
  const confirmations = [
    { owner: signer.address, signature, signatureType: 'EOA' },
    { owner: contractOwner, signature: contractSignature, signatureType: 'CONTRACT_SIGNATURE' }
  ]
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async (url) =>
      Response.json(
        url.endsWith('/confirmations/')
          ? { next: null, results: confirmations }
          : {
              ...proposal,
              confirmations,
              isExecuted: false,
              transactionHash: null
            }
      )
  })

  expect(await client.transaction(31337, safe, proposal.safeTxHash, configuration)).toMatchObject({
    confirmations: [signer.address, contractOwner]
  })
  expect(await client.confirmations(31337, proposal.safeTxHash)).toEqual([
    { owner: signer.address, signature }
  ])
})

test('rejects a foreign confirmation owner during queue refresh', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const foreign = new Wallet(`0x${'79'.repeat(32)}`)
  const proposal = localProposal(signer)
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async () =>
      Response.json({
        next: null,
        results: [
          {
            ...proposal,
            confirmations: [
              {
                owner: foreign.address,
                signature: foreign.signingKey.sign(proposal.safeTxHash).serialized,
                signatureType: 'EOA'
              }
            ],
            isExecuted: false
          }
        ]
      })
  })

  await expect(
    client.pending(31337, safe, {
      owners: [signer.address],
      threshold: 1,
      nonce: '0',
      version: '1.4.1'
    })
  ).rejects.toThrow('owner mismatch')
})

test('rejects a malformed EOA confirmation during queue refresh', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const proposal = localProposal(signer)
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async () =>
      Response.json({
        next: null,
        results: [
          {
            ...proposal,
            confirmations: [{ owner: signer.address, signature: '0x12', signatureType: 'EOA' }],
            isExecuted: false
          }
        ]
      })
  })

  await expect(
    client.pending(31337, safe, {
      owners: [signer.address],
      threshold: 1,
      nonce: '0',
      version: '1.4.1'
    })
  ).rejects.toThrow('Invalid Safe transaction owner signature')
})

test('keeps a current contract-owner confirmation display-only during queue refresh', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const contractOwner = owners[1]
  const proposal = localProposal(signer)
  const signature = signer.signingKey.sign(proposal.safeTxHash).serialized
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async () =>
      Response.json({
        next: null,
        results: [
          {
            ...proposal,
            confirmations: [
              { owner: signer.address, signature, signatureType: 'EOA' },
              { owner: contractOwner, signature: '0x12', signatureType: 'CONTRACT_SIGNATURE' }
            ],
            isExecuted: false
          }
        ]
      })
  })

  const [pending] = await client.pending(31337, safe, {
    owners: [signer.address, contractOwner],
    threshold: 2,
    nonce: '0',
    version: '1.4.1'
  })
  expect(pending.confirmations).toEqual([signer.address, contractOwner])
  expect(pending.local).toBeUndefined()
})

test('computes hashes and decodes calldata locally over the real service endpoint', async () => {
  const { client } = setup()
  const configuration = await client.configuration(31337, safe)
  const pending = await client.pending(31337, safe, configuration)
  expect(pending.every((proposal) => proposal.integrity?.status === 'matched')).toBe(true)
  expect(pending[2].localDecoded?.method).toBe('transfer')
  expect(pending[2].localDecoded?.parameters[1].value).toBe('1')
  expect(pending[3].localDecoded).toBeUndefined()
})

test('decodes each call of an official MultiSend batch with its contract name', async () => {
  const signer = new Wallet(`0x${'78'.repeat(32)}`)
  const token = '0x4444444444444444444444444444444444444444'
  const proxy = '0x5555555555555555555555555555555555555555'
  const transfer = new Interface(['function transfer(address,uint256)']).encodeFunctionData('transfer', [
    signer.address,
    5
  ])
  const pause = new Interface(['function pause()']).encodeFunctionData('pause')
  const packed = concat(
    [
      [token, transfer],
      [proxy, pause]
    ].map(([to, data]) => concat(['0x00', to, toBeHex(0, 32), toBeHex(dataLength(data), 32), data]))
  )
  const unsigned = {
    ...localProposal(signer),
    to: '0x40A2aCCbd92BCA938b02010E17A5b8929b49130D',
    value: '0',
    operation: 1 as const,
    data: new Interface(['function multiSend(bytes)']).encodeFunctionData('multiSend', [packed]),
    local: undefined
  }
  const proposal = {
    ...unsigned,
    safeTxHash: getEip712Digests(getSafeTypedMessage(unsigned, 31337, safe, '1.4.1'))!.eip712Digest
  }
  const client = createSafeClient({
    chains: { 31337: 'http://safe.example/api' },
    request: async () => Response.json({ next: null, results: [{ ...proposal, isExecuted: false }] }),
    decode: async (address, _chainId, data) =>
      address === proxy
        ? {
            contractAddress: proxy,
            contractName: 'ERC1967Proxy',
            source: 'Sourcify',
            selector: data.slice(0, 10),
            signature: 'pause()',
            method: 'pause',
            args: []
          }
        : undefined
  })
  const [pending] = await client.pending(31337, safe, {
    owners: [signer.address],
    threshold: 1,
    nonce: '0',
    version: '1.4.1'
  })
  expect(pending.batch).toEqual([
    {
      operation: 0,
      to: token,
      value: '0',
      data: transfer,
      decoded: {
        method: 'transfer',
        parameters: [
          { name: 'to', type: 'address', value: signer.address },
          { name: 'value', type: 'uint256', value: '5' }
        ],
        source: 'Local function selector'
      }
    },
    {
      operation: 0,
      to: proxy,
      value: '0',
      data: pause,
      decoded: { method: 'pause', parameters: [], source: 'Sourcify', contractName: 'ERC1967Proxy' }
    }
  ])
})

test('retains offending proposals when any signed field is changed by the service', async () => {
  for (const replacement of [
    { to: owners[1] },
    { value: '1' },
    { data: '0x01' },
    { operation: 1 },
    { safeTxGas: '1' },
    { baseGas: '1' },
    { gasPrice: '1' },
    { gasToken: owners[1] },
    { refundReceiver: owners[1] },
    { nonce: '9007199254740999' }
  ]) {
    const { client } = setup(async (request, response) => {
      if (!request.url.includes('/v2/')) {
        return response
      }
      const page = await responsePage(response)
      page.results[0] = { ...page.results[0], ...replacement }
      return Response.json(page)
    })
    const configuration = await client.configuration(31337, safe)
    const pending = await client.pending(31337, safe, configuration)
    expect(pending).toHaveLength(4)
    expect(pending[0].integrity?.status).toBe('mismatch')
    expect(pending[0].integrity?.computedHash).not.toBe(pending[0].safeTxHash)
  }
})

test('distinguishes missing fields and versions from inconsistent service descriptions', async () => {
  const { client } = setup(async (request, response) => {
    if (!request.url.includes('/v2/')) {
      return response
    }
    const page = await responsePage(response)
    if (!new URL(request.url).searchParams.has('offset')) {
      delete page.results[0].baseGas
    } else {
      page.results[0].dataDecoded.parameters[1].value = '2'
    }
    return Response.json(page)
  })
  const configuration = await client.configuration(31337, safe)
  const pending = await client.pending(31337, safe, configuration)
  expect(pending[0].integrity?.status).toBe('unavailable')
  expect(pending[2].integrity?.status).toBe('mismatch')
  expect(pending[2].integrity?.reason).toContain('description')
  expect(pending[2].localDecoded?.parameters[1].value).toBe('1')
  const unknown = await client.pending(31337, safe, { ...configuration, version: '9.0.0' })
  expect(unknown[1].integrity?.status).toBe('unavailable')
})

test('uses explicit legacy domains and binds modern hashes to the watched chain and Safe', async () => {
  for (const version of ['1.1.1', '1.2.0', '1.3.0', '1.4.1', '1.5.0']) {
    const { client } = setup(undefined, version)
    const configuration = await client.configuration(31337, safe)
    const [proposal] = await client.pending(31337, safe, configuration)
    expect(proposal.integrity?.status).toBe('matched')
    expect(verifySafeHash(proposal, 31337, owners[1], version).status).toBe('mismatch')
    expect(verifySafeHash(proposal, 1, safe, version).status).toBe(
      ['1.1.1', '1.2.0'].includes(version) ? 'matched' : 'mismatch'
    )
  }
})

test('discovers contracts through the requested chain and imports configuration without a queue service', async () => {
  const { Interface } = await import('ethers')
  const abi = new Interface([
    'function VERSION() view returns (string)',
    'function getOwners() view returns (address[])',
    'function getThreshold() view returns (uint256)',
    'function nonce() view returns (uint256)'
  ])
  const multicall = new Interface(multicallAbi)
  const calls: string[] = []
  const client = createSafeClient({
    request: async () => {
      throw new Error('Discovery must not use HTTP')
    },
    chains: {},
    call: async (chainId, address, data) => {
      expect(chainId).toBe(8453)
      expect(address).toBe(multicallAddress)
      const [decodedBatch] = multicall.decodeFunctionData('aggregate3', data)
      const batch = decodedBatch as Array<{ target: string; callData: string }>
      return multicall.encodeFunctionResult('aggregate3', [
        Array.from(batch, (entry) => {
          expect(entry.target).toBe(safe)
          const method = abi.getFunction(entry.callData.slice(0, 10))!.name
          calls.push(method)
          let result: bigint | string | string[] = 9n
          if (method === 'VERSION') {
            result = '1.4.1'
          } else if (method === 'getOwners') {
            result = owners
          } else if (method === 'getThreshold') {
            result = 2n
          }
          return {
            success: true,
            returnData: abi.encodeFunctionResult(method, [result])
          }
        })
      ])
    }
  })
  expect(await client.discover(8453, safe)).toEqual({ version: '1.4.1', owners })
  expect(calls).toEqual(['VERSION', 'getOwners'])
  expect(await client.configuration(8453, safe)).toEqual({
    version: '1.4.1',
    owners,
    threshold: 2,
    nonce: '9'
  })
  calls.length = 0
  expect(await client.queueState(8453, safe)).toEqual({ nonce: '9' })
  expect(calls).toEqual(['nonce'])
})

test('rejects empty contract responses and bounds unresponsive chain probes', async () => {
  const client = createSafeClient({ request: fetch, call: async () => '0x' })
  await expect(client.discover(1, safe)).rejects.toThrow()
  const hanging = createSafeClient({ request: fetch, timeoutMs: 5, call: () => new Promise(() => {}) })
  await expect(hanging.discover(1, safe)).rejects.toThrow('Safe chain request timed out')
})

test('publishes real owner signatures over HTTP and retrieves the retained bytes across pages', async () => {
  const signers = [new Wallet(`0x${'12'.repeat(32)}`), new Wallet(`0x${'34'.repeat(32)}`)]
  const handler = createSafeHandler({
    chainId: 31337,
    safe,
    owners: signers.map((wallet) => wallet.address),
    threshold: 2,
    pageSize: 1
  })
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => handler.fetch(request) })
  servers.push(server)
  const client = createSafeClient({ request: fetch, chains: { 31337: `${server.url}api` } })
  const configuration = await client.configuration(31337, safe)
  const [proposal, other] = await client.pending(31337, safe, configuration)
  const signature = signers[0].signingKey.sign(proposal.safeTxHash).serialized
  expect(await client.confirmations(31337, proposal.safeTxHash)).toEqual([])
  await client.confirm(31337, proposal.safeTxHash, signature)
  await client.confirm(31337, proposal.safeTxHash, signature)
  const personal = await signers[0].signMessage(getBytes(proposal.safeTxHash))
  const alternative = `${personal.slice(0, -2)}${(Number.parseInt(personal.slice(-2), 16) + 4).toString(16)}`
  await client.confirm(31337, proposal.safeTxHash, alternative)
  await client.confirm(31337, proposal.safeTxHash, signers[1].signingKey.sign(proposal.safeTxHash).serialized)
  expect(await client.confirmations(31337, proposal.safeTxHash)).toEqual([
    { owner: signers[0].address, signature },
    { owner: signers[1].address, signature: signers[1].signingKey.sign(proposal.safeTxHash).serialized }
  ])
  await expect(client.confirm(31337, other.safeTxHash, signature)).rejects.toThrow('HTTP 400')
  await expect(client.confirm(31337, `0x${'00'.repeat(32)}`, signature)).rejects.toThrow('HTTP 404')
  await expect(
    client.confirm(
      31337,
      proposal.safeTxHash,
      new Wallet(`0x${'56'.repeat(32)}`).signingKey.sign(proposal.safeTxHash).serialized
    )
  ).rejects.toThrow('HTTP 400')
  // The queue fixture omits signature bytes from its v2 summary, so the client does not trust the count.
  expect((await client.pending(31337, safe, configuration))[0].confirmations).toHaveLength(0)
})

test('confirmation pagination isolates malformed entries and rejects unsafe or repeating links', async () => {
  const signer = new Wallet(`0x${'12'.repeat(32)}`)
  const hash = `0x${'11'.repeat(32)}`
  const signature = signer.signingKey.sign(hash).serialized
  let next: string | null = null
  const client = createSafeClient({
    chains: { 1: 'https://safe.example/api' },
    request: async () =>
      Response.json({
        next,
        results: [{ owner: signer.address, signature }, { owner: owners[1], signature: null }, null]
      })
  })
  expect(await client.confirmations(1, hash)).toEqual([{ owner: signer.address, signature }])
  for (const unsafe of [
    'https://elsewhere.example/',
    '/api/v1/another/',
    `https://user:pass@safe.example/api/v1/multisig-transactions/${hash}/confirmations/`,
    `?offset=1#fragment`
  ]) {
    next = unsafe
    await expect(client.confirmations(1, hash)).rejects.toThrow('Unsafe')
  }
  next = '?offset=1'
  await expect(client.confirmations(1, hash)).rejects.toThrow('progress')
})

test('confirmation POST shares HTTP errors, cooldown, cancellation, redirect and body timeout handling', async () => {
  const hash = `0x${'11'.repeat(32)}`
  const signature = `0x${'11'.repeat(64)}1b`
  let count = 0
  const client = createSafeClient({
    request: async (_url, init) => {
      count++
      expect(init.method).toBe('POST')
      expect(init.redirect).toBe('error')
      if (typeof init.body !== 'string') {
        throw new Error('Expected confirmation request body to be a string')
      }
      expect(JSON.parse(init.body)).toEqual({ signature })
      return Response.json({}, { status: 429, headers: { 'Retry-After': '30' } })
    }
  })
  await expect(client.confirm(1, hash, signature)).rejects.toThrow('rate limited')
  await expect(client.confirmations(1, hash)).rejects.toThrow('rate limited')
  expect(count).toBe(1)
  for (const status of [401, 403, 422, 500]) {
    const failing = createSafeClient({ request: async () => Response.json({}, { status }) })
    await expect(failing.confirm(1, hash, signature)).rejects.toThrow(`HTTP ${status}`)
  }
  const aborted = new AbortController()
  aborted.abort()
  const unused = createSafeClient({
    request: async () => {
      throw new Error('Must not send')
    }
  })
  await expect(unused.confirm(1, hash, signature, aborted.signal)).rejects.toThrow()
  const { client: delayed } = setup(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            setTimeout(() => {
              try {
                controller.close()
              } catch {
                // Timeout may already have closed the response stream.
              }
            }, 300)
          }
        })
      )
  )
  await expect(delayed.confirm(31337, hash, signature)).rejects.toThrow()
})

test('creates, confirms, and retrieves locally verified Safe messages', async () => {
  const signers = [new Wallet(`0x${'12'.repeat(32)}`), new Wallet(`0x${'34'.repeat(32)}`)]
  const configuration = {
    owners: signers.map((signer) => signer.address),
    threshold: 2,
    nonce: '0',
    version: '1.4.1'
  }
  const handler = createSafeHandler({
    chainId: 31337,
    safe,
    owners: configuration.owners,
    threshold: 2,
    version: configuration.version
  })
  const client = createSafeClient({
    chains: { 31337: 'http://safe.local/api' },
    request: (url, init) => handler.fetch(new Request(url, init))
  })
  const message = 'Safe says hello'
  const hash = getSafeMessageHash(message, 31337, safe, configuration.version)
  const first = signers[0].signingKey.sign(hash).serialized
  const second = signers[1].signingKey.sign(hash).serialized
  expect(await client.createMessage(31337, safe, message, first, configuration)).toBe(hash)
  expect((await client.getMessage(31337, safe, hash, configuration)).confirmations).toEqual([
    { owner: signers[0].address, signature: first }
  ])
  await client.confirmMessage(31337, hash, second, configuration.owners)
  const stored = await client.getMessage(31337, safe, hash, configuration)
  expect(stored.message).toBe(message)
  expect(stored.confirmations.map(({ owner }) => owner).sort()).toEqual(configuration.owners.toSorted())
  expect(stored.preparedSignature).toHaveLength(2 + 130 * 2)
  await expect(
    client.confirmMessage(
      31337,
      hash,
      new Wallet(`0x${'56'.repeat(32)}`).signingKey.sign(hash).serialized,
      configuration.owners
    )
  ).rejects.toThrow('owner')
})

test('rejects service message identity, hash, confirmation, and prepared-signature mismatches', async () => {
  const signer = new Wallet(`0x${'12'.repeat(32)}`)
  const configuration = { owners: [signer.address], threshold: 1, nonce: '0', version: '1.4.1' }
  const message = 'trusted payload'
  const hash = getSafeMessageHash(message, 1, safe, configuration.version)
  const signature = signer.signingKey.sign(hash).serialized
  const valid = {
    safe,
    messageHash: hash,
    message,
    confirmations: [{ owner: signer.address, signature, signatureType: 'EOA' }],
    preparedSignature: signature
  }
  for (const replacement of [
    { safe: owners[0] },
    { messageHash: `0x${'00'.repeat(32)}` },
    { message: 'tampered payload' },
    { confirmations: [{ owner: owners[0], signature, signatureType: 'EOA' }] },
    { preparedSignature: `0x${'00'.repeat(65)}` }
  ]) {
    const client = createSafeClient({
      chains: { 1: 'https://safe.example/api' },
      request: async () => Response.json({ ...valid, ...replacement })
    })
    await expect(client.getMessage(1, safe, hash, configuration)).rejects.toThrow()
  }
})

test('accepts only the EIP-1271 magic response from the injected chain call', async () => {
  const hash = `0x${'11'.repeat(32)}`
  const abi = new Interface([EIP1271_SIGNATURE])
  for (const [result, valid] of [
    [`${EIP1271_MAGIC_VALUE}${'0'.repeat(56)}`, true],
    [`0xffffffff${'0'.repeat(56)}`, false],
    ['0x', false]
  ] as const) {
    const client = createSafeClient({
      request: fetch,
      call: async (chainId, address, data) => {
        expect(chainId).toBe(1)
        expect(address).toBe(safe)
        expect(Array.from(abi.decodeFunctionData('isValidSignature', data))).toEqual([hash, '0x1234'])
        return result
      }
    })
    expect(await client.validateMessage(1, safe, hash, '0x1234')).toBe(valid)
  }
})
