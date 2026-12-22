import { describe, expect, it } from 'bun:test'

import { v5 as uuidv5 } from 'uuid'

import { createLocalApiSource } from '../../../app/main/gateway/requestSource.ts'
import type { AccountAccessGrant } from '../../../core/state/store/state/index.ts'
import type { Address } from '../../../shared/domain/address.ts'
import type { RPCRequestCallback, RPCRequestPayload, RPCResponsePayload } from '../../../shared/domain/rpc.ts'
import type { AccessRequest } from '../../requests/contract/requests.ts'
import { createOriginsService, type FrameExtension, type OriginsServiceDependencies } from './origins.ts'

const address = '0xDAFEA492D9c6733ae3d56b7Ed1ADB60692c98Bc5'
const requestSource = createLocalApiSource({
  transport: 'http',
  connectionId: 'origin-test',
  origin: 'test.frame.eth'
})
const internalRequestSource = createLocalApiSource({
  transport: 'websocket',
  connectionId: 'extension-test',
  origin: 'newframe-extension',
  capabilities: ['wallet:internal-state']
})

function requestPayload(overrides: Partial<RPCRequestPayload> = {}): RPCRequestPayload {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_accounts',
    params: [],
    _origin: '',
    ...overrides
  }
}

type StoredOrigin = {
  name: string
  chain?: { id: number; type?: string }
  touches?: number
  faviconSource?: string
}

function createOriginHarness() {
  const origins: Record<string, StoredOrigin> = {}
  const grants: Record<string, AccountAccessGrant[]> = {}
  const knownExtensions: Record<string, boolean> = {}
  const extensionListeners = new Map<string, Set<(allowed: boolean) => void>>()
  const notifications: FrameExtension[] = []
  let notificationShown = false
  const routedRequests: Array<{
    requestSource: typeof requestSource
    request: AccessRequest
  }> = []
  const continuations = new Map<string, RPCRequestCallback>()
  const switchedOriginChains: Array<{ id: string; chainId: number }> = []
  let currentAccount: { address: Address } | undefined = { address }
  let extensionAccount: { address: Address } | undefined
  const selections: Address[] = []
  const extensionAccessRequests: string[] = []
  let onExtensionAccessRequest = () => {}
  let development = false
  let routeHandler:
    | ((request: AccessRequest, complete: (grantedAddress?: Address) => void) => void)
    | undefined

  const dependencies: OriginsServiceDependencies = {
    store: {
      getOrigin: (id) => origins[id],
      initializeOrigin: (id, origin) => {
        origins[id] = origin
      },
      setOriginFavicon: (id, source) => {
        origins[id].faviconSource = source
      },
      touchOrigin: (id) => {
        origins[id].touches = (origins[id].touches ?? 0) + 1
      },
      switchOriginChain: (id, chainId) => {
        switchedOriginChains.push({ id, chainId })
        origins[id].chain = { id: chainId, type: 'ethereum' }
      },
      getAccountAccessGrant: (accountAddress, origin) =>
        grants[accountAddress]?.find((grant) => grant.origin === origin),
      getKnownExtension: (id) => knownExtensions[id],
      clearKnownExtension: (id) => {
        delete knownExtensions[id]
      },
      subscribeKnownExtension: (id, handler) => {
        const listeners = extensionListeners.get(id) ?? new Set()
        listeners.add(handler)
        extensionListeners.set(id, listeners)
        return () => listeners.delete(handler)
      },
      notifyExtension: (extension) => {
        notifications.push(extension)
        notificationShown = true
      },
      notificationShown: () => notificationShown
    },
    accounts: {
      current: () => currentAccount,
      select: (selected) => {
        selections.push(selected)
        currentAccount = { address: selected }
      },
      routeRequest: (receivedRequestSource, request) => {
        routedRequests.push({
          requestSource: receivedRequestSource,
          request
        })
        const complete = (grantedAddress: Address = request.account) => {
          const continuation = continuations.get(request.requestId)
          continuations.delete(request.requestId)
          continuation?.({
            id: request.payload.id,
            jsonrpc: request.payload.jsonrpc,
            result: grantedAddress
          })
        }
        routeHandler?.(request, complete)
      }
    },
    extensions: {
      account: () => extensionAccount,
      request: async (extensionId) => {
        extensionAccessRequests.push(extensionId)
        onExtensionAccessRequest()
      }
    },
    requests: {
      cancel: (requestId) => continuations.delete(requestId),
      create: (respond, requestId = 'generated-request') => {
        if (continuations.has(requestId)) {
          throw new Error(`Request continuation already exists: ${requestId}`)
        }
        continuations.set(requestId, respond)
        return requestId
      }
    },
    hasInternalStateCapability: (receivedRequestSource) => receivedRequestSource === internalRequestSource,
    development: () => development
  }

  return {
    service: createOriginsService(dependencies),
    origins,
    notifications,
    routedRequests,
    switchedOriginChains,
    selections,
    extensionAccessRequests,
    setExtensionAccount(next?: Address) {
      extensionAccount = next ? { address: next } : undefined
    },
    onExtensionAccessRequest(handler: () => void) {
      onExtensionAccessRequest = handler
    },
    respond(requestId: string, response: RPCResponsePayload) {
      const continuation = continuations.get(requestId)
      continuations.delete(requestId)
      continuation?.(response)
    },
    setAccount(next?: Address) {
      currentAccount = next ? { address: next } : undefined
    },
    dismissNotification() {
      notificationShown = false
    },
    setDevelopment(value: boolean) {
      development = value
    },
    setOrigin(id: string, origin: StoredOrigin) {
      origins[id] = origin
    },
    setAccountAccessGrant(origin: string, provider: boolean, accountAddress: Address = address) {
      grants[accountAddress] = [{ origin, provider, requestId: uuidv5(origin, uuidv5.DNS) }]
    },
    setKnownExtension(id: string, allowed: boolean) {
      knownExtensions[id] = allowed
      for (const listener of extensionListeners.get(id) ?? []) {
        listener(allowed)
      }
    },
    onRoute(handler: (request: AccessRequest, complete: (grantedAddress?: Address) => void) => void) {
      routeHandler = handler
    }
  }
}

describe('origin update service', () => {
  it('routes a new origin request on its explicit chain while initializing the origin to mainnet', () => {
    const harness = createOriginHarness()
    const originId = uuidv5('frame.test', uuidv5.DNS)

    const input = requestPayload({ chainId: '137' })
    const result = harness.service.updateOrigin(input, 'frame.test')

    expect({ result, storedOrigin: harness.origins[originId] } as unknown).toStrictEqual({
      result: {
        payload: { ...input, chainId: '0x89', _origin: originId },
        chainId: '0x89'
      },
      storedOrigin: {
        name: 'frame.test',
        chain: { id: 1, type: 'ethereum' }
      }
    })
    expect(harness.switchedOriginChains).toEqual([])
  })

  it('routes explicit request chains without switching an existing origin', () => {
    const harness = createOriginHarness()
    const originId = uuidv5('frame.test', uuidv5.DNS)
    harness.setOrigin(originId, {
      name: 'frame.test',
      chain: { id: 1, type: 'ethereum' }
    })

    const knownInput = requestPayload({ chainId: '0x89' })
    const unknownInput = requestPayload({ chainId: '9999' })
    const knownResult = harness.service.updateOrigin(knownInput, 'frame.test')
    const unknownResult = harness.service.updateOrigin(unknownInput, 'frame.test')

    expect({
      knownResult,
      unknownResult,
      storedOrigin: harness.origins[originId]
    }).toStrictEqual({
      knownResult: {
        payload: { ...knownInput, _origin: originId },
        chainId: '0x89'
      },
      unknownResult: {
        payload: { ...unknownInput, chainId: '0x270f', _origin: originId },
        chainId: '0x270f'
      },
      storedOrigin: {
        name: 'frame.test',
        chain: { id: 1, type: 'ethereum' },
        touches: 2
      }
    })
    expect(harness.switchedOriginChains).toEqual([])
  })

  it('projects connection messages without mutating origin state', () => {
    const harness = createOriginHarness()
    const originId = uuidv5('frame.test', uuidv5.DNS)

    const input = requestPayload()
    const result = harness.service.updateOrigin(input, 'frame.test', true)

    expect({ result, storedOrigin: harness.origins[originId] } as unknown).toStrictEqual({
      result: {
        payload: { ...input, chainId: '0x1', _origin: originId },
        chainId: '0x1'
      },
      storedOrigin: undefined
    })
  })
})

describe('extension trust service', () => {
  it('reopens a declined connection only on explicit retry and shares the new decision', async () => {
    const harness = createOriginHarness()
    const extension: FrameExtension = { browser: 'firefox', id: 'retry-firefox' }
    harness.setKnownExtension(extension.id, false)

    await expect(harness.service.isKnownExtension(extension)).resolves.toBe(false)
    expect(harness.notifications).toHaveLength(0)

    for (const allowed of [false, true]) {
      const retry = harness.service.isKnownExtension(extension, true)
      const concurrent = harness.service.isKnownExtension(extension)
      harness.setKnownExtension(extension.id, allowed)
      await expect(Promise.all([retry, concurrent])).resolves.toEqual([allowed, allowed])
    }
    expect(harness.notifications).toEqual([extension, extension])
  })

  it('shows a pending extension prompt again once another prompt has replaced it', async () => {
    const harness = createOriginHarness()
    const first: FrameExtension = { browser: 'chrome', id: 'first' }
    const second: FrameExtension = { browser: 'chrome', id: 'second' }

    const pending = harness.service.isKnownExtension(first)
    void harness.service.isKnownExtension(second)
    void harness.service.isKnownExtension(first)
    harness.setKnownExtension(second.id, true)
    harness.dismissNotification()
    const retried = harness.service.isKnownExtension(first)

    expect(harness.notifications).toEqual([first, second, first])
    harness.setKnownExtension(first.id, true)
    expect(await Promise.all([pending, retried])).toEqual([true, true])
  })

  it('recognizes production and development extension identities through the injected environment', () => {
    const harness = createOriginHarness()
    const safariRequest = {
      headers: { origin: 'safari-web-extension://bundle-id' },
      url: '/?identity=newframe-extension'
    }

    expect(
      harness.service.parseFrameExtension({
        headers: { origin: 'chrome-extension://jdlcmcidcpckmaldjiacnbjeajgnmmgj' }
      } as never)
    ).toStrictEqual({
      browser: 'chrome',
      id: 'jdlcmcidcpckmaldjiacnbjeajgnmmgj'
    })
    expect(harness.service.parseFrameExtension(safariRequest as never)).toBeUndefined()

    harness.setDevelopment(true)
    expect(harness.service.parseFrameExtension(safariRequest as never)).toStrictEqual({
      browser: 'safari',
      id: 'newframe-dev'
    })
  })

  it('admits browser origins only as the extension WebSocket', () => {
    const harness = createOriginHarness()
    const request = (origin: string | undefined, url = '/') =>
      ({ headers: origin === undefined ? {} : { origin }, url }) as never
    const extension = request('chrome-extension://extension-id', '/?identity=newframe-extension')
    const extensionTrpc = request('chrome-extension://extension-id', '/trpc?identity=newframe-extension')

    expect([
      harness.service.admitsConnection(request(undefined), 'http'),
      harness.service.admitsConnection(request(undefined), 'websocket'),
      harness.service.admitsConnection(request('newframe-internal'), 'http'),
      harness.service.admitsConnection(extension, 'websocket'),
      harness.service.admitsConnection(extensionTrpc, 'websocket'),
      harness.service.admitsConnection(extension, 'http'),
      harness.service.admitsConnection(request('https://app.example'), 'websocket'),
      harness.service.admitsConnection(request('https://app.example'), 'http'),
      harness.service.admitsConnection(request('chrome-extension://other-extension'), 'websocket'),
      harness.service.admitsConnection(request('null'), 'websocket')
    ]).toEqual([true, true, true, true, true, false, false, false, false, false])
  })

  it('allows Safari and honors cached Chrome and Firefox decisions', async () => {
    const harness = createOriginHarness()
    harness.setKnownExtension('trusted-chrome', true)
    harness.setKnownExtension('rejected-chrome', false)
    harness.setKnownExtension('trusted-firefox', true)
    harness.setKnownExtension('rejected-firefox', false)

    const results = await Promise.all([
      harness.service.isKnownExtension({ browser: 'chrome', id: 'trusted-chrome' }),
      harness.service.isKnownExtension({ browser: 'chrome', id: 'rejected-chrome' }),
      harness.service.isKnownExtension({ browser: 'safari', id: 'safari' }),
      harness.service.isKnownExtension({ browser: 'firefox', id: 'trusted-firefox' }),
      harness.service.isKnownExtension({ browser: 'firefox', id: 'rejected-firefox' })
    ])

    expect(results).toStrictEqual([true, false, true, true, false])
    expect(harness.notifications).toStrictEqual([])
  })

  it.each(['chrome', 'firefox'] as const)(
    'prompts once for concurrent %s checks and resolves every waiter with the decision',
    async (browser) => {
      for (const allowed of [true, false]) {
        const harness = createOriginHarness()
        const extension: FrameExtension = { browser, id: `${browser}-${allowed}` }

        const first = harness.service.isKnownExtension(extension)
        const second = harness.service.isKnownExtension(extension)

        expect(harness.notifications).toStrictEqual([extension])
        harness.setKnownExtension(extension.id, allowed)
        await expect(Promise.all([first, second])).resolves.toStrictEqual([allowed, allowed])
      }
    }
  )
})

describe('origin authorization service', () => {
  const originId = uuidv5('test.frame.eth', uuidv5.DNS)

  it('grants the internal chain query only from a capable requestSource', async () => {
    const harness = createOriginHarness()
    harness.setAccount()
    harness.setOrigin(originId, { name: 'newframe-extension' })
    const payload = requestPayload({
      method: 'wallet_getEthereumChains',
      _origin: originId
    })

    await expect(harness.service.hasAccountAccessGrant(payload, requestSource)).resolves.toBe(false)
    await expect(harness.service.hasAccountAccessGrant(payload, internalRequestSource)).resolves.toBe(true)
    await expect(
      harness.service.hasAccountAccessGrant(requestPayload({ _origin: originId }), internalRequestSource)
    ).resolves.toBe(false)
    expect(harness.routedRequests).toHaveLength(0)
  })

  it('denies invalid origins and missing accounts without opening a permission prompt', async () => {
    const invalidHarness = createOriginHarness()
    invalidHarness.setOrigin(originId, { name: '!nvalid origin' })
    const missingAccountHarness = createOriginHarness()
    missingAccountHarness.setOrigin(originId, { name: 'test.frame.eth' })
    missingAccountHarness.setAccount()

    const results = await Promise.all([
      invalidHarness.service.hasAccountAccessGrant(requestPayload({ _origin: originId }), requestSource),
      missingAccountHarness.service.hasAccountAccessGrant(
        requestPayload({ _origin: originId }),
        requestSource
      )
    ])

    expect(results).toStrictEqual([false, false])
    expect([invalidHarness.routedRequests.length, missingAccountHarness.routedRequests.length]).toStrictEqual(
      [0, 0]
    )
  })

  it('honors existing provider grants and denials without prompting', async () => {
    const results = []

    for (const provider of [true, false]) {
      const harness = createOriginHarness()
      harness.setOrigin(originId, { name: 'test.frame.eth' })
      harness.setAccountAccessGrant('test.frame.eth', provider)
      results.push(
        await harness.service.hasAccountAccessGrant(requestPayload({ _origin: originId }), requestSource)
      )
      expect(harness.routedRequests).toHaveLength(0)
    }

    expect(results).toStrictEqual([true, false])
  })

  it('denies passive account lookup without prompting or accepting another account grant', async () => {
    const ungrantedHarness = createOriginHarness()
    ungrantedHarness.setOrigin(originId, { name: 'test.frame.eth' })
    const otherAccountHarness = createOriginHarness()
    otherAccountHarness.setOrigin(originId, { name: 'test.frame.eth' })
    otherAccountHarness.setAccountAccessGrant(
      'test.frame.eth',
      true,
      '0x0000000000000000000000000000000000000002'
    )

    const results = await Promise.all([
      ungrantedHarness.service.hasAccountAccessGrant(requestPayload({ _origin: originId }), requestSource),
      otherAccountHarness.service.hasAccountAccessGrant(requestPayload({ _origin: originId }), requestSource)
    ])

    expect(results).toStrictEqual([false, false])
    expect([ungrantedHarness.routedRequests.length, otherAccountHarness.routedRequests.length]).toEqual([
      0, 0
    ])
  })

  it('routes one canonical access request and returns the user permission outcome', async () => {
    for (const provider of [true, false]) {
      const harness = createOriginHarness()
      harness.setOrigin(originId, { name: 'test.frame.eth' })
      harness.onRoute((_request, complete) => {
        harness.setAccountAccessGrant('test.frame.eth', provider)
        complete()
      })

      const result = await harness.service.hasAccountAccessGrant(
        requestPayload({ method: 'eth_requestAccounts', _origin: originId }),
        requestSource
      )

      expect({
        result,
        routed: harness.routedRequests.map(({ requestSource: routedRequestSource, request }) => ({
          requestSource: routedRequestSource,
          request
        }))
      }).toStrictEqual({
        result: provider,
        routed: [
          {
            requestSource,
            request: {
              type: 'access',
              requestId: originId,
              origin: originId,
              account: address,
              payload: {
                jsonrpc: '2.0',
                id: 1,
                method: 'eth_requestAccounts',
                params: []
              }
            }
          }
        ]
      })
    }
  })

  it('deduplicates concurrent permission prompts and resolves all callers from the final grant', async () => {
    const harness = createOriginHarness()
    const completions: Array<() => void> = []
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.onRoute((_request, complete) => completions.push(complete))

    const first = harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'personal_sign', _origin: originId }),
      requestSource
    )
    const second = harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'eth_requestAccounts', _origin: originId }),
      requestSource
    )

    expect(harness.routedRequests).toHaveLength(1)
    harness.setAccountAccessGrant('test.frame.eth', true)
    completions[0]()

    await expect(Promise.all([first, second])).resolves.toStrictEqual([true, true])
  })

  it('shares the pending prompt with a check for another account instead of stranding it', async () => {
    const harness = createOriginHarness()
    const other = '0x0000000000000000000000000000000000000002'
    let complete!: (grantedAddress?: Address) => void
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.onRoute((_request, done) => {
      complete = done
    })

    const first = harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'personal_sign', _origin: originId }),
      requestSource
    )
    harness.setAccount(other)
    const second = harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'personal_sign', _origin: originId }),
      requestSource
    )

    expect(harness.routedRequests).toHaveLength(1)
    harness.setAccountAccessGrant('test.frame.eth', true)
    complete(address)
    expect(await Promise.all([first, second])).toEqual([true, false])
  })
})

for (const firstMethod of ['eth_requestAccounts', 'personal_sign']) {
  it(`checks each mixed permission waiter after ${firstMethod} opens the shared prompt`, async () => {
    const harness = createOriginHarness()
    const originId = uuidv5('test.frame.eth', uuidv5.DNS)
    const other = '0x0000000000000000000000000000000000000002'
    let complete!: (grantedAddress?: Address) => void
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.onRoute((_request, done) => {
      complete = done
    })
    const methods = [
      firstMethod,
      firstMethod === 'eth_requestAccounts' ? 'personal_sign' : 'eth_requestAccounts',
      'eth_accounts'
    ]
    const pending = methods.map((method) =>
      harness.service.hasAccountAccessGrant(requestPayload({ method, _origin: originId }), requestSource)
    )
    expect(harness.routedRequests).toHaveLength(1)
    // Only a connect-owned prompt permits choosing the global account.
    const granted = firstMethod === 'eth_requestAccounts' ? other : address
    harness.setAccount(other)
    harness.setAccountAccessGrant('test.frame.eth', true, granted)
    complete(granted)
    expect(await Promise.all(pending)).toEqual(
      methods.map((method) => {
        if (method === 'eth_accounts') {
          return false
        }
        return method === 'personal_sign' ? granted === address : granted === other
      })
    )
  })
}

it('denies a discovery waiter if selected account changes again or the returned grant is absent', async () => {
  for (const grantPresent of [true, false]) {
    const harness = createOriginHarness()
    const originId = uuidv5('test.frame.eth', uuidv5.DNS)
    let complete!: (grantedAddress?: Address) => void
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.onRoute((_request, done) => {
      complete = done
    })
    const result = harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'eth_requestAccounts', _origin: originId }),
      requestSource
    )
    if (grantPresent) {
      harness.setAccountAccessGrant('test.frame.eth', true)
      harness.setAccount()
    }
    complete(address)
    await expect(result).resolves.toBe(false)
  }
})

it.each([false, true])(
  'denies explicit permission rejection even if a grant appears concurrently, error=%s',
  async (error) => {
    const harness = createOriginHarness()
    const originId = uuidv5('test.frame.eth', uuidv5.DNS)
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    const result = harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'eth_requestAccounts', _origin: originId }),
      requestSource
    )
    harness.setAccountAccessGrant('test.frame.eth', true)
    harness.respond(
      originId,
      error
        ? { id: 1, jsonrpc: '2.0', error: { code: 4001, message: 'Denied' } }
        : { id: 1, jsonrpc: '2.0', result: undefined }
    )
    await expect(result).resolves.toBe(false)
  }
)

describe('extension account authorization', () => {
  const originId = uuidv5('test.frame.eth', uuidv5.DNS)
  const extensionAddress = '0x0000000000000000000000000000000000000e47'
  const relayed = createLocalApiSource({
    participant: 'dapp',
    dappOrigin: 'https://test.frame.eth',
    extensionId: 'extension-id',
    transport: 'websocket',
    connectionId: 'extension-socket',
    origin: 'test.frame.eth'
  })

  it('acts as the extension account and selects it in the app before an account action', async () => {
    const harness = createOriginHarness()
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.setExtensionAccount(extensionAddress)
    harness.setAccountAccessGrant('test.frame.eth', true, extensionAddress)

    const lookup = await harness.service.hasAccountAccessGrant(requestPayload({ _origin: originId }), relayed)
    expect(lookup).toBe(true)
    expect(harness.selections).toEqual([])

    const sign = await harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'personal_sign', _origin: originId }),
      relayed
    )
    expect(sign).toBe(true)
    expect(harness.selections).toEqual([extensionAddress])
  })

  it('rejects signing requests naming another account before switching or prompting', async () => {
    const other = '0x0000000000000000000000000000000000000b0b'
    const signingRequests = [
      requestPayload({ method: 'eth_sendTransaction', params: [{ from: other }], _origin: originId }),
      requestPayload({ method: 'personal_sign', params: ['0x68656c6c6f', other], _origin: originId }),
      requestPayload({ method: 'eth_signTypedData_v4', params: [other, '{}'], _origin: originId })
    ]
    const harness = createOriginHarness()
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.setExtensionAccount(extensionAddress)
    harness.setAccountAccessGrant('test.frame.eth', true, extensionAddress)
    harness.setAccountAccessGrant('test.frame.eth', true, address)

    for (const source of [relayed, requestSource]) {
      for (const payload of signingRequests) {
        expect(await harness.service.hasAccountAccessGrant(payload, source)).toBe(false)
      }
    }
    expect(harness.selections).toEqual([])
    expect(harness.routedRequests).toEqual([])

    const ownAccount = await harness.service.hasAccountAccessGrant(
      requestPayload({
        method: 'personal_sign',
        params: [extensionAddress, '0x68656c6c6f'],
        _origin: originId
      }),
      relayed
    )
    expect(ownAccount).toBe(true)
  })

  it('ignores a dapp grant for the app account the extension may not see', async () => {
    const harness = createOriginHarness()
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.setAccountAccessGrant('test.frame.eth', true)

    const result = await harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'personal_sign', _origin: originId }),
      relayed
    )

    expect(result).toBe(false)
    expect(harness.extensionAccessRequests).toEqual([])
    expect(harness.selections).toEqual([])
  })

  it('asks for extension account access when connecting without a visible account', async () => {
    const harness = createOriginHarness()
    harness.setOrigin(originId, { name: 'test.frame.eth' })
    harness.onExtensionAccessRequest(() => harness.setExtensionAccount(extensionAddress))
    harness.onRoute((_request, complete) => {
      harness.setAccountAccessGrant('test.frame.eth', true, extensionAddress)
      complete()
    })

    const result = await harness.service.hasAccountAccessGrant(
      requestPayload({ method: 'eth_requestAccounts', _origin: originId }),
      relayed
    )

    expect(result).toBe(true)
    expect(harness.extensionAccessRequests).toEqual(['extension-id'])
    expect(harness.selections).toEqual([extensionAddress])
    expect(harness.routedRequests.map(({ request }) => request.account)).toEqual([extensionAddress])
  })
})
