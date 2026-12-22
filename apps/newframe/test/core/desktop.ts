import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * A virtual Electron: the desktop framework is outside the core, so it is what a boundary test replaces.
 * It keeps the behaviour the core relies on (IPC, window identity, the profile directory, the system lock)
 * and ignores appearance (placement, menus, icons), which the visual harness checks.
 */

type InvokeHandler = (event: unknown, ...args: unknown[]) => unknown
type Remote = (request: Request) => Response | Promise<Response>

const noop = () => {}
const display = { bounds: { x: 0, y: 0, width: 1440, height: 900 } }
const workArea = { ...display, workArea: display.bounds, workAreaSize: display.bounds, scaleFactor: 1 }

const userData = mkdtempSync(path.join(tmpdir(), 'newframe-core-'))
process.once('exit', () => rmSync(userData, { recursive: true, force: true }))

const handlers = new Map<string, InvokeHandler>()
const windows: BrowserWindow[] = []
const remotes = new Map<string, Remote>()
const refused: string[] = []
const opened: string[] = []
const errorsShown: string[][] = []
let nextContentsId = 1

type MediaDetails = { mediaType: string; mediaTypes: string[]; requestingUrl: string; isMainFrame: boolean }
type MediaCheck = (contents: unknown, permission: string, origin: string, details: MediaDetails) => boolean
type MediaRequest = (
  contents: unknown,
  permission: string,
  answer: (allowed: boolean) => void,
  details: MediaDetails
) => void
// Electron allows everything until the app installs its own handlers. Every window shares this session.
let checkPermission: MediaCheck = () => true
let requestPermission: MediaRequest = (_contents, _permission, answer) => answer(true)
const session = {
  setPermissionCheckHandler: (handler: MediaCheck) => {
    checkPermission = handler
  },
  setPermissionRequestHandler: (handler: MediaRequest) => {
    requestPermission = handler
  }
}

class WebContents extends EventEmitter {
  readonly id = nextContentsId++
  mainFrame: { url: string; parent: unknown } = { url: '', parent: null }
  readonly sent: Array<{ channel: string; message: unknown }> = []
  readonly session = session
  private destroyed = false

  send(channel: string, message: unknown) {
    // Electron structured-clones messages, so a tray can never share a reference with the core.
    this.sent.push({ channel, message: structuredClone(message) })
    this.emit('sent')
  }
  navigate(url: string) {
    this.mainFrame = { url, parent: null }
  }
  isDestroyed() {
    return this.destroyed
  }
  destroy() {
    this.destroyed = true
    this.emit('destroyed')
  }
  getOSProcessId() {
    return process.pid
  }
  setWindowOpenHandler() {}
  openDevTools() {}
  reload() {}
}

class BrowserWindow extends EventEmitter {
  readonly webContents = new WebContents()
  private visible = false

  constructor() {
    super()
    windows.push(this)
    app.emit('web-contents-created', {}, this.webContents)
  }
  static fromWebContents(contents: unknown) {
    return windows.find((window) => window.webContents === contents) ?? null
  }
  loadURL(url: string) {
    this.webContents.navigate(url)
    queueMicrotask(() => {
      this.webContents.emit('did-finish-load')
      this.emit('ready-to-show')
    })
    return Promise.resolve()
  }
  isVisible() {
    return this.visible
  }
  show() {
    this.visible = true
  }
  showInactive() {
    this.visible = true
  }
  hide() {
    this.visible = false
  }
  isDestroyed() {
    return this.webContents.isDestroyed()
  }
  close() {
    this.destroy()
  }
  destroy() {
    this.webContents.destroy()
    this.emit('closed')
  }
  getBounds() {
    return display.bounds
  }
  focus() {}
  setAlwaysOnTop() {}
  setIgnoreMouseEvents() {}
  setMaximumSize() {}
  setMinimumSize() {}
  setMovable() {}
  setOpacity() {}
  setPosition() {}
  setResizable() {}
  setSize() {}
  setVisibleOnAllWorkspaces() {}
}

const app = Object.assign(new EventEmitter(), {
  commandLine: { appendSwitch: noop },
  exit: noop,
  getLoginItemSettings: () => ({ wasOpenedAtLogin: false }),
  getName: () => 'Newframe',
  getPath: () => userData,
  getVersion: () => '0.0.0',
  quit() {
    app.emit('quit-requested')
  },
  relaunch: noop,
  requestSingleInstanceLock: () => true,
  setLoginItemSettings: noop,
  whenReady: () => Promise.resolve()
})

const powerMonitor = new EventEmitter()

/** Replaces the `electron` module. */
export const electron = {
  app,
  BrowserWindow,
  clipboard: { writeText: noop },
  dialog: {
    showErrorBox: (...text: string[]) => errorsShown.push(text),
    showMessageBoxSync: () => 0,
    showOpenDialog: noop
  },
  globalShortcut: { register: noop, unregister: noop },
  ipcMain: {
    handle: (channel: string, handler: InvokeHandler) => handlers.set(channel, handler),
    on: noop,
    removeHandler: (channel: string) => handlers.delete(channel)
  },
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: noop },
  net: {
    async fetch(input: string | Request, init?: RequestInit) {
      const request = new Request(input, init)
      const { hostname } = new URL(request.url)
      const remote = remotes.get(hostname)
      if (!remote) {
        refused.push(request.url)
        throw new TypeError(`No virtual service answers ${hostname}`)
      }
      return remote(request)
    }
  },
  Notification: class {
    show() {}
  },
  powerMonitor,
  protocol: { handle: noop },
  safeStorage: { isEncryptionAvailable: () => false },
  screen: Object.assign(new EventEmitter(), {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayMatching: () => workArea,
    getDisplayNearestPoint: () => workArea,
    getPrimaryDisplay: () => workArea
  }),
  session: { defaultSession: { setProxy: () => Promise.resolve() } },
  shell: {
    openExternal: (url: string) => {
      opened.push(url)
      return Promise.resolve()
    }
  },
  systemPreferences: { canPromptTouchID: () => false },
  Tray: class extends EventEmitter {
    setContextMenu() {}
    setTitle() {}
  }
}

/** What a test can do to, and see of, the computer around the core. */
export const desktop = {
  userData,
  windows,
  powerMonitor,
  /** Internet requests that reached no virtual service. */
  refused,
  app,
  errorsShown,
  /** Links handed to the human's browser. */
  opened,
  /** Answers every internet request to a host, as the remote service there would. */
  serve: (hostname: string, remote: Remote) => remotes.set(hostname, remote),
  /** Whether Electron would give a page the camera or microphone, by both of the ways a page can ask. */
  mayUse(
    this: void,
    contents: WebContents,
    media: string,
    page: { url?: string; isMainFrame?: boolean } = {}
  ) {
    const { url = contents.mainFrame.url, isMainFrame = true } = page
    const details = { mediaType: media, mediaTypes: [media], requestingUrl: url, isMainFrame }
    const answers = [checkPermission(contents, 'media', '', details)]
    requestPermission(contents, 'media', (allowed) => answers.push(allowed), details)
    return answers
  },
  trayUrl: (name: string) => pathToFileURL(path.join(process.env.BUNDLE_LOCATION, `${name}.html`)).href,
  /** Delivers an IPC call the way Electron does, with the sender's identity attached by the framework. */
  async invoke(contents: WebContents, channel: string, input?: unknown, senderFrame = contents.mainFrame) {
    const handler = handlers.get(channel)
    if (!handler) {
      throw new Error(`No IPC handler for ${channel}`)
    }
    return structuredClone(await handler({ sender: contents, senderFrame }, structuredClone(input)))
  }
}

export type { WebContents }
export { BrowserWindow }
