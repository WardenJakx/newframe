import path from 'path'

import { resolveSemanticColor } from '@newframe/ui/tokens/colors'
import type { BrowserWindowConstructorOptions } from 'electron'
import { BrowserWindow, shell } from 'electron'
import log from 'electron-log'

import type { TrayAuthorizationRegistry } from '../../entry/tray/authorization.ts'
import type { CanonicalStore } from '../../state/store/actions.ts'
import type { ChainId } from '../../state/store/state/index.ts'
import { isVisualHarness } from '../runtime/visualHarness.ts'

export function createWindow(
  name: string,
  registerTray: TrayAuthorizationRegistry['registerTray'],
  opts?: BrowserWindowConstructorOptions,
  webPreferences: BrowserWindowConstructorOptions['webPreferences'] = {}
) {
  log.verbose(`Creating ${name} window`)

  const browserWindow = new BrowserWindow({
    ...opts,
    // CDP can drive harness windows without stealing the developer's keyboard focus.
    ...(isVisualHarness ? { focusable: false } : {}),
    frame: false,
    acceptFirstMouse: true,
    transparent: process.platform === 'darwin',
    show: false,
    backgroundColor: resolveSemanticColor('bg-primary'),
    skipTaskbar: process.platform !== 'linux',
    webPreferences: {
      ...webPreferences,
      // Harness pages render offscreen; CDP screenshots read that buffer instead of the screen.
      ...(isVisualHarness ? { offscreen: { deviceScaleFactor: 1 } } : {}),
      preload: path.resolve(process.env.BUNDLE_LOCATION, 'bridge.cjs'),
      backgroundThrottling: false, // Allows repaint when window is hidden
      contextIsolation: true,
      webviewTag: false,
      sandbox: true,
      defaultEncoding: 'utf-8',
      nodeIntegration: false,
      scrollBounce: true,
      navigateOnDragDrop: false,
      disableBlinkFeatures: 'Auxclick'
    }
  })

  if (isVisualHarness) {
    // An offscreen window still gets a native window when shown; keep it invisible and click-through.
    browserWindow.setOpacity(0)
    browserWindow.setIgnoreMouseEvents(true)
  }

  if (name === 'tray') {
    registerTray(browserWindow.webContents, 'main-tray', 'tray')
  } else if (name === 'side-tray') {
    registerTray(browserWindow.webContents, 'side-tray', 'side-tray')
  }

  browserWindow.webContents.once('did-finish-load', () => {
    log.info(`Created ${name} renderer process, pid:`, browserWindow.webContents.getOSProcessId())
  })
  browserWindow.webContents.on('will-navigate', (e) => e.preventDefault()) // Prevent navigation
  browserWindow.webContents.on('will-attach-webview', (e) => e.preventDefault()) // Prevent attaching <webview>
  browserWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' })) // Prevent new windows

  return browserWindow
}

const externalWhitelist = [
  'https://newframe.sh',
  // Browser extension/social links hidden until replacements exist:
  // 'https://chrome.google.com/webstore/detail/frame-alpha/ldcoohedfbjoobcadoglnnmmfbdlmmhf',
  // 'https://addons.mozilla.org/en-US/firefox/addon/newframe-extension',
  'https://github.com/wardenjakx/newframe/issues/new',
  'https://github.com/wardenjakx/newframe/blob/main/apps/newframe/LICENSE',
  'https://shop.ledger.com/pages/ledger-nano-x?r=1fb484cde64f',
  'https://shop.trezor.io/?offer_id=10&aff_id=3270',
  // 'https://discord.gg/UH7NGqY',
  // 'https://feedback.newframe.sh',
  'https://opensea.io',
  'https://app.safe.global'
]

const isValidReleasePage = (url: string) =>
  url.startsWith('https://github.com/wardenjakx/newframe/releases/tag/')
const isWhitelistedHost = (url: string) =>
  externalWhitelist.some((entry) => url === entry || url.startsWith(entry + '/'))

export function openExternal(url = '') {
  if (isWhitelistedHost(url) || isValidReleasePage(url)) {
    shell.openExternal(url).catch((error: unknown) => log.error('Could not open external URL', error))
  }
}

export function createBlockExplorerOpener(
  canonicalStore: { getState(): CanonicalStore },
  open: (url: string) => unknown = (url) => shell.openExternal(url)
) {
  return ({ id, type }: ChainId, hash?: string, account?: string) => {
    // remove trailing slashes from the base url
    const explorer = (canonicalStore.getState().main.chains[type][id]?.explorer || '').replace(/\/+$/, '')

    try {
      if (!['http:', 'https:'].includes(new URL(explorer).protocol)) {
        return
      }
    } catch {
      return
    }

    if (explorer) {
      if (hash) {
        const hashPath = hash && `/tx/${hash}`
        open(`${explorer}${hashPath}`)
      } else if (account) {
        const accountPath = account && `/address/${account}`
        open(`${explorer}${accountPath}`)
      } else {
        open(`${explorer}`)
      }
    }
  }
}
