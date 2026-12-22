import { describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  createPersistenceAdapter,
  createPersistenceService,
  createProductionPersistencePorts
} from '../../src/core/state/storage/index.ts'
import createCanonicalStore from '../../src/core/state/store/createCanonicalStore.ts'

const CURRENT = 11
const first = '0x1111111111111111111111111111111111111111'
const second = '0x2222222222222222222222222222222222222222'

type Json = Record<string, unknown>
type Stored = { state: { main: Json }; version: number }

const account = (id: string, extra: Json = {}): Json => ({
  id,
  address: id,
  name: `Account ${id.slice(0, 4)}`,
  lastSignerType: 'address',
  status: 'ok',
  signer: '',
  requests: {},
  created: '100:1700000000000',
  ...extra
})
const connection = (custom: string) => ({
  primary: {
    on: true,
    current: 'custom',
    status: 'connected',
    connected: true,
    type: '',
    chain: '1',
    custom
  },
  secondary: { on: false, current: 'local', status: 'off', connected: false, type: '', chain: '', custom: '' }
})
const mainnet = {
  id: 1,
  type: 'ethereum',
  layer: 'mainnet',
  name: 'Mainnet',
  isTestnet: false,
  explorer: 'https://etherscan.io',
  gas: { price: { selected: 'standard', levels: {} } },
  connection: connection('https://my-node.example'),
  on: true
}

/** The state as the given version wrote it. Written out by hand, so it does not follow the code it checks. */
function storedBy(version: number): Stored {
  const beforeGlossary = version < 9
  const main: Json = {
    [version < 8 ? 'networks' : 'chains']: { ethereum: { 1: mainnet } },
    [version < 8 ? 'networksMeta' : 'chainsMeta']: { ethereum: {} },
    accounts: {
      [first]: account(first, beforeGlossary ? { agentEnabled: true } : { aiSessionsEnabled: true }),
      [second]: account(second)
    },
    accountOrder: [second, first],
    currentAccount: first,
    autohide: true,
    [beforeGlossary ? 'permissions' : 'accountAccessGrants']: {
      [first]: {
        grant: {
          origin: 'app.example',
          provider: true,
          [beforeGlossary ? 'handlerId' : 'requestId']: 'grant'
        }
      }
    },
    ledger: version < 11 ? { derivation: 'standard', liveAccountLimit: 20 } : { derivation: 'standard' }
  }
  if (version >= 6) {
    Object.assign(main, {
      profiles: { work: { id: 'work', name: 'Work' } },
      profileOrder: ['work'],
      currentProfile: 'work'
    })
    Object.values(main.accounts as Record<string, Json>).forEach((entry) => (entry.profileId = 'work'))
  }
  return { version, state: { main } }
}

/** A profile directory holding `stored`, read and written by the storage the desktop app uses. */
function openProfile(stored?: unknown, directory = mkdtempSync(path.join(tmpdir(), 'newframe-disk-'))) {
  const file = path.join(directory, 'config.json')
  if (stored !== undefined) {
    writeFileSync(file, JSON.stringify({ zustand: { 'canonical-wallet-state': stored } }))
  }
  const { storage, scheduler } = createProductionPersistencePorts(directory)
  const adapter = createPersistenceAdapter({ storage, clock: { now: () => 1234 } })
  const { hydrate, store } = createCanonicalStore(adapter)
  return {
    directory,
    store,
    main: () => store.getState().main,
    service: createPersistenceService({ adapter, hydrate, scheduler }),
    onDisk: () => (JSON.parse(readFileSync(file, 'utf8')) as { zustand: Record<string, Stored> }).zustand
  }
}

describe('state written by an older version', () => {
  it.each([2, 3, 4, 5, 6, 7, 8, 9, 10, CURRENT])(
    'keeps its accounts, grants and nodes from v%i',
    async (version) => {
      const profile = openProfile(storedBy(version))
      await profile.service.start()

      const main = profile.main()
      expect(Object.keys(main.accounts).sort()).toEqual([first, second])
      expect(main).toMatchObject({ currentAccount: first, accountOrder: [second, first], autohide: true })
      expect(main.accounts[first]).toMatchObject({ aiSessionsEnabled: true, profileId: main.currentProfile })
      expect(main.profiles[main.currentProfile].name).toBe(version >= 6 ? 'Work' : 'Profile 1')
      expect(main.accountAccessGrants[first].grant).toMatchObject({ provider: true, requestId: 'grant' })
      expect(main.ledger).toEqual({ derivation: 'standard' } as never)
      expect(main.addressBook).toEqual({})
      expect(main.chains.ethereum[1].connection.primary.custom).toBe('https://my-node.example')

      profile.store.getState().setAutohide(true)
      profile.service.flush()
      // Saved in the current shape, with nothing left connected.
      const saved = profile.onDisk()['canonical-wallet-state']
      expect(saved.version).toBe(CURRENT)
      expect(saved.state.main.chains).toMatchObject({
        ethereum: { 1: { connection: { primary: { connected: false, status: 'loading' } } } }
      })
      const reopened = openProfile(undefined, profile.directory)
      await reopened.service.start()
      expect(reopened.main().accounts).toEqual(main.accounts)
      reopened.service.dispose()
      profile.service.dispose()
    }
  )

  it('drops the records whose old shape cannot be read', async () => {
    const legacy = (version: number) => {
      const stored = storedBy(version)
      Object.assign(stored.state.main, {
        rates: { ETH: { usd: { price: 1 } } },
        assetRates: { ETH: { usdRate: 1, source: 'zerion', observedAt: 1 } },
        orders: { legacy: { id: 'legacy' } },
        ...(version === 2 ? { tokens: { custom: [], known: {} } } : {})
      })
      return stored
    }
    for (const version of [2, 3, 4]) {
      const profile = openProfile(legacy(version))
      await profile.service.start()
      expect(profile.main()).toMatchObject({
        assetRates: {},
        orders: {},
        tokens: { byId: {}, accountTokenIds: {} }
      })
      profile.service.dispose()
    }
  })

  it('repairs profiles that do not add up without losing an account', async () => {
    const stored = storedBy(CURRENT)
    Object.assign(stored.state.main, {
      profiles: { work: { id: 'work', name: 'Work' }, broken: { id: 'broken' } },
      profileOrder: ['gone', 'work', 'work'],
      currentProfile: 'gone',
      currentAccount: 'nobody',
      accounts: {
        [first]: account(first, { profileId: 'gone' }),
        [second]: account(second, { profileId: 'work' })
      }
    })
    const profile = openProfile({ ...stored, version: 10 })
    await profile.service.start()
    expect(profile.main()).toMatchObject({
      profiles: { work: { id: 'work', name: 'Work' } },
      profileOrder: ['work'],
      currentProfile: 'work',
      currentAccount: second,
      accounts: { [first]: { profileId: 'work' }, [second]: { profileId: 'work' } }
    })
    profile.service.dispose()
  })
})

describe('state that cannot be trusted', () => {
  const damaged = storedBy(CURRENT)
  damaged.state.main.accounts = { [first]: { address: 7 } }
  const damagedOld = storedBy(9)
  damagedOld.state.main.accounts = { [first]: { address: 7 } }

  it.each([
    ['is not an envelope', { accounts: {} }],
    ['has fields no version wrote', { ...storedBy(CURRENT), extra: true }],
    ['has a version that is not one', { ...storedBy(CURRENT), version: '11' }],
    ['does not match its version', damaged],
    ['cannot be migrated', damagedOld]
  ])('is refused and set aside when it %s', async (_why, stored) => {
    const profile = openProfile(stored)
    await expect(profile.service.start()).rejects.toMatchObject({ code: 'invalid_state' })
    expect(profile.main().accounts).toEqual({})

    // Nothing written afterwards replaces the recovery copy.
    profile.store.getState().setAutohide(true)
    profile.service.dispose()
    expect(profile.onDisk()).toEqual({ 'canonical-wallet-state-invalid-1234': stored } as never)
  })

  it.each([
    ['newer than this app', CURRENT + 1],
    ['older than any it can migrate', 1]
  ])('is refused and left alone when it is %s', async (_why, version) => {
    const stored = { ...storedBy(CURRENT), version }
    const profile = openProfile(stored)
    await expect(profile.service.start()).rejects.toMatchObject({ code: 'unsupported_version' })
    profile.store.getState().setAutohide(false)
    profile.service.dispose()
    expect(profile.onDisk()['canonical-wallet-state']).toEqual(stored)
  })
})

describe('what is written', () => {
  it('leaves out what belongs to one run of the app', async () => {
    const profile = openProfile(storedBy(CURRENT))
    await profile.service.start()
    profile.store.getState().setAppLock({ locked: true, vaultExists: true })
    profile.store.getState().newSigner({ id: 'signer', addresses: [], type: 'ring', status: 'ok' } as never)
    profile.service.dispose()

    const { main } = profile.onDisk()['canonical-wallet-state'].state
    for (const key of ['appLock', 'signers', 'operations', 'runtime', 'tor', 'frames']) {
      expect(main).not.toHaveProperty(key)
    }
  })

  it('survives a disk that refuses a write', async () => {
    const profile = openProfile(storedBy(CURRENT))
    await profile.service.start()
    profile.store.getState().setAutohide(false)
    chmodSync(profile.directory, 0o500)
    expect(() => profile.service.flush()).toThrow()
    chmodSync(profile.directory, 0o700)
    profile.service.flush()
    expect(profile.onDisk()['canonical-wallet-state'].state.main.autohide).toBe(false)
    profile.service.dispose()
  })
})
