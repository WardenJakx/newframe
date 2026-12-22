import { mock, setSystemTime } from 'bun:test'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import path from 'node:path'

import { createDesktopClient } from '@newframe/desktop-api/client'
import WebSocket from 'ws'

import type {
  AppCommand,
  AppQuery,
  CommandResult,
  ResultForQuery
} from '../../src/app/contracts/operations.ts'
import { BUILT_IN_CHAINS } from '../../src/features/chains/domain/chain/catalog.ts'
import type { AccountRequest } from '../../src/features/requests/contract/requests.ts'
import { ExecuteCommandChannel, ExecuteQueryChannel } from '../../src/platform/ipc/contract/ipc.ts'
import type {
  MainTrayProjection,
  SideTrayProjection
} from '../../src/platform/state-sync/contract/projections.ts'
import { StateConnectChannel, StateMessageChannel } from '../../src/platform/state-sync/contract/protocol.ts'
import { BrowserWindow, desktop, electron, type WebContents } from './desktop.ts'
import { createVirtualNode } from './node.ts'

export const PASSWORD = 'correct horse battery staple 42'
/** Anvil's first development account; its key is public. */
export const HOT = {
  address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  privateKey: 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
}
export const EXTENSION_ORIGIN = 'chrome-extension://jdlcmcidcpckmaldjiacnbjeajgnmmgj'

type Reply = { id: number; result?: unknown; error?: { code: number; message: string } }

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  server.close()
  return port
}

/** Speaks to the core as a tray window does: over IPC, and from its own copy of the projection. */
function createTray<TState>(contents: WebContents) {
  let state = {} as TState
  contents.on('sent', () => {
    const last = contents.sent.at(-1)
    if (last?.channel === StateMessageChannel) {
      const message = last.message as { state?: TState; changes?: Partial<TState> }
      state = message.state ?? { ...state, ...message.changes }
      contents.emit('projected')
    }
  })

  return {
    contents,
    state: () => state,
    connect: () => desktop.invoke(contents, StateConnectChannel),
    /** Resolves with the first truthy value the projection yields. */
    async until<T>(select: (state: TState) => T): Promise<NonNullable<T>> {
      for (;;) {
        const selected = select(state)
        if (selected) {
          return selected
        }
        await once(contents, 'projected')
      }
    },
    command: (command: AppCommand | Record<string, unknown>) =>
      desktop.invoke(contents, ExecuteCommandChannel, command) as Promise<CommandResult>,
    query: <TQuery extends AppQuery>(query: TQuery) =>
      desktop.invoke(contents, ExecuteQueryChannel, query) as Promise<ResultForQuery<TQuery>>
  }
}

type Computer = {
  /** The state found on disk. */
  stored?: unknown
  /** Points the core at virtual services on this computer. */
  env?: Record<string, string>
}

/** Runs the desktop app's own entry point against a virtual computer. Everything of ours is real. */
export async function boot({ stored, env = {} }: Computer = {}) {
  const port = await freePort()
  process.env.BUNDLE_LOCATION = path.resolve(import.meta.dirname, '../../bundle')
  process.env.FRAME_PROFILE = 'dev'
  process.env.NEWFRAME_VISUAL_HARNESS = 'true'
  process.env.NEWFRAME_HARNESS_RPC_PORT = String(port)
  // Nothing listens on the discard port, so the trading service is down unless a test points this at its own.
  process.env.NEWFRAME_FLASH_URL = 'http://127.0.0.1:9/v1'
  Object.assign(process.env, env)

  // The clock stands still at a fixed moment and moves only when a test moves it.
  setSystemTime(new Date('2030-01-01T00:00:00Z'))
  const nodes = Object.fromEntries(
    BUILT_IN_CHAINS.map(({ id, rpc }) => {
      const node = createVirtualNode(id)
      desktop.serve(new URL(rpc.url).hostname, node.handle)
      return [id, node]
    })
  )
  if (stored !== undefined) {
    writeFileSync(
      path.join(desktop.userData, 'config.json'),
      JSON.stringify({ zustand: { 'canonical-wallet-state': stored } })
    )
  }

  // Names resolve nowhere: a test reaches a virtual service by its address or through Electron's own network.
  await mock.module('node:dns/promises', () => ({
    lookup: (hostname: string) => Promise.reject(new Error(`getaddrinfo ENOTFOUND ${hostname}`))
  }))
  await mock.module('electron', () => ({ default: electron, ...electron }))
  await import('../../src/app/main/index.ts')
  return { nodes, port }
}

/** Boots Newframe and waits for its tray. */
export async function startCore(computer?: Computer) {
  const windowOpened = once(desktop.app, 'web-contents-created')
  const { nodes, port } = await boot(computer)
  await windowOpened
  const tray = createTray<MainTrayProjection>(desktop.windows[0].webContents)
  await tray.connect()

  const url = `http://127.0.0.1:${port}`
  let nextId = 1

  return {
    desktop,
    /** The network node of each built-in chain, by chain ID. */
    nodes,
    tray,
    url,
    /** One JSON-RPC request over HTTP, as a local API client sends it. */
    async rpc(method: string, params: unknown = [], headers: Record<string, string> = {}): Promise<Reply> {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: nextId++, jsonrpc: '2.0', method, params })
      })
      return (await response.json()) as Reply
    },
    /** A WebSocket client. The extension's own socket by default; `scope=internal` marks its settings panel. */
    async connect({ origin = EXTENSION_ORIGIN, query = 'identity=newframe-extension' } = {}) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/?${query}`, { origin })
      await once(socket, 'open')
      const pending = new Map<number, (reply: Reply) => void>()
      const events: unknown[] = []
      socket.on('message', (data: Buffer) => {
        const message = JSON.parse(data.toString()) as Reply
        const settle = pending.get(message.id)
        if (settle) {
          pending.delete(message.id)
          settle(message)
        } else {
          events.push(message)
        }
      })
      return {
        socket,
        events,
        send(method: string, params: unknown = [], extra: Record<string, unknown> = {}) {
          const id = nextId++
          const reply = new Promise<Reply>((resolve) => pending.set(id, resolve))
          socket.send(JSON.stringify({ id, jsonrpc: '2.0', method, params, ...extra }))
          return reply
        }
      }
    },
    /** Everything a dapp needs before it may ask: the extension is approved and may see the account. */
    async trustExtension(accountId = HOT.address) {
      const extensionId = new URL(EXTENSION_ORIGIN).hostname
      const extension = await this.connect({ query: 'identity=newframe-extension&scope=internal' })
      const approved = extension.send('newframe_requestExtensionApproval')
      await tray.until((state) => state.view.notify === 'extensionConnect')
      await tray.command({ type: 'extension.respond', extensionId, approved: true })
      const access = extension.send('newframe_requestExtensionAccounts')
      await approved
      await tray.until((state) => state.view.notify === 'extensionAccess')
      await tray.command({
        type: 'extension.access-respond',
        extensionId,
        grant: { all: false, accountIds: [accountId] }
      })
      await access
      return extension
    },
    /** A window of this computer that is not one of our trays. */
    stranger: () => createTray(new BrowserWindow().webContents),
    /** Lets a minute pass, which refills the local API's allowance of requests. */
    rest: () => {
      setSystemTime(new Date(Date.now() + 60_000))
    },
    async openSideTray(feature: 'send' | 'trade' = 'send') {
      const opened = once(desktop.app, 'web-contents-created')
      await tray.command({ type: 'side-tray.open', feature })
      const [, contents] = (await opened) as [unknown, WebContents]
      const sideTray = createTray<SideTrayProjection>(contents)
      await sideTray.connect()
      return sideTray
    },
    /** A dapp relayed by the approved extension. `ask` sends without answering any prompt it raises. */
    async connectDapp(origin = 'https://dapp.example') {
      const relay = await this.connect()
      return {
        origin,
        ask: (method: string, params: unknown = [], extra: Record<string, unknown> = {}) =>
          relay.send(method, params, { __dappOrigin: origin, ...extra }),
        events: relay.events
      }
    },
    /** The human gives the dapp an account, the hot one by default. */
    async grantAccess(dapp: { ask(method: string): Promise<Reply> }, accountId = HOT.address) {
      const connected = dapp.ask('eth_requestAccounts')
      const { requestId } = await this.pending('access', accountId)
      await tray.command({ type: 'request.access-resolve', requestId, approved: true })
      await connected
    },
    /** The requests waiting for the human on an account. */
    requests: (address = HOT.address) =>
      Object.values(tray.state().accounts).flatMap((account) =>
        account.id === address ? (Object.values(account.requests) as AccountRequest[]) : []
      ),
    pending(type: string, address = HOT.address) {
      return tray.until(() =>
        this.requests(address).find((request) => request.type === type && !request.status)
      )
    },
    /** The typed client the Newframe CLI uses, as an AI session once given its credential. */
    client: (credential?: { sessionId: string; sessionToken: string }) =>
      createDesktopClient(
        url,
        credential && {
          headers: {
            authorization: `Bearer ${credential.sessionToken}`,
            'x-newframe-ai-session': credential.sessionId
          }
        }
      ),
    /** Imports the hot account the way the human does, creating the vault with `PASSWORD`. */
    async addHotAccount() {
      const operationId = crypto.randomUUID()
      const accepted = await tray.command({
        type: 'signer.import',
        operationId,
        source: 'private-key',
        privateKey: HOT.privateKey,
        framePassword: PASSWORD
      })
      if (!accepted.ok) {
        throw new Error(`Import refused: ${JSON.stringify(accepted)}`)
      }
      await tray.until((state) => state.currentAccount === HOT.address)
    },
    stop() {
      desktop.app.emit('quit')
    }
  }
}

export { desktop }
