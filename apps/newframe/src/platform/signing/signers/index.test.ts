import { beforeAll, beforeEach, expect, it, mock } from 'bun:test'
import { EventEmitter } from 'events'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { electronMock } from '../../../../test/support/electron.mock.ts'
import createCanonicalStore from '../../../core/state/store/createCanonicalStore.ts'
import store from '../../../core/state/store/index.ts'
import type { Callback } from '../../../shared/domain/async.ts'
import type Signer from './Signer/index.ts'

class HotSignerMock extends EventEmitter {
  type = 'seed'
  name = 'Test signer'
  model = ''
  status = 'locked'
  addresses = ['0x1111111111111111111111111111111111111111']
  appVersion = { major: 0, minor: 0, patch: 0 }
  capabilities = ['Capability_PassphraseEntry']
  encryptedSeed = 'must-not-enter-state'
  transport = { secret: 'must-not-enter-state' }
  close = mock()
  delete = mock()
  unlock = mock((_key: string, cb: Callback<boolean>) => cb(null, true))

  constructor(public id = 'signer-old') {
    super()
  }

  summary() {
    const { id, name, model, type, addresses, status, appVersion, capabilities } = this
    return { id, name, model, type, addresses, status, appVersion, capabilities }
  }
}

const adapterInstances: AdapterMock[] = []

class AdapterMock extends EventEmitter {
  adapterType = 'mock'
  open = mock()
  close = mock()
  remove = mock()
  reload = mock()

  constructor() {
    super()
    adapterInstances.push(this)
  }
}

const createFromPrivateKey = mock(
  (
    _vault: { acquireKey(password?: string): string },
    _collection: { add(signer: Signer): void },
    _key: string,
    _password: string,
    _done: Callback<Signer>
  ) => {}
)

await mock.module('./hot/HotSigner/index.ts', () => ({ default: HotSignerMock }))
await mock.module('./hot/index.ts', () => ({
  default: {
    load: mock(),
    newPhrase: mock(),
    createFromPhrase: mock(),
    createFromPrivateKey,
    createFromKeystore: mock()
  },
  newPhrase: mock(),
  createFromPhrase: mock(),
  createFromPrivateKey,
  createFromKeystore: mock(),
  load: mock()
}))
await mock.module('./ledger/adapter.ts', () => ({ default: AdapterMock }))
await mock.module('./trezor/adapter.ts', () => ({ default: AdapterMock }))
await mock.module('./lattice/adapter.ts', () => ({ default: AdapterMock }))

let Signers: typeof import('./index.ts').Signers

beforeAll(async () => {
  Signers = (await import('./index.ts')).Signers
})

beforeEach(() => {
  adapterInstances.length = 0
  createFromPrivateKey.mockReset()
  store.setState((state) => {
    state.main.signers = {}
  })
})

function dependencies(canonicalStore = store) {
  return {
    biometrics: { unlock: mock(async () => '') },
    store: canonicalStore,
    vault: {
      acquireKey: mock(() => ''),
      exists: mock(() => false),
      getKey: mock(() => null),
      isUnlocked: mock(() => false),
      lock: mock(),
      summary: mock(() => ({ exists: false, unlocked: false })),
      unlock: mock(() => ''),
      unlockWithKey: mock(() => ''),
      confirm: mock(),
      confirmKey: mock(),
      exportLock: mock()
    }
  }
}

const createSigners = () => new Signers(dependencies(), [], () => mock())
const createIsolatedStore = () =>
  createCanonicalStore({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }).store

it('creates fresh default hardware adapters for every signer graph', () => {
  const first = new Signers(dependencies())
  const firstAdapters = adapterInstances.slice()
  const second = new Signers(dependencies())
  const secondAdapters = adapterInstances.slice(firstAdapters.length)
  expect([firstAdapters.length, secondAdapters.length]).toEqual([3, 3])
  expect(firstAdapters.some((adapter) => secondAdapters.includes(adapter))).toBeFalse()
  first.close()
  second.close()
})

it('isolates concrete publication, capability data, and nested summary values', () => {
  const firstStore = createIsolatedStore()
  const secondStore = createIsolatedStore()
  const first = new Signers(dependencies(firstStore), [], () => mock())
  const second = new Signers(dependencies(secondStore), [], () => mock())
  const firstSigner = new HotSignerMock('graph-a-signer')
  const secondSigner = new HotSignerMock('graph-b-signer')
  first.add(firstSigner as unknown as Signer)
  second.add(secondSigner as unknown as Signer)

  const published = firstStore.getState().main.signers[firstSigner.id]
  expect(first.get(firstSigner.id)).toBe(firstSigner as unknown as Signer)
  expect(published).not.toHaveProperty('encryptedSeed')
  expect(published).not.toHaveProperty('transport')
  expect(published.addresses).not.toBe(firstSigner.addresses)
  expect(published.appVersion).not.toBe(firstSigner.appVersion)
  expect(published.capabilities).not.toBe(firstSigner.capabilities)

  firstSigner.status = 'ok'
  firstSigner.addresses.push('0x2222222222222222222222222222222222222222')
  firstSigner.appVersion.major = 99
  firstSigner.capabilities.push('Capability_Shared')
  firstSigner.emit('update')
  expect(firstStore.getState().main.signers[firstSigner.id].status).toBe('ok')
  expect(secondStore.getState().main.signers[secondSigner.id].status).toBe('locked')
  expect(published).toMatchObject({ addresses: [expect.any(String)], appVersion: { major: 0 } })
  expect(published.capabilities).toEqual(['Capability_PassphraseEntry'])
  first.close()
  second.close()
})

it('publishes hot updates, atomically rekeys, and permanently detaches removals', () => {
  const signers = createSigners()
  const handle = new HotSignerMock()
  signers.add(handle as unknown as Signer)
  const createdAt = store.getState().main.signers[handle.id].createdAt
  const observed: Array<Record<string, unknown>> = []
  const unsubscribe = store.subscribe(
    (state) => state.main.signers,
    (summaries) => observed.push(summaries)
  )

  handle.id = 'signer-new'
  handle.addresses = ['0x2222222222222222222222222222222222222222']
  handle.emit('update')
  unsubscribe()
  expect(observed).toHaveLength(1)
  expect(observed[0]).not.toHaveProperty('signer-old')
  expect(observed[0]['signer-new']).toMatchObject({
    id: 'signer-new',
    addresses: handle.addresses,
    createdAt
  })
  expect(signers.get('signer-old')).toBeUndefined()
  expect(signers.get('signer-new')).toBe(handle as unknown as Signer)

  signers.remove(handle.id)
  handle.status = 'ok'
  handle.emit('update')
  expect(store.getState().main.signers[handle.id]).toBeUndefined()
  expect(handle.close).toHaveBeenCalledTimes(1)
  expect(handle.delete).toHaveBeenCalledTimes(1)
})

it('ignores detached adapter events and releases every lifecycle resource on close', () => {
  const adapter = new AdapterMock()
  const signers = new Signers(dependencies(), [adapter], mock())
  const removed = new HotSignerMock('removed')
  adapter.emit('add', removed)
  signers.remove(removed.id)
  adapter.emit('update', removed)
  expect(store.getState().main.signers[removed.id]).toBeUndefined()

  const active = new HotSignerMock('active')
  adapter.emit('add', active)
  signers.close()
  signers.close()
  adapter.emit('update', active)
  active.emit('update')
  expect(adapter.close).toHaveBeenCalledTimes(1)
  expect(active.close).toHaveBeenCalledTimes(1)
  expect(store.getState().main.signers[active.id]).toBeUndefined()
})

it('starts adapters and hot loading once, then closes once', () => {
  const adapter = new AdapterMock()
  const load = mock()
  const signers = new Signers(dependencies(), [adapter], load)

  expect(adapter.open.mock.calls).toHaveLength(0)
  signers.start()
  signers.start()
  expect(adapter.open.mock.calls).toHaveLength(1)
  expect(load.mock.calls).toHaveLength(1)

  signers.close()
  signers.close()
  expect(adapter.close.mock.calls).toHaveLength(1)
})

it('unlocks only the vault and publishes post-create vault state on success or failure', () => {
  const deps = dependencies()
  const signers = new Signers(deps, [], mock())
  const handle = new HotSignerMock()
  signers.add(handle as unknown as Signer)

  let unlocked: boolean | undefined
  signers.unlockApp('password', (error, value) => {
    expect(error).toBeNull()
    unlocked = value
  })
  expect(unlocked).toBeTrue()
  expect(deps.vault.unlock.mock.calls as unknown).toEqual([['password']])
  expect(handle.unlock.mock.calls).toHaveLength(0)

  deps.vault.summary.mockReturnValue({ exists: true, unlocked: true })
  createFromPrivateKey.mockImplementation((_vault, collection, _key, _password, done) => {
    collection.add(handle as unknown as Signer)
    done(null, handle as unknown as Signer)
  })
  signers.createFromPrivateKey('11'.repeat(32), 'password', () => {})
  expect(store.getState().main.appLock).toEqual({ locked: false, vaultExists: true })

  deps.vault.summary.mockReturnValue({ exists: true, unlocked: false })
  deps.vault.acquireKey.mockImplementation(() => {
    deps.vault.summary.mockReturnValue({ exists: true, unlocked: true })
    return 'vault-key'
  })
  createFromPrivateKey.mockImplementation((vault, _collection, _key, password, done) => {
    vault.acquireKey(password)
    done(new Error('Invalid private key'))
  })
  let failureMessage = ''
  signers.createFromPrivateKey('invalid', 'password', (error) => {
    failureMessage = error?.message ?? ''
  })
  expect(failureMessage).toBe('Invalid private key')
  expect(deps.vault.acquireKey.mock.calls as unknown).toEqual([['password']])
  expect(store.getState().main.appLock).toEqual({ locked: false, vaultExists: true })
  signers.close()
})

it('confirms a password or Touch ID only against the unlocked vault', async () => {
  const vaultKey = 'ab'.repeat(32)
  let unlocked = true
  const vault = {
    ...dependencies().vault,
    isUnlocked: () => unlocked,
    confirm: (password: string) => {
      if (!unlocked || password !== 'right password') {
        throw new Error('Incorrect password')
      }
    },
    confirmKey: (key: string) => {
      if (!unlocked || key !== vaultKey) {
        throw new Error('Biometric credential does not match this vault')
      }
    }
  }
  let biometricKey: Promise<string> = Promise.resolve(vaultKey)
  const unlock = mock(async (_payload: { method: string }, _reason?: string) => biometricKey)
  const signers = new Signers({ ...dependencies(), vault, biometrics: { unlock } }, [], () => mock())
  const confirm = (confirmation: Parameters<typeof signers.confirmPassword>[0]) =>
    new Promise<string>((resolve) => {
      signers.confirmPassword(confirmation, (error) => resolve(error ? 'refused' : 'accepted'))
    })

  expect(await confirm({ method: 'password', password: 'right password' })).toBe('accepted')
  expect(await confirm({ method: 'password', password: 'wrong password' })).toBe('refused')
  expect(await confirm({ method: 'native' })).toBe('accepted')
  expect(unlock.mock.calls.at(-1)).toEqual([{ method: 'native' }, 'reveal a private key'])
  biometricKey = Promise.resolve('cd'.repeat(32))
  expect(await confirm({ method: 'native' })).toBe('refused')
  biometricKey = Promise.reject(new Error('Biometric authentication failed'))
  expect(await confirm({ method: 'native' })).toBe('refused')
  biometricKey = Promise.resolve(vaultKey)
  unlocked = false
  expect(await confirm({ method: 'native' })).toBe('refused')
  expect(await confirm({ method: 'password', password: 'right password' })).toBe('refused')
  signers.close()
})

it('refuses Touch ID confirmation when biometrics are off or set up as a passkey', async () => {
  const { default: biometrics } = await import('../../secrets/biometrics.ts')
  const file = path.join(electronMock.app.getPath(), 'biometrics.json')
  const confirmKey = mock()
  const signers = new Signers(
    { ...dependencies(), vault: { ...dependencies().vault, isUnlocked: () => true, confirmKey }, biometrics },
    [],
    () => mock()
  )
  const confirm = () =>
    new Promise<string>((resolve) => {
      signers.confirmPassword({ method: 'native' }, (error) => resolve(error ? 'refused' : 'accepted'))
    })
  try {
    rmSync(file, { force: true })
    expect(await confirm()).toBe('refused')
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        method: 'webauthn',
        credential: { version: 1, credentialId: 'aa'.repeat(16), salt: 'bb'.repeat(32) },
        iv: '00'.repeat(12),
        encryptedKey: '00'.repeat(32),
        authTag: '00'.repeat(16)
      })
    )
    expect(await confirm()).toBe('refused')
    expect(confirmKey).not.toHaveBeenCalled()
  } finally {
    rmSync(file, { force: true })
    signers.close()
  }
})
