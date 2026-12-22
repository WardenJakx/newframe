import { afterAll, beforeEach, describe, expect, it } from 'bun:test'

import { Transaction, verifyTypedData } from 'ethers'

import type { AppCommand, AppQuery } from '../../src/app/contracts/operations.ts'
import { HOT, startCore } from '../core/index.ts'

const core = await startCore()
afterAll(() => core.stop())
await core.addHotAccount()
await core.trustExtension()
const sideTray = await core.openSideTray()
beforeEach(() => core.rest())

type Operation = AppCommand | AppQuery
type OperationType = Operation['type']
type WithoutType<TOperation> = TOperation extends unknown ? Omit<TOperation, 'type'> : never
type Example<TType extends OperationType> = WithoutType<Extract<Operation, { type: TType }>>

const address = '0x1111111111111111111111111111111111111111'
const hash = `0x${'11'.repeat(32)}`
const operationId = 'never-admitted'
const uuid = '6b9d1c3e-6a9b-4d38-9a55-0d2b6bb2a111'
const requestId = 'no-such-request'
const eth = { address, chainId: 1 }
const flashAsset = {
  id: 'a',
  symbol: 'A',
  name: 'A',
  decimals: 18,
  chainId: 1,
  isNative: false,
  address
} as const
const safe = { accountId: address, chainId: 1, safeTxHash: hash }

/**
 * One well-formed input per gateway operation. The type is the operation catalog, so a new operation does not
 * compile until it is listed here, and is then covered by every test below.
 */
const examples: { [TType in OperationType]: Example<TType> } = {
  'account-access-grant.clear': { accountId: address },
  'account.ai-sessions-revoke': { accountId: address },
  'account.create': { source: 'watch', operationId, addressOrName: address },
  'account.private-key-export': { accountId: address },
  'account.refresh': { accountId: address },
  'account.remove': { address },
  'account.select': { accountId: address },
  'account.update': { accountId: address, name: 'Name' },
  'address-book.import': { entries: [{ address, name: 'Name' }] },
  'address-book.remove': { address },
  'address-book.save': { address, name: 'Name' },
  'address.chain-usage': { addresses: [address] },
  'app.quit': {},
  'app.restart': {},
  'chain.activation-set': { chainId: 1, enabled: true },
  'chain.primary-rpc-set': { chainId: 1, url: 'https://node.example' },
  'chain.remove': { chainId: 1 },
  'chain.request-resolve': { approved: true, requestId },
  'clipboard.write': { text: 'text' },
  'explorer.open': { chainId: 1 },
  'extension.access-open': { extensionId: 'id' },
  'extension.access-respond': { extensionId: 'id' },
  'extension.forget': { extensionId: 'id' },
  'extension.respond': { extensionId: 'id', approved: true },
  'external.open': { url: 'https://newframe.sh' },
  'flash.order-cancel': { operationId, orderId: 'order' },
  'flash.quote': {
    request: {
      contraAsset: flashAsset,
      targetAsset: flashAsset,
      inputAmount: '1',
      qty: '1',
      orderType: 'market',
      side: 'buy'
    }
  },
  'home.command-consume': { commandId: 1 },
  'keystore.locate': {},
  'name.resolve': { name: 'name.eth' },
  'notification.update': { notificationId: 'id', action: 'dismiss' },
  'operation.cancel': { operationId },
  'origin.remove': { originId: 'id' },
  'panel.back': { steps: 1 },
  'panel.request-open': { requestId },
  'portfolio.refresh': { operationId },
  'profile.create': { operationId, name: 'Name' },
  'profile.delete': { operationId, profileId: 'id' },
  'profile.movable-accounts': {},
  'profile.select': { operationId, profileId: 'id' },
  'profile.update': { operationId, profileId: 'id', name: 'Name' },
  'rabby.import': { operationId, data: 'data', password: 'password' },
  'rabby.preview': { data: 'data', password: 'password' },
  'request.access-resolve': { requestId, approved: true },
  'request.add-chain-review': { requestId },
  'request.add-token-review': { requestId },
  'request.ai-session-resolve': { requestId, approved: true },
  'request.approval-confirm': { requestId, approvalType: 'approveGasLimit' },
  'request.approve': { requestId },
  'request.clear-origin': { accountId: address, originId: 'id' },
  'request.create': { operationId, asset: eth, amount: '1', recipient: address },
  'request.reject': { requestId },
  'request.switch-chain-resolve': { requestId, approved: true },
  'request.token-approval-update': { requestKind: 'permit', requestId, amount: '1' },
  'request.warning-confirm': { requestId, gate: 'gas-fee' },
  'safe.confirmation-status': { ...safe, ownerId: address },
  'safe.discover': { address },
  'safe.execution-prepare': { ...safe, executorId: address },
  'safe.simulate': safe,
  'security.configure': { operationId, mode: 'disabled' },
  'security.status': {},
  'security.unlock': { operationId, method: 'password', password: 'password' },
  'seed.generate': {},
  'settings.update': { setting: 'reveal', value: true },
  'side-tray.close': {},
  'side-tray.open': { feature: 'send' },
  'signer.disconnect': { operationId, signerId: 'id' },
  'signer.import': { source: 'airgap', operationId: uuid },
  'signer.refresh': { operationId, signerId: 'id' },
  'signer.session-finish': { operationId: uuid },
  'signer.session-frames': { signerId: 'id', requestId, sessionId: uuid },
  'signer.session-input': { operationId: uuid, frame: 'frame' },
  'signer.session-start': { operationId, signerId: 'id' },
  'token.add': {
    operationId,
    token: { address, chainId: 1, decimals: 18, logoURI: '', name: 'N', symbol: 'S' }
  },
  'token.image-hydrate': { tokenId: `1:${address}` },
  'token.lookup': { address, chainId: 1 },
  'token.remove': { address, chainId: 1 },
  'trade.submit': { operationId, quoteId: 'quote' },
  'transaction.replace': { requestId, replacement: 'cancel', idempotencyKey: uuid },
  'tray.context-menu': { x: 1, y: 1 },
  'tray.mouseout': {},
  'updater.respond': { action: 'later' },
  'wallet.lock': { operationId },
  'wallet.reset': { operationId, scope: 'saved-data' },
  'warning.toggle': { warning: 'gas-fee' }
}

const queries = new Set<OperationType>([
  'account.private-key-export',
  'address.chain-usage',
  'flash.quote',
  'keystore.locate',
  'name.resolve',
  'profile.movable-accounts',
  'rabby.preview',
  'safe.confirmation-status',
  'safe.discover',
  'safe.execution-prepare',
  'safe.simulate',
  'security.status',
  'seed.generate',
  'signer.session-frames',
  'token.lookup'
])
/** The whole of what a side tray may do. Everything else belongs to the main tray. */
const sideTrayOnly: OperationType[] = [
  'flash.quote',
  'operation.cancel',
  'request.create',
  'side-tray.close',
  'trade.submit'
]
const eitherTray: OperationType[] = ['name.resolve', 'token.image-hydrate', 'tray.context-menu']

const operations = Object.keys(examples) as OperationType[]
const mainTrayOnly = operations.filter((type) => !sideTrayOnly.includes(type) && !eitherTray.includes(type))

type Tray = Pick<typeof core.tray, 'command' | 'query'>
const send = (tray: Tray, type: OperationType, extra: object = {}): Promise<unknown> => {
  const input = { type, ...examples[type], ...extra }
  return queries.has(type) ? tray.query(input as never) : tray.command(input)
}
const unauthorized = { ok: false, error: 'unauthorized' }
const invalid = (type: OperationType) => ({
  ok: false,
  error: queries.has(type) ? 'invalid_query' : 'invalid_command'
})

describe('tray operations', () => {
  it.each(mainTrayOnly)('refuses %s from a side tray', async (type) => {
    expect(await send(sideTray, type)).toEqual(unauthorized)
  })

  it.each(sideTrayOnly)('refuses %s from the main tray', async (type) => {
    expect(await send(core.tray, type)).toEqual(unauthorized)
  })

  it.each(operations)('refuses %s with a field the operation does not have', async (type) => {
    const tray = sideTrayOnly.includes(type) ? sideTray : core.tray
    expect(await send(tray, type, { injected: true })).toEqual(invalid(type))
  })

  it.each(['unknown.operation', 'constructor', '__proto__', 'x'.repeat(129), undefined, 7])(
    'refuses an operation that is not in the catalog (%p)',
    async (type) => {
      expect(await core.tray.command({ type })).toEqual({ ok: false, error: 'invalid_command' })
      expect(await core.tray.query({ type } as never)).toEqual({ ok: false, error: 'invalid_query' })
    }
  )

  it('opens only the links Newframe itself shows', async () => {
    const open = (url: string) => core.tray.command({ type: 'external.open', url })
    for (const url of ['http://opensea.io', 'file:///etc/passwd', 'javascript:alert(1)']) {
      expect(await open(url)).toEqual({ ok: false, error: 'invalid_command' })
    }
    await open('https://opensea.io.evil.example/')
    await open('https://evil.example/?https://opensea.io')
    await open('https://app.safe.global/transactions/tx?safe=eth%3A0x1')
    expect(core.desktop.opened).toEqual(['https://app.safe.global/transactions/tx?safe=eth%3A0x1'])
  })

  it('does not run a query as a command, or a command as a query', async () => {
    expect(await core.tray.command({ type: 'security.status' })).toEqual({
      ok: false,
      error: 'invalid_command'
    })
    expect(await core.tray.query({ type: 'app.quit' } as never)).toEqual({
      ok: false,
      error: 'invalid_query'
    })
  })
})

const transaction = { from: HOT.address, to: address, value: '0x1', chainId: '0x1' }
const typedData = JSON.stringify({
  domain: { chainId: 1 },
  message: { text: 'hi' },
  primaryType: 'Note',
  types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }], Note: [{ name: 'text', type: 'string' }] }
})
const chainToAdd = {
  chainId: '0x539',
  chainName: 'Local',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://node.example']
}
const token = { type: 'ERC20', options: { address, symbol: 'S', decimals: 18 } }

/** Methods that act on, or reveal, an account. */
const accountMethods: Array<[method: string, params: unknown]> = [
  ['eth_requestAccounts', []],
  ['eth_sendTransaction', [transaction]],
  ['eth_sendRawTransaction', ['0x00']],
  ['personal_sign', ['0x6869', HOT.address]],
  ['personal_ecRecover', ['0x6869', `0x${'11'.repeat(65)}`]],
  ['eth_signTypedData', [HOT.address, typedData]],
  ['eth_signTypedData_v3', [HOT.address, typedData]],
  ['eth_signTypedData_v4', [HOT.address, typedData]],
  ['wallet_addEthereumChain', [chainToAdd]],
  ['wallet_getEthereumChains', []],
  ['wallet_getAssets', []],
  ['wallet_getPermissions', []],
  ['wallet_requestPermissions', [{ eth_accounts: {} }]],
  ['wallet_watchAsset', token]
]
const reads: Array<[method: string, params: unknown]> = [
  ['eth_chainId', []],
  ['eth_blockNumber', []],
  ['eth_getBalance', [HOT.address, 'latest']],
  ['eth_call', [{ to: address }, 'latest']]
]
const unlisted = [
  'eth_signTypedData_v5',
  'personal_unlockAccount',
  'anvil_setBalance',
  'eth_simulateV1x',
  '__proto__'
]

describe('dapp requests', () => {
  it('refuses every account method the human does not grant, and only asks when the dapp acts', async () => {
    const dapp = await core.connectDapp('https://stranger.example')
    expect((await dapp.ask('eth_accounts')).result).toEqual([])
    expect(core.requests()).toEqual([])

    for (const [method, params] of accountMethods) {
      const reply = dapp.ask(method, params)
      const { requestId } = await core.pending('access')
      await core.tray.command({ type: 'request.access-resolve', requestId, approved: false })
      expect(await reply).toMatchObject({ error: { code: 4001 } })
      expect(core.requests().filter(({ status }) => !status)).toEqual([])
    }
    expect(core.nodes[1].broadcast).toEqual([])
  })

  it('refuses unlisted methods and lets no wrapper widen what the inner method may do', async () => {
    const dapp = await core.connectDapp('https://wrapper.example')
    const wrap = (method: string, params: unknown = []) => [
      dapp.ask(method, params),
      dapp.ask('wallet_request', { chainId: 'eip155:1', session: 'x', request: { method, params } }),
      dapp.ask('caip_request', { chainId: 'eip155:1', session: 'x', request: { method, params } })
    ]
    for (const reply of await Promise.all(unlisted.flatMap((method) => wrap(method)))) {
      expect(reply.error?.code).toBe(-32601)
    }
    // Newframe's own simulations use this method; a dapp may not.
    const simulate = { blockStateCalls: [] }
    for (const reply of await Promise.all(wrap('eth_simulateV1', [simulate, 'latest']))) {
      expect(reply.error?.code).toBe(4001)
    }
    for (const reply of await Promise.all(wrap('newframe_summon'))) {
      expect(reply.error).toBeDefined()
    }
    for (const reply of await Promise.all(wrap('eth_accounts'))) {
      expect(reply.result).toEqual([])
    }
    core.rest()
    for (const reply of await Promise.all(wrap('eth_getBalance', ['not an address', 'latest']))) {
      expect(reply.error?.code).toBe(-32602)
    }
  })

  it('refuses to act as an account other than the one it was given', async () => {
    const dapp = await core.connectDapp()
    await core.grantAccess(dapp)
    expect((await dapp.ask('eth_accounts')).result).toEqual([HOT.address])

    for (const [method, params] of [
      ['eth_sendTransaction', [{ ...transaction, from: address }]],
      ['personal_sign', ['0x6869', address]],
      ['eth_signTypedData_v4', [address, typedData]]
    ] as const) {
      expect((await dapp.ask(method, params)).error?.code).toBe(4001)
    }
    expect((await dapp.ask('eth_sign', [HOT.address, '0x6869'])).error).toBeDefined()
    expect(core.requests().filter((request) => !request.status)).toEqual([])

    // Taking the grant back takes effect at once, and the dapp is told.
    await dapp.ask('eth_subscribe', ['accountsChanged'])
    await core.tray.command({ type: 'account-access-grant.clear', accountId: HOT.address })
    expect((await dapp.ask('eth_accounts')).result).toEqual([])
  })
})

describe('AI session requests', () => {
  it('refuses everything but signing as its own account, and everything while another profile is active', async () => {
    await core.tray.command({ type: 'account.update', accountId: HOT.address, enabled: true })
    const issued = core
      .client()
      .aiSession.connect.mutate({ descriptor: { name: 'Agent' }, durationSeconds: 3600 })
    const { requestId } = await core.pending('aiSession')
    await core.tray.command({ type: 'request.ai-session-resolve', requestId, approved: true })
    const session = core.client(await issued)

    const allowed = [
      'eth_sendTransaction',
      'personal_sign',
      'eth_signTypedData',
      'eth_signTypedData_v3',
      'eth_signTypedData_v4',
      'wallet_getAssets'
    ]
    const outside = [...accountMethods, ...reads].filter(([method]) => !allowed.includes(method))
    for (const [method, params] of outside) {
      await expect(session.rpc.mutate({ method, params: params as never })).rejects.toThrow(
        'Permission denied'
      )
    }
    await expect(session.wallet.personalSign.mutate({ account: address, message: '0x6869' })).rejects.toThrow(
      'not authorized'
    )
    await expect(session.wallet.signTypedData.mutate({ account: address, data: typedData })).rejects.toThrow(
      'not authorized'
    )
    await expect(
      session.wallet.sendTransaction.mutate({ transaction: { ...transaction, from: address } })
    ).rejects.toThrow('not authorized')
    // Nobody is there to notice a fee, so the limit is what protects the account.
    const spend = (fees: object) =>
      session.wallet.sendTransaction.mutate({ transaction: { ...transaction, gas: '0x5208', ...fees } })
    await expect(spend({ maxFeePerGas: '0x569e8ffb8d00', maxPriorityFeePerGas: '0x1' })).rejects.toThrow(
      'over hard limit'
    )
    const { broadcast } = core.nodes[1]
    expect(broadcast).toEqual([])
    const hash = await spend({ maxFeePerGas: '0xb2d05e00', maxPriorityFeePerGas: '0x1' })
    expect(broadcast).toHaveLength(1)
    const sent = Transaction.from(broadcast[0])
    expect(sent).toMatchObject({ hash, to: address, value: 1n, chainId: 1n, maxFeePerGas: 3_000_000_000n })
    expect(sent.from?.toLowerCase()).toBe(HOT.address)
    const signature = await session.wallet.signTypedData.mutate({ account: HOT.address, data: typedData })
    const { domain, types, message } = JSON.parse(typedData) as Record<'domain' | 'types' | 'message', never>
    expect(verifyTypedData(domain, { Note: types['Note'] }, message, signature).toLowerCase()).toBe(
      HOT.address
    )
    expect(await session.wallet.personalSign.mutate({ account: HOT.address, message: '0x6869' })).toStartWith(
      '0x'
    )

    await core.tray.command({ type: 'profile.create', operationId: 'other', name: 'Other' })
    const other = await core.tray.until(({ profiles }) =>
      Object.values(profiles).find(({ name }) => name === 'Other')
    )
    await core.tray.command({ type: 'profile.select', operationId: 'switch', profileId: other.id })
    await core.tray.until((state) => state.currentProfile === other.id)
    await expect(
      session.wallet.personalSign.mutate({ account: HOT.address, message: '0x6869' })
    ).rejects.toThrow()
  })
})

// Last: nothing is admitted afterwards.
describe('while locked', () => {
  it('tells dapps nothing and reads no chain for them', async () => {
    const dapp = await core.connectDapp()
    await core.tray.command({ type: 'wallet.lock', operationId: 'lock' })
    await core.tray.until((state) => state.appLock.locked)

    expect((await dapp.ask('eth_accounts')).result).toEqual([])
    const before = core.nodes[1].requests.length
    for (const [method, params] of [...accountMethods, ...reads]) {
      core.rest()
      expect(await dapp.ask(method, params)).toMatchObject({
        error: { code: 4100, message: 'Newframe is locked' }
      })
      expect(await core.rpc(method, params)).toMatchObject({ error: { code: 4100 } })
    }
    expect(core.nodes[1].requests.length).toBe(before)
    expect(core.requests()).toEqual([])
  })
})
