/* globals chrome */
import type { AvailableChain, ExtensionAccounts } from '@newframe/desktop-api/schemas'

import FrameBackgroundProvider, {
  RawFrameConnection,
  type ConnectionRetryState,
  type JsonRpcPayload,
  type JsonRpcResponse
} from './frameConnection.ts'
import { frameStateStore, type ConnectionStatus } from './frameState.ts'
import {
  isAllowedFromTab,
  isRecord,
  messageSource,
  originFromUrl,
  tabFromMessage,
  type TabLike
} from './messageSource.ts'

declare const __NEWFRAME_LOCAL_API_PORT__: number

type Provider = FrameBackgroundProvider

const subTypes = [
  'chainChanged',
  'chainsChanged',
  'accountsChanged',
  'assetsChanged',
  'networkChanged',
  'message'
]

// extension state
let provider: Provider | null
let dappConnection: RawFrameConnection | null
let settingsPanel: chrome.runtime.Port | null, activeTabId: number
const CONNECTION_REJECTED_KEY = 'extensionConnectionRejected'
const PRIMARY_RETRY_KEY = 'extensionConnectionRetry'
const DAPP_RETRY_KEY = 'extensionDappRetry'
let retryStates: Record<string, unknown> = {}
let connectionPreferenceWrite = Promise.resolve()
let retrying = false

function retryOptions(key: typeof PRIMARY_RETRY_KEY | typeof DAPP_RETRY_KEY) {
  return {
    retryState: retryStates[key],
    onRetryStateChange: (state: ConnectionRetryState) => {
      retryStates[key] = state
      connectionPreferenceWrite = connectionPreferenceWrite
        .then(() => chrome.storage.local.set({ [key]: state }))
        .catch(console.error)
    }
  }
}

interface PendingRequest {
  tabId: number
  payloadId: number
  method: string
  params: unknown
  origin: string
}

interface Subscription {
  tabId: number
  send: (subload: DappPayload) => void
  type: string
}

interface DappPayload {
  id?: number | string
  jsonrpc?: string
  method?: string
  params?: unknown
  result?: unknown
  type?: string
}

interface ExtensionPayload {
  id?: number
  chainId?: unknown
  method: string
  params?: unknown[]
  tab?: unknown
}

const isDappPayload = (value: unknown): value is DappPayload => isRecord(value)
const isExtensionPayload = (value: unknown): value is ExtensionPayload =>
  isRecord(value) && typeof value.method === 'string'

const subs: Record<string, Subscription> = {}
const pending: Record<string, PendingRequest> = {}

// helper functions
const isInjectedUrl = (url = '') => /^(https?|file):\/\//.test(url)

const subType = (pendingPayload: PendingRequest) => {
  if (!Array.isArray(pendingPayload.params)) {
    return 'unknown'
  }
  const params: unknown[] = pendingPayload.params
  const type = params[0]
  return typeof type === 'string' && subTypes.includes(type) ? type : 'unknown'
}

const unsubscribeTab = (tabId: number) => {
  Object.keys(pending).forEach((id) => {
    if (pending[id]!.tabId === tabId) {
      delete pending[id]
    }
  })
  Object.keys(subs).forEach((sub) => {
    if (subs[sub]!.tabId === tabId) {
      dappConnection?.send({
        id: provider!.nextId++,
        jsonrpc: '2.0',
        method: 'eth_unsubscribe',
        params: [sub]
      })
      delete subs[sub]
    }
  })
}

function updateSettingsPanel() {
  const panel = settingsPanel
  if (!panel) {
    return
  }

  try {
    panel.postMessage(frameStateStore.getState())
  } catch {
    if (settingsPanel === panel) {
      settingsPanel = null
    }
  }
}

frameStateStore.subscribe(updateSettingsPanel)

function setConnectionStatus(connectionStatus: ConnectionStatus) {
  console.debug(`Setting connection status to ${connectionStatus}`)

  frameStateStore.setState({ connectionStatus })
}

function setChains(chains: AvailableChain[]) {
  console.debug('Setting available chains', { chains })

  frameStateStore.setState({ availableChains: chains })
}

function setCurrentChain(chain: string) {
  console.debug(`Setting current chain to ${chain}`)

  frameStateStore.setState({ currentChain: chain })
}

function setOriginStatus(origin: string, siteConnected: boolean, currentAddress = '') {
  console.debug('Setting origin status', { origin, siteConnected, currentAddress })

  frameStateStore.setState({ activeOrigin: origin, siteConnected, currentAddress })
}

function setExtensionAccounts(extensionAccounts: ExtensionAccounts) {
  frameStateStore.setState({ extensionAccounts })
}

const noExtensionAccounts: ExtensionAccounts = { accounts: [], selected: '' }

async function refreshExtensionAccounts() {
  if (!provider?.isConnected()) {
    setExtensionAccounts(noExtensionAccounts)
    return
  }
  try {
    setExtensionAccounts(await provider.client.extension.accounts.query({}))
  } catch (e) {
    console.error('Error fetching extension accounts', e)
    setExtensionAccounts(noExtensionAccounts)
  }
}

function setIcon(path: string) {
  chrome.action.setIcon({ path }).catch(console.error)
}

function setPopup(popup: string) {
  chrome.action.setPopup({ popup }).catch(console.error)
}

async function fetchAvailableChains() {
  if (!provider?.isConnected()) {
    return
  }
  try {
    const chains = await provider.client.wallet.getEthereumChains.query({})
    setChains(chains)
  } catch (e) {
    console.error('Error fetching chains', e)
    setChains([])
  }
}

async function getActiveTab(): Promise<TabLike | undefined> {
  if (activeTabId) {
    try {
      const activeTab: unknown = await chrome.tabs.get(activeTabId)
      return tabFromMessage(activeTab)
    } catch (e) {
      // fall through to querying the active tab
    }
  }

  const tabs: unknown = await chrome.tabs.query({ active: true, currentWindow: true })
  return Array.isArray(tabs) ? tabFromMessage((tabs as unknown[])[0]) : undefined
}

async function refreshActiveOriginStatus(tab?: TabLike) {
  const activeTab = tab ?? (await getActiveTab())
  const origin = originFromUrl(activeTab?.url)

  if (!activeTab?.id || !isInjectedUrl(activeTab.url ?? '') || !origin) {
    setOriginStatus(origin, false, '')
    return
  }

  if (!provider?.isConnected()) {
    setOriginStatus(origin, false, '')
    return
  }

  try {
    const status = await provider.client.origins.getStatus.query({ origin, connecting: true })

    setOriginStatus(
      status.origin || origin,
      status.connected,
      (status.address || status.selectedAddress) ?? ''
    )
    if (status.chainId) {
      setCurrentChain(status.chainId)
    }
  } catch (e) {
    console.error('Error fetching origin status', e)
    setOriginStatus(origin, false, '')
  }
}

async function disconnectActiveOrigin(tab?: TabLike) {
  const activeTab = tab ?? (await getActiveTab())
  const origin = originFromUrl(activeTab?.url)

  if (!activeTab?.id || !isInjectedUrl(activeTab.url ?? '') || !origin || !provider?.isConnected()) {
    return
  }

  try {
    const status = await provider.client.origins.disconnect.mutate({ origin, connecting: true })

    setOriginStatus(status.origin || origin, false, '')
  } catch (e) {
    console.error('Error disconnecting origin', e)
    await refreshActiveOriginStatus(activeTab)
  }
}

async function sendEventToTab(tabId: number, event: string, args?: unknown) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'eth:event', event, args })
  } catch (e) {
    // tabs without our content script (chrome:// pages, stale tabs) can't receive — expected
    if (e instanceof Error && e.message.includes('Receiving end does not exist')) {
      return
    }
    console.error(`Error sending event "${event}"`, e)
  }
}

async function sendEvent(event: string, args: unknown[] = [], selector: chrome.tabs.QueryInfo = {}) {
  const tabs = await chrome.tabs.query(selector)

  await Promise.all(tabs.filter((tab) => !!tab.url).map((tab) => sendEventToTab(tab.id!, event, args)))
}

function initProvider(requestApproval = false) {
  console.log('Initializing provider connection to Newframe')

  const localApiUrl = `ws://127.0.0.1:${__NEWFRAME_LOCAL_API_PORT__}?identity=newframe-extension`
  provider = new FrameBackgroundProvider(`${localApiUrl}&scope=internal`, {
    ...retryOptions(PRIMARY_RETRY_KEY),
    requestApproval
  })

  provider.connection.on('connect', () => {
    setConnectionStatus('extension-approval-pending')
  })

  provider.connection.on('close', () => {
    dappConnection?.close()
    dappConnection = null
    setConnectionStatus('desktop-unavailable')
  })

  provider.on('rejected', () => {
    setConnectionStatus('extension-approval-rejected')
  })

  provider.on('connect', () => {
    console.log('Connected to Newframe')

    dappConnection = new RawFrameConnection(localApiUrl, retryOptions(DAPP_RETRY_KEY))
    dappConnection.on('payload', (payload: JsonRpcResponse) => {
      handleDappPayload(payload).catch(console.error)
    })
    setConnectionStatus('connected')
    fetchAvailableChains().catch(console.error)
    refreshExtensionAccounts().catch(console.error)
    refreshActiveOriginStatus().catch(console.error)

    setIcon('icons/icon96good.png')
    sendEvent('connect').catch(console.error)
  })

  provider.on('disconnect', () => {
    setConnectionStatus('desktop-unavailable')
    setOriginStatus(frameStateStore.getState().activeOrigin, false, '')
    setExtensionAccounts(noExtensionAccounts)

    setIcon('icons/icon96moon.png')
    sendEvent('close').catch(console.error)
  })

  provider.on('chainsChanged', (chains: AvailableChain[] = []) => {
    if (chains[0] && typeof chains[0] === 'object') {
      setChains(chains)
    }
  })

  provider.on('accountsChanged', () => {
    refreshExtensionAccounts().catch(console.error)
    refreshActiveOriginStatus().catch(console.error)
  })

  async function handleDappPayload(value: unknown) {
    if (!isDappPayload(value)) {
      return
    }
    const payload = value
    if (typeof payload.id !== 'undefined') {
      if (pending[payload.id]) {
        const { tabId, payloadId } = pending[payload.id]!
        if (pending[payload.id]!.method === 'eth_subscribe' && typeof payload.result === 'string') {
          subs[payload.result] = {
            tabId,
            send: (subload) => {
              chrome.tabs.sendMessage(tabId, subload).catch((error: unknown) => {
                if (error instanceof Error && error.message.includes('Receiving end does not exist')) {
                  return
                }
                console.error('Error sending subscription payload', error)
              })
            },
            type: subType(pending[payload.id]!)
          }
        } else if (pending[payload.id]!.method === 'eth_unsubscribe') {
          const params = Array.isArray(payload.params) ? payload.params : [payload.params]
          params.forEach((sub) => {
            if (typeof sub === 'string') {
              delete subs[sub]
            }
          })
        }
        chrome.tabs
          .sendMessage(tabId, Object.assign({}, payload, { id: payloadId, type: 'eth:payload' }))
          .catch(() => {})
        if (pending[payload.id]!.method === 'eth_chainId' && pending[payload.id]!.tabId === activeTabId) {
          const payloadOrigin = pending[payload.id]!.origin
          const activeTab = await chrome.tabs.get(activeTabId)
          const activeTabOrigin = originFromUrl(activeTab.url)
          if (activeTabOrigin === payloadOrigin) {
            const chainId = payload.result
            if (typeof chainId === 'string') {
              setCurrentChain(chainId)
            }
          }
        }

        delete pending[payload.id]
      }
    } else if (
      typeof payload.method === 'string' &&
      payload.method.indexOf('_subscription') > -1 &&
      isRecord(payload.params) &&
      typeof payload.params.subscription === 'string' &&
      subs[payload.params.subscription]
    ) {
      // Emit subscription result to tab
      const sub = subs[payload.params.subscription]!
      payload.type = 'eth:payload'
      sub.send(payload)
      if (sub.type === 'chainChanged' && sub.tabId === activeTabId) {
        const chainId = payload.params.result
        if (typeof chainId === 'string') {
          setCurrentChain(chainId)
        }
      }
    }
  }
}

function destroyProvider() {
  dappConnection?.close()
  dappConnection = null

  if (provider) {
    provider.close()
    provider = null
  }
}

function addStateListeners() {
  async function handleMessage(extensionPayload: unknown, sender: chrome.runtime.MessageSender) {
    await connectionReady
    if (!isExtensionPayload(extensionPayload)) {
      return
    }
    const { tab: payloadTab, ...payload } = extensionPayload
    const { method, params = [] } = payload
    const source = messageSource(sender, payloadTab, chrome.runtime.getURL('settings.html'))

    console.debug('Message received', { source, payload })

    if (source.kind === 'settings') {
      return handleSettingsMessage(payload, source.tab)
    }
    if (source.kind !== 'page') {
      return
    }

    if (method === 'embedded_action_res') {
      const [action, res] = params
      if (
        source.tabId === activeTabId &&
        source.frameId === 0 &&
        isRecord(action) &&
        action.type === 'getChainId' &&
        isRecord(res) &&
        typeof res.chainId === 'string'
      ) {
        setCurrentChain(res.chainId)
      }
      return
    }

    const rejectPayload = (error: { code: number; message: string }) =>
      chrome.tabs.sendMessage(source.tabId, {
        type: 'eth:payload',
        id: payload.id,
        jsonrpc: '2.0',
        error
      })

    // lastFocusedWindow rather than strict window focus: approving in the desktop app takes
    // focus from the browser, and the dapp must still be able to follow up on that approval.
    // Not 4001, which would stop the provider retrying its connection once the tab is focused.
    const [focusedTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    if (!isAllowedFromTab(method, source.tabId, focusedTab?.id)) {
      await rejectPayload({ code: 4100, message: 'Tab is not focused' })
      return
    }

    if (!provider?.isConnected() || !dappConnection) {
      const rejected = frameStateStore.getState().connectionStatus === 'extension-approval-rejected'
      await rejectPayload(
        rejected
          ? { code: 4001, message: 'Connection declined. Click Retry connection in Newframe Companion.' }
          : { code: 4900, message: 'Not connected' }
      )
      return
    }

    if (typeof payload.id !== 'number') {
      return
    }
    const id = provider.nextId++
    pending[id] = {
      tabId: source.tabId,
      payloadId: payload.id,
      method,
      params,
      origin: source.origin
    }

    // forward only request content from the page; identity comes from the sender
    const load: JsonRpcPayload = {
      jsonrpc: '2.0',
      id,
      method,
      params,
      chainId: typeof payload.chainId === 'string' ? payload.chainId : undefined,
      __dappOrigin: source.origin,
      __dappFavicon: source.favIconUrl
    }

    dappConnection.send(load)
  }

  async function handleSettingsMessage(payload: Omit<ExtensionPayload, 'tab'>, tab?: TabLike) {
    const { method, params = [] } = payload

    if (method === 'newframe_retry_connection') {
      if (retrying || frameStateStore.getState().connectionStatus === 'connected') {
        return
      }

      retrying = true
      destroyProvider()
      setConnectionStatus('extension-approval-pending')
      try {
        await connectionPreferenceWrite
        await chrome.storage.local.remove([PRIMARY_RETRY_KEY, DAPP_RETRY_KEY, CONNECTION_REJECTED_KEY])
        retryStates = {}
        initProvider(true)
      } catch (error) {
        setConnectionStatus('desktop-unavailable')
        initProvider()
        throw error
      } finally {
        retrying = false
      }
      return
    }

    if (method === 'newframe_disconnect_current_dapp') {
      await disconnectActiveOrigin(tab)
      return
    }

    if (method === 'newframe_refresh_dapp_status') {
      await Promise.all([refreshExtensionAccounts(), refreshActiveOriginStatus(tab)])
      return
    }

    if (method === 'newframe_select_account') {
      const [address] = params
      if (typeof address !== 'string' || !provider?.isConnected()) {
        return
      }

      setExtensionAccounts(await provider.client.extension.selectAccount.mutate({ address }))
      await refreshActiveOriginStatus(tab)
      return
    }

    if (method === 'newframe_request_accounts') {
      if (!provider?.isConnected()) {
        return
      }

      setExtensionAccounts(await provider.client.extension.requestAccounts.mutate({}))
      await refreshActiveOriginStatus(tab)
      return
    }

    if (method === 'newframe_refresh_chains') {
      await fetchAvailableChains()
      return
    }

    if (method === 'newframe_summon') {
      return provider?.client.extension.summon.mutate({})
    }

    if (method === 'wallet_switchEthereumChain') {
      const activeTabs: unknown = await chrome.tabs.query({ active: true, currentWindow: true })
      const activeTab = Array.isArray(activeTabs) ? tabFromMessage(activeTabs[0]) : undefined
      const [switchParams] = params
      const chainId = isRecord(switchParams) ? switchParams.chainId : undefined
      const origin = originFromUrl(tab?.url)
      const activeOrigin = originFromUrl(activeTab?.url)
      const parsedChainId =
        typeof chainId === 'string' && /^0x[0-9a-f]+$/i.test(chainId) ? BigInt(chainId) : 0n

      if (
        tab?.id === undefined ||
        activeTab?.id !== tab.id ||
        !isInjectedUrl(tab.url ?? '') ||
        !isInjectedUrl(activeTab.url ?? '') ||
        !origin ||
        activeOrigin !== origin ||
        params.length !== 1 ||
        parsedChainId <= 0n ||
        parsedChainId > BigInt(Number.MAX_SAFE_INTEGER) ||
        !provider?.isConnected()
      ) {
        throw new Error('Invalid chain switch request')
      }

      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId }],
        __dappOrigin: origin,
        __extensionConnecting: true
      })
      await refreshActiveOriginStatus(activeTab)
    }
  }

  chrome.runtime.onMessage.addListener((extensionPayload, sender) => {
    handleMessage(extensionPayload, sender).catch(console.error)
  })

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'newframe_connect') {
      return
    }

    const onPortDisconnected = () => {
      if (settingsPanel === port) {
        settingsPanel = null
      }
      port.onDisconnect.removeListener(onPortDisconnected)
    }

    settingsPanel = port
    port.onDisconnect.addListener(onPortDisconnected)
    updateSettingsPanel()
    refreshActiveOriginStatus().catch(console.error)
  })
}

async function addTabListeners() {
  // Query for all existing tabs and store their origins
  const tabs = await chrome.tabs.query({})
  const activeTab = tabs.find((tab) => tab.active)

  if (activeTab?.id) {
    activeTabId = activeTab.id
    refreshActiveOriginStatus(activeTab).catch(console.error)
  }

  // Create an object to store the last known origin for each tab
  const tabOrigins: Record<number, string> = {}
  tabs.forEach((tab) => {
    if (tab.id !== undefined) {
      tabOrigins[tab.id] = originFromUrl(tab.url)
    }
  })

  chrome.tabs.onRemoved.addListener((tabId) => {
    delete tabOrigins[tabId]
    unsubscribeTab(tabId)
  })

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      const origin = originFromUrl(changeInfo.url)
      const tabOrigin = tabOrigins[tabId]
      if (tabOrigin !== origin) {
        tabOrigins[tabId] = origin
        unsubscribeTab(tabId)
        if (tabId === activeTabId) {
          refreshActiveOriginStatus({ id: tabId, url: changeInfo.url }).catch(console.error)
        }
      }
    }
  })

  async function handleActivatedTab(tabId: number) {
    activeTabId = tabId

    const tab = await chrome.tabs.get(tabId)
    const tabOrigin = originFromUrl(tab.url)
    if (tabOrigin.startsWith('http') || tabOrigin.startsWith('file')) {
      chrome.tabs
        .sendMessage(tabId, { type: 'embedded:action', action: { type: 'getChainId' } })
        .catch(() => {})
    }
    await refreshActiveOriginStatus(tab)
  }

  chrome.tabs.onActivated.addListener(({ tabId }) => {
    handleActivatedTab(tabId).catch(console.error)
  })
}

const CLIENT_STATUS_ALARM_KEY = 'check-client-status'

async function setupClientStatusAlarm() {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === CLIENT_STATUS_ALARM_KEY) {
      connectionReady
        .then(async () => {
          if (retrying) {
            return
          }
          if (provider?.isConnected()) {
            dappConnection?.ensureConnected()
            await provider.checkHealth()
          } else {
            provider?.connection.ensureConnected()
          }
        })
        .catch(console.error)
    }
  })

  const alarm = await chrome.alarms.get(CLIENT_STATUS_ALARM_KEY)
  if (!alarm) {
    await chrome.alarms.create(CLIENT_STATUS_ALARM_KEY, { delayInMinutes: 0, periodInMinutes: 0.5 })
  }
}

// extension reloads orphan content scripts in open tabs (their chrome.runtime dies,
// silently breaking the page <-> background relay). Re-inject into existing tabs so
// users don't have to refresh every tab after a reload. inject.js guards against
// duplicating the page-world provider via a DOM marker.
async function injectExistingTabs() {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'] })
  for (const tab of tabs) {
    if (!tab.id) {
      continue
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ['inject.js']
      })
    } catch (e) {
      // tabs that block injection (web store, restricted pages) — ignore
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  injectExistingTabs().catch(console.error)
})

setIcon('icons/icon96moon.png')
setPopup('settings.html')

addStateListeners()
addTabListeners().catch(console.error)
setupClientStatusAlarm().catch(console.error)
const connectionReady = chrome.storage.local.get([PRIMARY_RETRY_KEY, DAPP_RETRY_KEY]).then((saved) => {
  retryStates = {
    [PRIMARY_RETRY_KEY]: saved[PRIMARY_RETRY_KEY],
    [DAPP_RETRY_KEY]: saved[DAPP_RETRY_KEY]
  }
  initProvider()
})
connectionReady.catch(console.error)
