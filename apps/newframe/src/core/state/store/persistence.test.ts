import { describe, expect, it } from 'bun:test'

import { Wallet } from 'ethers'

import { createTestStore } from '../../../../test/support/createTestStore.ts'
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME } from '../../../app/contracts/state/main.ts'
import { builtInChainIconUrl } from '../../../features/chains/domain/chain/index.ts'
import type { TokenImage } from '../../../features/tokens/domain/state/token.ts'
import {
  CanonicalStatePersistenceError,
  createPersistenceAdapter,
  createPersistenceService,
  type PersistenceSchedulerPort,
  type PersistenceStoragePort
} from '../storage/index.ts'
import type { CanonicalStore } from './actions.ts'
import createCanonicalStore from './createCanonicalStore.ts'
import {
  CANONICAL_STATE_STORAGE_NAME,
  PERSISTENCE_VERSION,
  PersistedCanonicalStateSchema,
  type PersistedCanonicalState
} from './persist/schema.ts'
import { mergePersistedState, migratePersistedState, selectPersistedState } from './persistence.ts'
import createInitialState from './state/index.ts'

class MemoryPersistence implements PersistenceStoragePort {
  readonly values: Map<string, unknown>
  failWrites = 0

  constructor(entries: Iterable<readonly [string, unknown]> = []) {
    this.values = new Map(entries)
  }

  clear() {
    this.values.clear()
  }

  delete(key: string) {
    return this.values.delete(key)
  }

  get(key: string) {
    return this.values.get(key)
  }

  set(key: string, value: unknown) {
    if (this.failWrites > 0) {
      this.failWrites -= 1
      throw new Error('storage unavailable')
    }
    this.values.set(key, structuredClone(value))
  }
}

class ManualScheduler implements PersistenceSchedulerPort {
  readonly intervals: number[] = []
  private readonly tasks = new Set<() => void>()

  scheduleEvery(intervalMs: number, task: () => void) {
    this.intervals.push(intervalMs)
    this.tasks.add(task)
    return () => this.tasks.delete(task)
  }

  run() {
    for (const task of this.tasks) {
      task()
    }
  }

  get activeTasks() {
    return this.tasks.size
  }
}

const storageKey = `zustand.${CANONICAL_STATE_STORAGE_NAME}`
const canonicalState = () => createInitialState() as unknown as CanonicalStore
type TestChainMetadata = Record<string, unknown> & {
  blockHeight?: number
  gas: { price: { levels: { custom: string } } }
  icon?: string
  image?: TokenImage
  nativeCurrency: Record<string, unknown>
}
type TestPersistedMain = Record<string, unknown> & {
  accounts: Record<string, Record<string, unknown>>
  assetRates?: Record<string, unknown>
  autohide: boolean
  chains: { ethereum: Record<number, { connection: { primary: { connected: boolean } } }> }
  chainsMeta: { ethereum: Record<number, TestChainMetadata> }
  orders: Record<string, unknown>
}
type TestPersistedState = Omit<PersistedCanonicalState, 'main'> & { main: TestPersistedMain }
const mutablePersisted = (state: PersistedCanonicalState) => state as unknown as TestPersistedState
const account = (id: string, active?: boolean) => ({
  id,
  profileId: DEFAULT_PROFILE_ID,
  address: id,
  name: 'Test Account',
  lastSignerType: 'address',
  status: 'ok',
  signer: '',
  requests: { pending: { id: 'pending' } },
  created: 'test:1',
  active,
  balances: { lastUpdated: 123 }
})

function createTestRuntime(entries: Iterable<readonly [string, unknown]> = []) {
  const storage = new MemoryPersistence(entries)
  const scheduler = new ManualScheduler()
  const adapter = createPersistenceAdapter({
    storage,
    clock: { now: () => 1_234 }
  })
  const canonical = createCanonicalStore(adapter)
  const service = createPersistenceService({
    adapter,
    hydrate: canonical.hydrate,
    scheduler
  })

  return { adapter, scheduler, service, storage, store: canonical.store }
}

// Before v8, chains were stored under `networks` and `networksMeta`.
function asPreV8(persisted: unknown) {
  const { chains, chainsMeta, ...main } = (persisted as { main: Record<string, unknown> }).main
  return { ...(persisted as object), main: { ...main, networks: chains, networksMeta: chainsMeta } }
}

function envelope(state: unknown, version = PERSISTENCE_VERSION) {
  return { state, version }
}

describe('canonical persistence lifecycle', () => {
  it('hydrates a fresh store, coalesces queued writes, flushes on schedule, and disposes cleanly', async () => {
    const { scheduler, service, storage, store } = createTestRuntime()

    expect(scheduler.activeTasks).toBe(0)
    await expect(service.start()).resolves.toBeUndefined()
    expect({
      started: service.started,
      intervals: scheduler.intervals,
      tokens: store.getState().main.tokens
    }).toEqual({
      started: true,
      intervals: [30_000],
      tokens: { accountTokenIds: {}, byId: {} }
    })

    store.getState().setAutohide(true)
    store.getState().setAutohide(false)
    expect(storage.values.has(storageKey)).toBe(false)

    scheduler.run()
    expect(storage.values.get(storageKey)).toMatchObject({
      state: { main: { autohide: false } },
      version: PERSISTENCE_VERSION
    })

    store.getState().setAutohide(true)
    service.dispose()
    service.dispose()

    expect({
      activeTasks: scheduler.activeTasks,
      persisted: storage.values.get(storageKey),
      started: service.started
    }).toMatchObject({
      activeTasks: 0,
      persisted: {
        state: { main: { autohide: true } },
        version: PERSISTENCE_VERSION
      },
      started: false
    })
  })

  it('migrates v2 state into a real fresh store and persists the current validated envelope', async () => {
    const id = '0x2222222222222222222222222222222222222222'
    const durable = canonicalState()
    durable.main.accounts[id] = account(id)
    durable.main.accountOrder = [id]
    durable.main.currentAccount = id
    durable.main.autohide = false
    const v2 = mutablePersisted(selectPersistedState(durable))
    v2.main.tokens = {
      custom: [
        {
          address: '0x1111111111111111111111111111111111111111',
          chainId: 1,
          decimals: 6,
          name: 'Legacy Token',
          symbol: 'OLD'
        }
      ],
      known: { [id]: [] }
    }
    const runtime = createTestRuntime([[storageKey, envelope(v2, 2)]])

    await runtime.service.start()

    expect({
      account: runtime.store.getState().main.accounts[id],
      autohide: runtime.store.getState().main.autohide,
      currentAccount: runtime.store.getState().main.currentAccount,
      persisted: runtime.storage.values.get(storageKey),
      tokens: runtime.store.getState().main.tokens
    }).toMatchObject({
      account: { id },
      autohide: false,
      currentAccount: id,
      persisted: {
        state: {
          main: {
            currentAccount: id,
            tokens: { accountTokenIds: {}, byId: {} }
          }
        },
        version: PERSISTENCE_VERSION
      },
      tokens: { accountTokenIds: {}, byId: {} }
    })
  })
})

describe('canonical persisted state contract', () => {
  it('round-trips finalized transaction accounts, gas, and balance changes', () => {
    const durable = canonicalState()
    const hash = `0x${'1'.repeat(64)}`
    durable.main.activity[hash] = {
      id: hash,
      hash,
      account: '0x1111111111111111111111111111111111111111',
      accounts: ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'],
      chainId: 1,
      status: 'succeeded',
      confirmations: 3,
      gasSpent: '0x1319718a5000',
      balanceChanges: [
        {
          id: 'usdc-out',
          kind: 'erc20',
          direction: 'out',
          label: 'Asset out',
          amount: '0xf3e58',
          decimals: 6,
          symbol: 'USDC',
          assetAddress: '0x0000000000000000000000000000000000000001'
        }
      ]
    }

    const persisted = selectPersistedState(durable)
    const merged = mergePersistedState(persisted, canonicalState())

    expect(merged.main.activity[hash]).toEqual(durable.main.activity[hash])
  })

  it('never persists runtime operations and discards legacy rate caches', () => {
    const state = canonicalState()
    state.operations.secret = {
      owner: { clientType: 'main-tray', windowInstanceId: 'wallet-window' },
      operation: {
        id: 'secret',
        type: 'vault.unlock',
        status: 'pending',
        startedAt: 1,
        updatedAt: 1
      }
    }

    const persisted = selectPersistedState(state)
    expect(persisted).not.toHaveProperty('operations')
    expect(mergePersistedState(persisted, canonicalState()).operations).toEqual({})

    for (const version of [2, 3, 4]) {
      const legacy = mutablePersisted(selectPersistedState(canonicalState()))
      legacy.main.rates = { legacy: { usd: { price: 2, change24hr: 0 } } }
      legacy.main.assetRates = {
        stale: { usdRate: 3, source: 'zerion', observedAt: 1 }
      }
      legacy.main.chainsMeta.ethereum[1].nativeCurrency.usd = {
        price: 0,
        change24hr: 0
      }

      const migrated = mutablePersisted(migratePersistedState(asPreV8(legacy), version))
      expect(migrated.main.assetRates).toEqual({})
      expect(migrated.main).not.toHaveProperty('rates')
      expect(migrated.main.chainsMeta.ethereum[1].nativeCurrency).not.toHaveProperty('usd')
    }
  })

  it('persists variable snapshots, excludes fixed keys, and clears rates with saved data', () => {
    const durable = canonicalState()
    durable.main.assetRates['1:0x0000000000000000000000000000000000000001'] = {
      usdRate: 2,
      source: 'zerion',
      observedAt: 10
    }
    durable.main.assetRates.USDC = {
      usdRate: 0.9,
      source: 'zerion',
      observedAt: 10
    }

    const persisted = selectPersistedState(durable)
    expect(persisted.main.assetRates).toEqual({
      '1:0x0000000000000000000000000000000000000001': {
        usdRate: 2,
        source: 'zerion',
        observedAt: 10
      }
    })
    expect(mergePersistedState(persisted, canonicalState()).main.assetRates).toEqual(
      persisted.main.assetRates!
    )

    const store = createTestStore({
      main: { assetRates: structuredClone(durable.main.assetRates) }
    })
    store.getState().resetSavedData()
    expect(store.getState().main.assetRates).toEqual({})
  })

  it('projects durable state and merges it while keeping runtime-owned fields fresh', () => {
    const durable = canonicalState()
    const id = '0x1111111111111111111111111111111111111111'
    durable.main.accounts[id] = account(id, true)
    durable.main.appLock = { locked: false, vaultExists: false }
    durable.main.currentAccount = id
    durable.main.balances[id] = [
      {
        address: '0x0000000000000000000000000000000000000000',
        balance: '0x2a',
        chainId: 1,
        displayBalance: '42'
      }
    ]
    durable.main.assetRates[`1:${id}`] = {
      usdRate: 123,
      change24hr: 4,
      source: 'zerion',
      observedAt: 1
    }
    durable.main.signers.runtime = { id: 'runtime' } as never
    durable.main.chains.ethereum[1].connection.primary.connected = true
    ;(
      durable.main.chainsMeta.ethereum[1] as (typeof durable.main.chainsMeta.ethereum)[1] & {
        blockHeight?: number
      }
    ).blockHeight = 123

    const persisted = selectPersistedState(durable)
    const projected = mutablePersisted(persisted).main
    const fresh = canonicalState()
    fresh.main.appLock = { locked: true, vaultExists: true }
    const merged = mergePersistedState(persisted, fresh)

    expect({
      projected: {
        account: projected.accounts[id],
        appLock: projected.appLock,
        balances: projected.balances,
        connected: projected.chains.ethereum[1].connection.primary.connected,
        chainBlockHeight: projected.chainsMeta.ethereum[1].blockHeight,
        assetRates: projected.assetRates,
        runtime: projected.runtime,
        signers: projected.signers
      },
      merged: {
        account: merged.main.accounts[id],
        appLock: merged.main.appLock,
        balances: merged.main.balances,
        currentAccount: merged.main.currentAccount,
        assetRates: merged.main.assetRates,
        runtime: merged.main.runtime
      }
    }).toEqual({
      projected: {
        account: {
          id,
          profileId: DEFAULT_PROFILE_ID,
          address: id,
          name: 'Test Account',
          lastSignerType: 'address',
          status: 'ok',
          signer: '',
          signerStatus: '',
          requests: {},
          created: 'test:1'
        },
        appLock: undefined,
        balances: durable.main.balances,
        connected: false,
        chainBlockHeight: undefined,
        assetRates: durable.main.assetRates,
        runtime: undefined,
        signers: undefined
      },
      merged: {
        account: {
          id,
          profileId: DEFAULT_PROFILE_ID,
          address: id,
          name: 'Test Account',
          lastSignerType: 'address',
          status: 'ok',
          signer: '',
          signerStatus: '',
          requests: {},
          created: 'test:1'
        },
        appLock: fresh.main.appLock,
        balances: durable.main.balances,
        currentAccount: id,
        assetRates: durable.main.assetRates,
        runtime: fresh.main.runtime
      }
    })
  })

  it('owns supported migration equivalence classes and rejects invalid inputs', () => {
    const v3 = mutablePersisted(selectPersistedState(canonicalState()))
    delete v3.main.balances
    delete v3.main.assetRates

    expect(migratePersistedState(asPreV8(v3), 3)).toEqual({
      ...v3,
      main: { ...v3.main, assetRates: {} }
    } as unknown as PersistedCanonicalState)
    expect(() => migratePersistedState(selectPersistedState(canonicalState()), 1)).toThrow(
      'uses an unsupported persistence version'
    )
    expect(() => migratePersistedState({ main: { lattice: 'not-an-object' } })).toThrow(
      CanonicalStatePersistenceError
    )
  })

  it('clears legacy scalar orders from every supported pre-v7 state', () => {
    for (const version of [2, 3, 4, 5, 6]) {
      const legacy = mutablePersisted(selectPersistedState(canonicalState()))
      legacy.main.autohide = true
      legacy.main.orders = {
        [`legacy-${version}`]: {
          orderId: `legacy-${version}`,
          accountAddress: '0x1111111111111111111111111111111111111111',
          chainId: 1,
          provider: 'flash',
          status: 'accepted',
          orderType: 'limit',
          side: 'sell',
          targetAsset: 'ETH',
          contraAsset: 'USDC',
          qty: '1',
          spentAsset: 'ETH',
          receiveAsset: 'USDC',
          spentAmount: '1',
          outputAmount: '2',
          estimatedOutputAmount: '2',
          createdAt: 1,
          updatedAt: 2
        }
      }

      const migrated = migratePersistedState(asPreV8(legacy), version)
      expect({ orders: migrated.main.orders, autohide: migrated.main.autohide }).toEqual({
        orders: {},
        autohide: true
      })
    }
  })

  it('preserves canonical asset-chain orders in v7 and migrates them idempotently', () => {
    const current = mutablePersisted(selectPersistedState(canonicalState()))
    const order = {
      orderId: 'canonical-order',
      accountAddress: '0x1111111111111111111111111111111111111111',
      provider: 'flash',
      source: 'flash',
      environment: 'production',
      profile: null,
      status: 'accepted',
      rawStatus: 'ORDER_STATUS_ACCEPTED',
      orderType: 'limit',
      side: 'sell',
      targetAsset: { chainId: 1, symbol: 'TARGET' },
      contraAsset: { chainId: 10, symbol: 'CONTRA' },
      qty: '1',
      spentAsset: { chainId: 42161, symbol: 'SPENT' },
      receiveAsset: { chainId: 8453, symbol: 'RECEIVE' },
      spentAmount: '1',
      outputAmount: '2',
      estimatedOutputAmount: '2',
      createdAt: 1,
      updatedAt: 2
    }
    current.main.autohide = true
    current.main.orders = { [order.orderId]: order }

    const migrated = migratePersistedState(asPreV8(current), 7)
    expect(migrated.main.orders).toEqual({ [order.orderId]: order })
    expect(migrated.main.autohide).toBeTrue()
    expect(migratePersistedState(migrated)).toEqual(migrated)
  })

  it('moves pre-v8 network records to chains', () => {
    const current = selectPersistedState(canonicalState())
    expect(migratePersistedState(asPreV8(current), 7)).toEqual(current)
  })

  it.each([7, 8])('gives the stored keys of v%i their glossary names and keeps their data', (version) => {
    const id = '0x1111111111111111111111111111111111111111'
    const current = mutablePersisted(selectPersistedState(canonicalState()))
    const { chains, chainsMeta, accountAccessGrants: _grants, ...main } = current.main
    const stored = {
      main: {
        ...main,
        ...(version === 7 ? { networks: chains, networksMeta: chainsMeta } : { chains, chainsMeta }),
        permissions: {
          [id]: { 'origin-1': { origin: 'app.example', provider: true, handlerId: 'origin-1' } }
        },
        accounts: { [id]: { ...account(id), agentEnabled: true } },
        activity: { 'tx:1': { id: 'tx:1', status: 'submitted', handlerId: 'request-1' } }
      }
    }

    const migrated = migratePersistedState(stored, version)

    expect(PERSISTENCE_VERSION).toBe(11)
    expect(Object.keys(migrated.main)).not.toContainAnyValues(['networks', 'networksMeta', 'permissions'])
    expect<unknown>(migrated.main.chains).toEqual(chains)
    expect<unknown>(migrated.main.chainsMeta).toEqual(chainsMeta)
    expect(migrated.main.accountAccessGrants).toEqual({
      [id]: { 'origin-1': { origin: 'app.example', provider: true, requestId: 'origin-1' } }
    })
    expect(migrated.main.accounts?.[id]).toMatchObject({ id, aiSessionsEnabled: true })
    expect(migrated.main.accounts?.[id]).not.toHaveProperty('agentEnabled')
    expect(migrated.main.activity?.['tx:1']).toEqual({
      id: 'tx:1',
      status: 'submitted',
      requestId: 'request-1'
    })
    expect(migratePersistedState(migrated)).toEqual(migrated)
  })

  it('drops the v10 Ledger Live account limit', () => {
    const v10 = mutablePersisted(selectPersistedState(canonicalState()))
    v10.main.ledger = { derivation: 'standard', liveAccountLimit: 20 }

    expect(migratePersistedState(v10, 10).main.ledger).toEqual({ derivation: 'standard' })
  })

  it('gives v9 state an empty address book and keeps a saved one through hydration', () => {
    const alice = `0x${'a'.repeat(40)}`
    const v9 = mutablePersisted(selectPersistedState(canonicalState()))
    delete v9.main.addressBook
    const durable = canonicalState()
    durable.main.addressBook = { [DEFAULT_PROFILE_ID]: { [alice]: 'Alice' } }

    expect(migratePersistedState(v9, 9).main.addressBook).toEqual({})
    expect(mergePersistedState(selectPersistedState(durable), canonicalState()).main.addressBook).toEqual({
      [DEFAULT_PROFILE_ID]: { [alice]: 'Alice' }
    })
  })

  it('migrates every supported profile-less state into the stable default profile', () => {
    const id = '0x1111111111111111111111111111111111111111'

    for (const version of [2, 3, 4, 5, 6]) {
      const legacy = mutablePersisted(selectPersistedState(canonicalState()))
      legacy.main.accounts[id] = account(id)
      delete legacy.main.accounts[id].profileId
      delete legacy.main.profiles
      delete legacy.main.profileOrder
      delete legacy.main.currentProfile
      legacy.main.accountOrder = [id]
      legacy.main.currentAccount = id

      const migrated = migratePersistedState(asPreV8(legacy), version)
      expect({
        profiles: migrated.main.profiles,
        profileOrder: migrated.main.profileOrder,
        currentProfile: migrated.main.currentProfile,
        currentAccount: migrated.main.currentAccount,
        account: migrated.main.accounts?.[id]
      }).toMatchObject({
        profiles: {
          [DEFAULT_PROFILE_ID]: { id: DEFAULT_PROFILE_ID, name: DEFAULT_PROFILE_NAME }
        },
        profileOrder: [DEFAULT_PROFILE_ID],
        currentProfile: DEFAULT_PROFILE_ID,
        currentAccount: id,
        account: { id, profileId: DEFAULT_PROFILE_ID }
      })
    }

    const empty = migratePersistedState({ main: {} }, 5)
    expect(empty.main).toMatchObject({
      accounts: {},
      profiles: {
        [DEFAULT_PROFILE_ID]: { id: DEFAULT_PROFILE_ID, name: DEFAULT_PROFILE_NAME }
      },
      profileOrder: [DEFAULT_PROFILE_ID],
      currentProfile: DEFAULT_PROFILE_ID,
      currentAccount: ''
    })
  })

  it('normalizes malformed v6 profile state without losing accounts and hydrates idempotently', () => {
    const malformed = {
      main: {
        accounts: {
          first: account('first'),
          second: { ...account('second'), profileId: 'missing' },
          third: { ...account('third'), profileId: 'alpha' }
        },
        accountOrder: ['missing', 'third', 'third'],
        profiles: {
          alpha: { id: 'alpha', name: 'Alpha' },
          beta: { id: 'beta', name: 'Beta' }
        },
        profileOrder: ['missing', 'alpha', 'alpha'],
        currentProfile: 'missing',
        currentAccount: 'first'
      }
    }
    malformed.main.accounts.first.profileId = 'beta'

    const migrated = migratePersistedState(malformed, 6)
    expect(migrated.main).toMatchObject({
      accountOrder: ['third', 'first', 'second'],
      profileOrder: ['alpha', 'beta'],
      currentProfile: 'beta',
      currentAccount: 'first',
      accounts: {
        first: { id: 'first', profileId: 'beta' },
        second: { id: 'second', profileId: 'beta' },
        third: { id: 'third', profileId: 'alpha' }
      }
    })
    expect(Object.keys(migrated.main.accounts ?? {}).sort()).toEqual(['first', 'second', 'third'])
    expect(migratePersistedState(migrated)).toEqual(migrated)
  })

  it('preserves a valid current Account when its profile conflicts with currentProfile', () => {
    const conflicting = {
      main: {
        accounts: {
          alphaAccount: { ...account('alphaAccount'), profileId: 'alpha' },
          betaAccount: { ...account('betaAccount'), profileId: 'beta' }
        },
        accountOrder: ['betaAccount', 'alphaAccount'],
        profiles: {
          alpha: { id: 'alpha', name: 'Alpha' },
          beta: { id: 'beta', name: 'Beta' }
        },
        profileOrder: ['alpha', 'beta'],
        currentProfile: 'beta',
        currentAccount: 'alphaAccount'
      }
    }

    const migrated = migratePersistedState(conflicting, 6)
    expect(migrated.main).toMatchObject({
      currentProfile: 'alpha',
      currentAccount: 'alphaAccount',
      accounts: {
        alphaAccount: { profileId: 'alpha' },
        betaAccount: { profileId: 'beta' }
      }
    })
  })

  it('deep-merges sparse chain preferences while repairing retired image sources', () => {
    const current = canonicalState()
    const persisted = selectPersistedState(current)
    const metadata = mutablePersisted(persisted).main.chainsMeta.ethereum
    current.main.chainsMeta.ethereum[1].icon = {
      toString: () => builtInChainIconUrl(1)
    } as unknown as string
    metadata[1].gas.price.levels.custom = '0x2a'
    metadata[1].icon = 'frame-cache:icon:legacy'
    metadata[10].icon = 'data:image/png;base64,aWNvbg=='
    metadata[10].image = {
      base64: 'aWNvbg==',
      contentHash: 'hash',
      mimeType: 'image/png',
      sourceUrl: builtInChainIconUrl(10)
    }

    const merged = mergePersistedState(persisted, current)

    expect({
      mainnet: {
        icon: merged.main.chainsMeta.ethereum[1].icon,
        levels: merged.main.chainsMeta.ethereum[1].gas.price.levels
      },
      optimism: {
        icon: merged.main.chainsMeta.ethereum[10].icon,
        image: merged.main.chainsMeta.ethereum[10].image
      }
    }).toEqual({
      mainnet: {
        icon: '',
        levels: {
          slow: '',
          standard: '',
          fast: '',
          asap: '',
          custom: '0x2a'
        }
      },
      optimism: {
        icon: builtInChainIconUrl(10),
        image: metadata[10].image
      }
    })
  })
})

it('restores an added chain with its embedded Chainlist icon', () => {
  const store = createTestStore()
  const icon = 'data:image/png;base64,aWNvbg=='
  const image = { base64: 'aWNvbg==', contentHash: 'hash', mimeType: 'image/png', sourceUrl: icon }
  store.getState().addChain({
    id: 46630,
    type: 'ethereum',
    name: 'Robinhood Chain',
    explorer: '',
    symbol: 'ETH',
    primaryRpc: 'https://rpc.example',
    icon
  })
  store.getState().setChainImage('ethereum', 46630, icon, image)
  const saved: unknown = JSON.parse(JSON.stringify(selectPersistedState(store.getState())))

  const restored = mergePersistedState(saved, createTestStore().getState())

  expect(restored.main.chainsMeta.ethereum[46630]).toMatchObject({ icon, image })
})

it('never restores an unfinished summon shortcut edit', () => {
  const store = createTestStore()
  store.getState().setShortcut('summon', { shortcutKey: 'KeyK', configuring: true })
  const saved: unknown = JSON.parse(JSON.stringify(selectPersistedState(store.getState())))

  const restored = mergePersistedState(saved, createTestStore().getState())

  expect(restored.main.shortcuts.summon).toMatchObject({ shortcutKey: 'KeyK', configuring: false })
})

describe('canonical persistence failure boundaries', () => {
  it('quarantines corrupt state at a clock-owned key and fails real-store hydration closed', async () => {
    const corrupt = envelope({ main: { lattice: 'not-an-object' } })
    const runtime = createTestRuntime([[storageKey, corrupt]])

    await expect(runtime.service.start()).rejects.toBeInstanceOf(CanonicalStatePersistenceError)

    expect([...runtime.storage.values.entries()]).toEqual([[`${storageKey}.invalid.1234`, corrupt]])
    runtime.adapter.setItem(CANONICAL_STATE_STORAGE_NAME, {
      state: { main: { currentAccount: 'must-not-write' } },
      version: PERSISTENCE_VERSION
    })
    runtime.adapter.flush()
    expect(runtime.storage.values.has(storageKey)).toBe(false)
  })

  it('quarantines older-version state that cannot be migrated', async () => {
    const corrupt = envelope({ main: { lattice: 'not-an-object' } }, PERSISTENCE_VERSION - 1)
    const runtime = createTestRuntime([[storageKey, corrupt]])

    await expect(runtime.service.start()).rejects.toThrow('could not be migrated')

    expect([...runtime.storage.values.entries()]).toEqual([[`${storageKey}.invalid.1234`, corrupt]])
  })

  it('preserves newer-version state and blocks downgrade writes', async () => {
    const future = envelope({ main: {} }, PERSISTENCE_VERSION + 1)
    const runtime = createTestRuntime([[storageKey, future]])

    await expect(runtime.service.start()).rejects.toThrow('created by a newer Newframe version')
    runtime.adapter.setItem(CANONICAL_STATE_STORAGE_NAME, {
      state: { main: { currentAccount: 'downgrade' } },
      version: PERSISTENCE_VERSION
    })
    runtime.adapter.flush()

    expect(runtime.storage.values.get(storageKey)).toEqual(future)
  })

  it('retains a queued snapshot when a durable write fails so a later flush can recover', async () => {
    const runtime = createTestRuntime()
    await runtime.service.start()
    runtime.store.getState().setAutohide(false)
    runtime.storage.failWrites = 1

    expect(() => runtime.scheduler.run()).toThrow('storage unavailable')
    expect(runtime.storage.values.has(storageKey)).toBe(false)

    runtime.service.flush()
    expect(runtime.storage.values.get(storageKey)).toMatchObject({
      state: { main: { autohide: false } },
      version: PERSISTENCE_VERSION
    })
  })

  it('keeps the original corrupt value when writing its quarantine copy fails', () => {
    const corrupt = { version: 'invalid' }
    const storage = new MemoryPersistence([['zustand.state', corrupt]])
    storage.failWrites = 1
    const adapter = createPersistenceAdapter({
      storage,
      clock: { now: () => 1_234 }
    })

    expect(() => adapter.getItem('state')).toThrow('storage unavailable')
    expect([...storage.values.entries()]).toEqual([['zustand.state', corrupt]])
  })
})

it('retains Safe metadata through persistence and projects only the current profile', async () => {
  const { projectTrayState } = await import('../projections/projections.ts')
  const { projectionStateSchemas } = await import('../../../platform/state-sync/contract/projections.ts')
  const store = createTestStore()
  const owner = new Wallet(`0x${'11'.repeat(32)}`)
  const address = owner.address
  const safeTxHash = `0x${'00'.repeat(32)}`
  const signature = owner.signingKey.sign(safeTxHash).serialized
  const transactionHash = `0x${'22'.repeat(32)}`
  const safe = {
    '1': {
      chainId: 1,
      address,
      configuration: { owners: [address], threshold: 1, nonce: '9007199254740993' },
      configurationBlockNumber: '12345678',
      pending: [
        {
          safeTxHash,
          safe: address,
          nonce: '9007199254740993',
          to: address,
          value: '0',
          operation: 0 as const,
          data: '0x',
          confirmations: [address],
          local: {
            createdAt: 42,
            origin: 'NewFrame',
            confirmations: [{ owner: address, signature }],
            publication: { status: 'published' as const },
            execution: {
              status: 'submitted' as const,
              executorId: address,
              transaction: {
                chainId: '0x1',
                type: '0x2',
                gasFeesSource: 'Frame' as const,
                from: address,
                to: address,
                value: '0x0',
                data: '0x12',
                nonce: '0x1',
                gasLimit: '0x5208',
                maxFeePerGas: '0x2',
                maxPriorityFeePerGas: '0x1'
              },
              transactionHash
            }
          }
        }
      ],
      refreshedAt: 42
    }
  }
  store.getState().upsertAccount({
    id: address,
    address,
    name: 'Treasury',
    signer: '',
    lastSignerType: 'Address',
    status: 'ok',
    requests: {},
    created: 'new:1',
    safe
  })
  store.getState().createProfile('other', 'Other')
  const persisted = PersistedCanonicalStateSchema.parse(
    JSON.parse(JSON.stringify(selectPersistedState(store.getState()))),
    { reportInput: true }
  )
  const mismatched = structuredClone(persisted)
  const mismatchedConfirmation =
    mismatched.main.accounts?.[address]?.safe?.['1']?.pending?.[0]?.local?.confirmations[0]
  if (!mismatchedConfirmation) {
    throw new Error('Persisted Safe confirmation missing')
  }
  mismatchedConfirmation.signature = new Wallet(`0x${'33'.repeat(32)}`).signingKey.sign(safeTxHash).serialized
  expect(() => PersistedCanonicalStateSchema.parse(mismatched)).toThrow(
    'Local Safe confirmation does not match its owner'
  )
  const merged = mergePersistedState(persisted, canonicalState())
  expect(merged.main.accounts[address].safe).toEqual(safe)
  const audience = { clientType: 'main-tray' as const, windowInstanceId: 'test' }
  const projected = projectionStateSchemas['main-tray'].parse(projectTrayState(merged, audience))
  expect(projected.accounts[address].safe).toEqual(safe)
  merged.main.currentProfile = 'other'
  expect(projectTrayState(merged, audience)).toMatchObject({ accounts: {} })
})

it('persists AirGap public records, projects progress, and never restores an exchange', async () => {
  const { projectWalletState } = await import('../projections/projections.ts')
  const { signerFixture, transaction } = await import('../../../../test/integration/fixtures/airgap.ts')
  const f = signerFixture()
  try {
    f.store.getState().addAirGap(f.signer.id, f.signer.record)
    const data = transaction()
    f.request('transaction', data)
    f.signer.signTransaction(0, data, () => {}, f.owner.context)
    const projection = projectWalletState(f.store.getState())
    expect(projection.signers[f.signer.id].airgapRequest).toEqual(f.signer.summary().airgapRequest)
    expect(projection).not.toHaveProperty('airgap')
    expect(JSON.stringify(projection)).not.toContain('ur:eth-sign-request')
    const saved = selectPersistedState(f.store.getState())
    expect(saved.main.airgap).toEqual({ [f.signer.id]: f.signer.record })
    expect(JSON.stringify(saved)).not.toContain(f.reference().sessionId)
    expect(saved.main).not.toHaveProperty('signers')
    const restored = mergePersistedState(saved, createTestStore().getState())
    expect(restored.main.airgap).toEqual(saved.main.airgap!)
    expect(restored.main.accounts[f.address].requests).toEqual({})
    expect(() =>
      migratePersistedState({
        main: { airgap: { [f.signer.id]: { ...f.signer.record, privateKey: 'secret' } } }
      })
    ).toThrow()
    expect(() =>
      migratePersistedState({
        main: { airgap: { [f.signer.id]: { ...f.signer.record, originPath: "m/44'/60'/2147483648'" } } }
      })
    ).toThrow()
  } finally {
    f.dispose()
  }
})
