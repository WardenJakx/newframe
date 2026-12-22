import { expect, it } from 'bun:test'

import { checkDependencyDirection, checkRawIpcAuthority, checkSource } from './check-architecture.ts'

const src = 'apps/newframe/src'
const renderer = `${src}/features/example/renderer/view.ts`
const main = `${src}/features/example/main/service.ts`
const contract = `${src}/features/example/contract/schema.ts`
const store = 'must receive canonical store and production services through capability ports'

// A rule that no longer matches anything fails silently, so each one that guards a trust boundary must fire once.
it.each([
  [
    'a feature issuing a request source',
    checkSource,
    main,
    'createLocalApiSource({})',
    'request sources must be issued'
  ],
  ['a feature signing', checkSource, main, 'signer.signTransaction(tx)', 'protected operations service'],
  [
    'an entry point deciding a grant',
    checkSource,
    `${src}/core/entry/local-api/http.ts`,
    'origins.hasAccountAccessGrant(payload, source)',
    'pass operation policy'
  ],
  [
    'a request queued around its route',
    checkSource,
    `${src}/features/connections/main/provider/x.ts`,
    'account.addRequest(request)',
    'must pass through accounts.routeRequest'
  ],
  [
    'a tray reaching for IPC',
    checkRawIpcAuthority,
    renderer,
    'ipcRenderer.invoke(channel)',
    'restricted to the preload bridge'
  ],
  [
    'a feature listening to IPC',
    checkRawIpcAuthority,
    main,
    'ipcMain.on(channel)',
    'restricted to typed IPC modules'
  ],
  [
    'a feature sending to a tray',
    checkRawIpcAuthority,
    main,
    'webContents.send(channel)',
    'restricted to the typed state stream'
  ],
  [
    'a tray importing the core',
    checkDependencyDirection,
    renderer,
    "void import('../main/service')",
    'renderer cannot import main'
  ],
  [
    'a tray importing Electron',
    checkDependencyDirection,
    renderer,
    "import 'electron'",
    'renderer cannot import runtime dependency'
  ],
  [
    'the core importing a tray',
    checkDependencyDirection,
    main,
    "import '../renderer/view'",
    'main cannot import renderer'
  ],
  [
    'a contract importing the core',
    checkDependencyDirection,
    contract,
    "import '../main/service'",
    'contracts cannot import main'
  ],
  [
    'the preload importing the core',
    checkDependencyDirection,
    `${src}/preload/x.ts`,
    "import '../features/example/main/service'",
    'preload may only import contracts'
  ],
  [
    'a feature taking the store',
    checkDependencyDirection,
    main,
    "import store from '../../../core/state/store'",
    store
  ],
  [
    'a feature taking the vault',
    checkDependencyDirection,
    main,
    "require('../../../platform/secrets/vault')",
    store
  ]
])('reports %s', (_what, check, file, source, message) => {
  expect(check(file, source).join('\n')).toContain(message)
})
