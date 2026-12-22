import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import {
  hexlify,
  Interface,
  MaxUint256,
  toUtf8Bytes,
  Transaction,
  verifyTypedData,
  zeroPadValue
} from 'ethers'

import type {
  AddTokenRequest,
  PermitSignatureRequest,
  TransactionRequest
} from '../../src/features/requests/contract/requests.ts'
import { EXTENSION_ORIGIN, HOT, startCore } from '../core/index.ts'

const core = await startCore()
afterAll(() => core.stop())
await core.addHotAccount()
await core.trustExtension()
const dapp = await core.connectDapp()
await core.grantAccess(dapp)
beforeEach(() => core.rest())

const { tray } = core
const node = core.nodes[1]
const recipient = '0x1111111111111111111111111111111111111111'
const spender = '0x3333333333333333333333333333333333333333'
const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
/** Claims to be USDC, from another address. */
const lookalike = '0x4444444444444444444444444444444444444444'
/** An account in the profile that the human has not let the extension see. */
const unseen = '0xabababababababababababababababababababab'
await tray.command({ type: 'account.create', source: 'watch', operationId: 'watch', addressOrName: unseen })
await tray.until(({ accounts }) => accounts[unseen])

const erc20 = new Interface([
  'function approve(address spender, uint256 value)',
  'function decimals() view returns (uint8)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function totalSupply() view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)'
])
const multicall = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[]) returns ((bool success, bytes returnData)[])'
])
type Read = { target: string; callData: string }
const token = { decimals: 6, name: 'USD Coin', symbol: 'USDC', totalSupply: 10n ** 15n }
node.answer('eth_call', ([call]) => {
  const batch = multicall.parseTransaction({ data: (call as { data: string }).data })
  const read = ({ target, callData }: Read) => {
    const field = erc20.getFunction(callData.slice(0, 10))?.name as keyof typeof token | undefined
    return field && [usdc, lookalike].includes(target)
      ? { success: true, returnData: erc20.encodeFunctionResult(field, [token[field]]) }
      : { success: false, returnData: '0x' }
  }
  return batch ? multicall.encodeFunctionResult('aggregate3', [(batch.args[0] as Read[]).map(read)]) : '0x'
})

const waiting = () => core.requests().filter(({ status }) => !status)
const approve = (requestId: string) => tray.command({ type: 'request.approve', requestId })
const reject = (requestId: string) => tray.command({ type: 'request.reject', requestId })
const send = (transaction: object = {}, extra?: object) =>
  dapp.ask(
    'eth_sendTransaction',
    [{ from: HOT.address, to: recipient, value: '0x5', gas: '0x5208', ...transaction }],
    { chainId: '0x1', ...extra }
  )
const lastSent = (from = node) => Transaction.from(String(from.broadcast.at(-1)))
const shown = <T>(requestId: string) =>
  core.requests().find((request) => request.requestId === requestId) as T | undefined

describe('an account the extension may not see', () => {
  it('stays unknown to dapps, even while it is the selected account', async () => {
    const newcomer = await core.connectDapp('https://newcomer.example')
    await newcomer.ask('eth_subscribe', ['accountsChanged'])
    await dapp.ask('eth_subscribe', ['accountsChanged'])
    await tray.command({ type: 'account.select', accountId: unseen })
    await tray.until(({ currentAccount }) => currentAccount === unseen)

    expect((await dapp.ask('eth_accounts')).result).toEqual([HOT.address])
    for (const from of [unseen, unseen.toUpperCase().replace('X', 'x')]) {
      const named = (await send({ from })).error
      expect(named?.code).toBe(4001)
      // Nothing tells it apart from an address Newframe has never seen.
      expect((await send({ from: spender })).error).toEqual(named)
      expect((await dapp.ask('personal_sign', ['0x6869', from])).error).toEqual(named)
    }
    expect(core.requests(unseen)).toEqual([])

    await core.grantAccess(newcomer)
    expect((await newcomer.ask('eth_accounts')).result).toEqual([HOT.address])
    expect(JSON.stringify([dapp.events, newcomer.events])).not.toContain(unseen)
  })

  it('includes one it could see before: access withdrawn ends at once what dapps were granted', async () => {
    const extensionId = new URL(EXTENSION_ORIGIN).hostname
    const allow = async (...accountIds: string[]) => {
      await tray.command({ type: 'extension.access-open', extensionId })
      const grant = { all: false, accountIds }
      expect(await tray.command({ type: 'extension.access-respond', extensionId, grant })).toEqual({
        ok: true
      })
    }
    dapp.events.length = 0
    for (const accountIds of [[], [unseen]]) {
      await allow(...accountIds)
      expect((await dapp.ask('eth_accounts')).result).toEqual([])
      expect((await send()).error?.code).toBe(4001)
    }
    await allow(HOT.address)
    expect((await dapp.ask('eth_accounts')).result).toEqual([HOT.address])
    expect(dapp.events).toMatchObject([{ params: { result: [] } }, { params: { result: [HOT.address] } }])
  })
})

describe('the chain a dapp is on', () => {
  it('is its own to change, and only it is told', async () => {
    const other = await core.connectDapp('https://other.example')
    for (const each of [dapp, other]) {
      each.events.length = 0
      await each.ask('eth_subscribe', ['chainChanged'])
    }
    expect((await dapp.ask('wallet_switchEthereumChain', [{ chainId: '0xa' }])).result).toBeNull()
    expect((await dapp.ask('eth_chainId')).result).toBe('0xa')
    expect((await other.ask('eth_chainId')).result).toBe('0x1')
    expect(dapp.events).toMatchObject([{ params: { result: '0xa' } }])
    expect(other.events).toEqual([])
    await dapp.ask('wallet_switchEthereumChain', [{ chainId: '0x1' }])
  })

  it.each([
    ['is not one of ours', [{ chainId: '0x539' }], 4902],
    ['the human turned off', [{ chainId: '0x64' }], 4902],
    ['is not a chain ID', [{ chainId: 'mainnet' }], -1],
    ['is zero', [{ chainId: '0x0' }], -1],
    ['cannot be compared exactly', [{ chainId: '0x20000000000001' }], -1],
    ['is missing', [], -1]
  ])('does not change to one that %s', async (_why, params, code) => {
    expect((await dapp.ask('wallet_switchEthereumChain', params)).error?.code).toBe(code)
    expect((await dapp.ask('eth_chainId')).result).toBe('0x1')
  })
})

describe('a token a dapp suggests', () => {
  const suggest = (options: object, type = 'ERC20') =>
    dapp.ask('wallet_watchAsset', {
      type,
      options: { address: usdc, symbol: 'USDC', decimals: 6, ...options }
    })

  it('is described by its contract, not by the dapp, and is not added until the human reviews it', async () => {
    await suggest({
      address: lookalike,
      symbol: 'ETH',
      name: 'Ether',
      decimals: 0,
      image: 'http://evil.example/logo.svg'
    })
    const { requestId, token: suggested, warning } = (await core.pending('addToken')) as AddTokenRequest
    expect(suggested).toEqual({
      address: lookalike,
      chainId: 1,
      decimals: 6,
      name: 'USD Coin',
      symbol: 'USDC'
    })
    expect(warning).toContain('Another token uses this name')
    await reject(requestId)
    expect(tray.state().tokens.byId).not.toHaveProperty(`1:${lookalike}`)
  })

  it.each([
    ['has no valid address', { address: '0x1234' }, 'ERC20'],
    ['has an address without a checksum', { address: usdc.toLowerCase() }, 'ERC20'],
    ['has no contract', { address: recipient }, 'ERC20'],
    ['is on a chain the human turned off', { chainId: 100 }, 'ERC20'],
    ['names a chain that is not one', { chainId: '0x1' }, 'ERC20'],
    ['is an NFT', {}, 'ERC721']
  ])('is refused without asking the human when it %s', async (_why, options, type) => {
    expect((await suggest(options, type)).error).toBeDefined()
    expect(waiting()).toEqual([])
  })
})

describe('the fees a dapp asks for', () => {
  const gwei = 10n ** 9n
  // The node reports a base fee of 1 gwei and a tip of 1 gwei; two full blocks raise a base fee by 1.125 twice.
  const base = 1_265_625_000n
  it.each([
    ['are ours when it asks for none', {}, base + gwei, gwei],
    [
      'are ours when it asks for nonsense',
      { maxFeePerGas: 'junk', maxPriorityFeePerGas: 'junk' },
      base + gwei,
      gwei
    ],
    ['are used when complete', { maxFeePerGas: '0xb2d05e00', maxPriorityFeePerGas: '0x1' }, 3n * gwei, 1n],
    ['get our tip when it names only a total', { maxFeePerGas: '0xb2d05e00' }, 3n * gwei, gwei],
    [
      'get our base fee when it names only a tip',
      { maxPriorityFeePerGas: '0x77359400' },
      base + 2n * gwei,
      2n * gwei
    ]
  ])('%s', async (_what, fees, maxFeePerGas, maxPriorityFeePerGas) => {
    const reply = send(fees)
    await approve((await core.pending('transaction')).requestId)
    expect((await reply).error).toBeUndefined()
    expect(lastSent()).toMatchObject({ type: 2, maxFeePerGas, maxPriorityFeePerGas })
  })

  it('are a single price on a chain without a fee market', async () => {
    const legacy = core.nodes[56]
    legacy.answer('eth_feeHistory', () => {
      throw new Error('method not found')
    })
    for (const [fees, gasPrice] of [
      [{}, 2n * gwei],
      [{ gasPrice: '0xb2d05e00' }, 3n * gwei]
    ] as const) {
      const reply = send({ chainId: '0x38', ...fees }, { chainId: '0x38' })
      await approve((await core.pending('transaction')).requestId)
      expect((await reply).error).toBeUndefined()
      expect(lastSent(legacy)).toMatchObject({ chainId: 56n, gasPrice, maxFeePerGas: null })
    }
  })

  it('are never paid above the limit, even if the human approves', async () => {
    const sent = node.broadcast.length
    // 2 ETH over 21,000 gas is just over 95,238 gwei a unit.
    for (const fees of [
      { maxFeePerGas: '0x569e8ffb8d00', maxPriorityFeePerGas: '0x1' },
      { gas: '0xffffffffff', maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0x1' }
    ]) {
      const reply = send(fees)
      await approve((await core.pending('transaction')).requestId)
      expect((await reply).error?.message).toBe('Max fee is over hard limit')
    }
    expect(node.broadcast).toHaveLength(sent)
  })
})

describe('a token approval', () => {
  const edit = (requestId: string, amount: string, extra: object = {}) =>
    tray.command({
      type: 'request.token-approval-update',
      requestKind: 'transaction',
      actionId: 'erc20:approve',
      requestId,
      amount,
      ...extra
    })
  const askToSpend = async (data = erc20.encodeFunctionData('approve', [spender, MaxUint256])) => {
    const reply = send({ to: usdc, value: '0x0', data, gas: '0xffff', nonce: '0x20' })
    const { requestId } = await core.pending('transaction')
    return { reply, requestId }
  }

  it('is sent with the amount the human chose, and otherwise unchanged', async () => {
    const { reply, requestId } = await askToSpend()
    await tray.until(() => shown<TransactionRequest>(requestId)?.recognizedActions.length)
    const before = shown<TransactionRequest>(requestId)!
    expect(before.recognizedActions).toMatchObject([
      {
        data: {
          amount: `0x${MaxUint256.toString(16)}`,
          decimals: 6,
          symbol: 'USDC',
          spender: { address: spender }
        }
      }
    ])
    for (const [amount, extra] of [
      ['-1', {}],
      ['1.5', {}],
      [`0x1${'0'.repeat(64)}`, {}],
      ['5', { spender: recipient }],
      ['5', { actionId: 'erc20:transfer' }],
      ['5', { requestKind: 'permit', actionId: undefined }],
      ['5', { requestId: 'another' }]
    ] as const) {
      expect(await edit(requestId, amount, extra)).toMatchObject({ ok: false })
    }
    expect(shown<TransactionRequest>(requestId)).toEqual(before)

    expect(await edit(requestId, '5')).toEqual({ ok: true })
    expect(shown<TransactionRequest>(requestId)?.recognizedActions).toMatchObject([{ data: { amount: '5' } }])
    await approve(requestId)
    expect((await reply).error).toBeUndefined()
    const { to, value, nonce, data, gasLimit } = lastSent()
    expect({ to, value, nonce, data, gasLimit }).toEqual({
      to: usdc,
      value: 0n,
      nonce: 32,
      data: erc20.encodeFunctionData('approve', [spender, 5n]),
      gasLimit: 65_535n
    })
  })

  it('by signature is signed with the amount the human chose, and otherwise unchanged', async () => {
    const domain = { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: usdc }
    const uint = (name: string) => ({ name, type: 'uint256' })
    const Permit = [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      uint('value'),
      uint('nonce'),
      uint('deadline')
    ]
    const EIP712Domain = [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      uint('chainId'),
      { name: 'verifyingContract', type: 'address' }
    ]
    const message = {
      owner: HOT.address,
      spender,
      value: MaxUint256.toString(),
      nonce: '0',
      deadline: '2000000000'
    }
    const typedData = { domain, message, primaryType: 'Permit', types: { EIP712Domain, Permit } }
    const reply = dapp.ask('eth_signTypedData_v4', [HOT.address, JSON.stringify(typedData)])
    const { requestId } = await core.pending('signErc20Permit')
    const permit = () => shown<PermitSignatureRequest>(requestId)
    await tray.until(() => permit()?.tokenData.decimals)
    expect(permit()).toMatchObject({ permit: { value: message.value }, tokenData: { symbol: 'USDC' } })

    const permitted = (amount: string, extra?: object) =>
      tray.command({
        type: 'request.token-approval-update',
        requestKind: 'permit',
        requestId,
        amount,
        ...extra
      })
    expect(await permitted('5', { spender: recipient })).toMatchObject({ ok: false })
    expect(await permitted('5')).toEqual({ ok: true })
    expect(permit()).toMatchObject({ permit: { value: '5', spender: { address: spender } } })
    await approve(requestId)
    const signature = String((await reply).result)
    const signer = verifyTypedData(domain, { Permit }, { ...message, value: '5' }, signature)
    expect(signer.toLowerCase()).toBe(HOT.address)
  })
})

describe('what a node says a transaction would do', () => {
  const log = (event: 'Transfer' | 'Approval', from: string, to: string, amount: bigint, address = usdc) => ({
    address,
    ...erc20.encodeEventLog(event, [from, to, amount])
  })
  const simulated = async (calls: unknown) => {
    node.answer('eth_simulateV1', () => [{ calls }])
    void send({ to: usdc, value: '0x0', data: '0x12345678' })
    const { requestId } = await core.pending('transaction')
    const simulation = await tray.until(() => {
      const { simulation } = shown<TransactionRequest>(requestId) ?? {}
      return simulation?.status === 'loading' ? undefined : simulation
    })
    await reject(requestId)
    return simulation
  }

  it("is shown as what the account gains, loses and allows, leaving out other people's", async () => {
    const native = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
    const nft = { ...log('Transfer', HOT.address, spender, 1n), data: '0x' }
    nft.topics = [...nft.topics, zeroPadValue('0x07', 32)]
    const { status, effects } = await simulated([
      {
        status: '0x1',
        returnData: '0x',
        logs: [
          log('Transfer', HOT.address, spender, 900n),
          log('Transfer', spender, HOT.address, 200n),
          log('Transfer', spender, recipient, 5_000n),
          log('Transfer', recipient, HOT.address, 3n, native),
          log('Approval', HOT.address, spender, MaxUint256),
          log('Approval', recipient, spender, 1n),
          nft
        ]
      }
    ])
    expect(status).toBe('success')
    expect(effects).toMatchObject([
      { kind: 'native', direction: 'in', amount: '0x3', decimals: 18 },
      { kind: 'erc20', direction: 'out', amount: '0x2bc', decimals: 6, symbol: 'USDC' },
      { kind: 'allowance', spenderAddress: spender, amount: `0x${MaxUint256.toString(16)}` }
    ])
  })

  it('is not shown as harmless when it fails or makes no sense', async () => {
    const quiet = { status: '0x1', returnData: '0x', logs: [] }
    expect(await simulated([{ ...quiet, status: '0x0' }])).toMatchObject({ status: 'error' })
    for (const calls of [
      [],
      [quiet, quiet],
      [{ ...quiet, logs: [{ address: 'usdc' }] }],
      [{ ...quiet, status: 1 }],
      'ok'
    ]) {
      const simulation = await simulated(calls)
      expect(simulation).toMatchObject({ status: 'unavailable' })
      expect(simulation.effects).toBeUndefined()
    }
  })
})

it('a message that is not text is shown as the bytes it is', async () => {
  const hash = `0x${'41'.repeat(32)}`
  for (const [message, decodedMessage] of [
    [hexlify(toUtf8Bytes('Zażółć 👋')), 'Zażółć 👋'],
    // 32 bytes may be the hash of a transaction, whatever they spell.
    [hash, hash],
    ['0xc328', '0xc328'],
    ['plain text', 'plain text']
  ]) {
    const reply = dapp.ask('personal_sign', [message, HOT.address])
    const { requestId } = await core.pending('sign')
    expect(shown<object>(requestId)).toMatchObject({ data: { decodedMessage } })
    await reject(requestId)
    await reply
  }
})

describe('a transaction still waiting on its chain', () => {
  it('is only replaced once the human approves, with the same nonce, more fees and no other change', async () => {
    const reply = send({ value: '0x7', data: '0xabcd', gas: '0xffff', nonce: '0x30' })
    const original = await core.pending('transaction')
    await approve(original.requestId)
    await reply
    const first = lastSent()

    const replace = async (replacement: 'speed' | 'cancel') => {
      const { length } = node.broadcast
      const previous = lastSent()
      const command = {
        type: 'transaction.replace',
        requestId: original.requestId,
        replacement,
        idempotencyKey: crypto.randomUUID()
      }
      const replaced = tray.command(command)
      const { requestId } = await core.pending('transaction')
      expect(node.broadcast).toHaveLength(length)
      // Asking again, as a double click does, is the same request; the same key cannot be used for another.
      const repeated = tray.command(command)
      expect(
        await tray.command({ ...command, replacement: replacement === 'speed' ? 'cancel' : 'speed' })
      ).toMatchObject({ ok: false, error: 'invalid_command' })
      expect(waiting()).toHaveLength(1)
      await approve(requestId)
      expect([await replaced, await repeated]).toEqual([{ ok: true }, { ok: true }])
      expect(node.broadcast).toHaveLength(length + 1)
      const sent = lastSent()
      expect(sent.nonce).toBe(48)
      // Nodes only accept a replacement that pays at least a tenth more.
      expect(sent.maxFeePerGas! * 10n).toBeGreaterThanOrEqual(previous.maxFeePerGas! * 11n)
      expect(sent.maxPriorityFeePerGas! * 10n).toBeGreaterThanOrEqual(previous.maxPriorityFeePerGas! * 11n)
      return sent
    }

    const { to, value, data, gasLimit } = await replace('speed')
    expect({ to, value, data, gasLimit }).toEqual({
      to: first.to,
      value: first.value,
      data: first.data,
      gasLimit: first.gasLimit
    })
    const cancelled = await replace('cancel')
    expect(cancelled.to?.toLowerCase()).toBe(HOT.address)
    expect(cancelled).toMatchObject({ value: 0n, data: '0x' })
  })
})
