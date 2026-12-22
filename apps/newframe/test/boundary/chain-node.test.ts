import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { HOT, startCore } from '../core/index.ts'
import { createVirtualNode } from '../core/node.ts'

const core = await startCore()
afterAll(() => core.stop())
await core.addHotAccount()
await core.trustExtension()
const dapp = await core.connectDapp()
await core.grantAccess(dapp)
beforeEach(() => core.rest())

const added = createVirtualNode(1337)
core.desktop.serve('node.example', added.handle)
const chains = () => core.tray.state().chains.ethereum
const waiting = () => core.requests().filter(({ status }) => !status)
const add = (chain: object = {}) =>
  dapp.ask('wallet_addEthereumChain', [
    {
      chainId: '0x539',
      chainName: 'Local',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: ['https://node.example'],
      ...chain
    }
  ])
const resolve = (requestId: string, approved: boolean) =>
  core.tray.command({ type: 'chain.request-resolve', requestId, approved })

describe('a chain a dapp asks to add', () => {
  it.each([
    ['its node is not on the web', { rpcUrls: ['file:///etc/passwd'] }],
    ['its node address carries a login', { rpcUrls: ['https://user:pass@node.example'] }],
    ['one of its nodes is unusable', { rpcUrls: ['https://node.example', 'javascript:alert(1)'] }],
    ['it has no node', { rpcUrls: [] }],
    ['its explorer is a script', { blockExplorerUrls: ['javascript:alert(1)'] }],
    ['its chain ID is not one', { chainId: 'mainnet' }],
    ['its chain ID is zero', { chainId: '0x0' }],
    ['its chain ID is too large to compare exactly', { chainId: '0x20000000000000' }],
    ['it has no chain ID', { chainId: undefined }],
    ['its currency is incomplete', { nativeCurrency: { name: 'Ether' } }]
  ])('is refused without asking the human when %s', async (_why, chain) => {
    expect((await add(chain)).error).toBeDefined()
    expect(waiting()).toEqual([])
  })

  it('is not contacted until the human approves, and not kept if its node reports another chain', async () => {
    const reply = add()
    const { requestId } = await core.pending('addChain')
    expect(added.requests).toEqual([])

    for (const answer of ['0x53a', 'nonsense', 1337, null]) {
      added.answer('eth_chainId', () => answer)
      expect(await resolve(requestId, true)).toMatchObject({ ok: false })
      expect(chains()).not.toHaveProperty('1337')
    }

    added.answer('eth_chainId', () => '0x539')
    expect(await resolve(requestId, true)).toEqual({ ok: true })
    expect((await reply).result).toBeNull()
    expect(chains()[1337]).toMatchObject({ name: 'Local', on: true })
  })

  it('does not replace the node of a chain Newframe already has', async () => {
    const before = chains()[1].connection.primary.custom
    expect((await add({ chainId: '0x1', rpcUrls: ['https://node.example/hijack'] })).error).toBeUndefined()
    expect(chains()[1].connection.primary.custom).toBe(before)
  })
})

it("is the human's to replace: a node they enter is kept only if it reports that chain", async () => {
  const other = createVirtualNode(10)
  core.desktop.serve('other.example', other.handle)
  const set = (url: string) => core.tray.command({ type: 'chain.primary-rpc-set', chainId: 1, url })
  expect(await set('https://other.example')).toMatchObject({ ok: false })
  expect(chains()[1].connection.primary.custom).toBe('')

  other.answer('eth_chainId', () => '0x1')
  expect(await set('https://other.example')).toEqual({ ok: true })
  await core.tray.until(
    ({ chains }) => chains.ethereum[1].connection.primary.custom === 'https://other.example'
  )
})

describe('a node that misbehaves', () => {
  const node = core.nodes[10]
  const read = (method: string, params: unknown = []) => dapp.ask(method, params, { chainId: '0xa' })

  it('gives its errors to the dapp as errors', async () => {
    node.answer('eth_getBalance', () => {
      throw new Error('header not found')
    })
    expect(await read('eth_getBalance', [HOT.address, 'latest'])).toMatchObject({
      error: { message: expect.stringContaining('header not found') as string }
    })
  })

  it('cannot make Newframe sign a transaction that spends without limit', async () => {
    node.answer('eth_estimateGas', () => '0xffffffffffff')
    node.answer('eth_gasPrice', () => '0xffffffffffffffff')
    node.answer('eth_maxPriorityFeePerGas', () => '0xffffffffffffffff')
    node.answer('eth_feeHistory', () => ({
      oldestBlock: '0x1',
      baseFeePerGas: ['0xffffffffffffffff', '0xffffffffffffffff'],
      gasUsedRatio: [0.5],
      reward: [['0xffffffffffffffff']]
    }))
    const reply = read('eth_sendTransaction', [
      { from: HOT.address, to: '0x1111111111111111111111111111111111111111', value: '0x1', chainId: '0xa' }
    ])
    const { requestId } = await core.pending('transaction')
    await core.tray.command({ type: 'request.approve', requestId })
    expect((await reply).error?.message).toBe('Max fee is over hard limit')
    expect(node.broadcast).toEqual([])
  })
})
