// The dev loop's hold on the desktop dev app, for `bun run mobile desktop …` and `stage` (harness/mobile/cli.ts).
// Playwright owns the app's DevTools connection, so a second client cannot attach; this answers for it, on the tray.
// Every route is under /<token>, the run's random token (in the loop file):
//   POST /shot  {file}            a screenshot of the tray
//   GET  /aria                     its ARIA snapshot
//   POST /click {role, name}       press a control by its role and name
//   POST /fill  {label, text}      type into a field by its label
//   POST /stage {name}             run a phone stage on both apps as they are
import { createServer, type Server } from 'node:http'

import type { ElectronApplication, Page } from 'playwright-core'

import type { HarnessService } from '../newframe/core/service.ts'

type Command = { file?: string; role?: string; name?: string; label?: string; text?: string }

export class DesktopControl implements HarnessService<string> {
  readonly name = 'desktop control'
  private server?: Server
  private readonly desktop: () => { app: ElectronApplication; tray: Page }
  private readonly token: string
  private readonly stage: (name: string) => Promise<string>

  /** `desktop` is read on every command: the app is launched again when its source changes. */
  constructor(
    desktop: () => { app: ElectronApplication; tray: Page },
    token: string,
    stage: (name: string) => Promise<string>
  ) {
    this.desktop = desktop
    this.token = token
    this.stage = stage
  }

  private async answer(route: string, command: Command) {
    if (route === '/stage') {
      return this.stage(command.name ?? '')
    }
    const { app, tray } = this.desktop()
    if (route === '/aria') {
      return tray.locator('body').ariaSnapshot()
    }
    if (route === '/shot' && command.file) {
      await tray.screenshot({ path: command.file })
      return command.file
    }
    // A person acting on the tray has it in front: it is focused first, so what hides in the background shows.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.isVisible())
        ?.focus()
    )
    if (route === '/click' && command.role && command.name) {
      await tray
        .getByRole(command.role as Parameters<Page['getByRole']>[0], { name: command.name, exact: true })
        .click({ timeout: 10_000 })
      return 'clicked'
    }
    if (route === '/fill' && command.label) {
      await tray.getByLabel(command.label, { exact: true }).fill(command.text ?? '', { timeout: 10_000 })
      return 'filled'
    }
    throw new Error(`Unknown desktop command ${route} ${JSON.stringify(command)}`)
  }

  async start() {
    this.server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => {
        const fail = (status: number, message: string) => response.writeHead(status).end(message)
        const url = new URL(request.url ?? '/', 'http://control')
        if (!url.pathname.startsWith(`/${this.token}/`)) {
          fail(404, '')
          return
        }
        let command: Command
        try {
          command = body ? (JSON.parse(body) as Command) : {}
        } catch {
          fail(400, 'The body is not JSON')
          return
        }
        this.answer(url.pathname.slice(this.token.length + 1), command).then(
          (text) => response.writeHead(200, { 'content-type': 'text/plain' }).end(text),
          (error: unknown) => fail(400, error instanceof Error ? error.message : String(error))
        )
      })
    })
    const server = this.server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/${this.token}`
  }

  async stop() {
    await new Promise((resolve) => this.server?.close(resolve) ?? resolve(undefined))
  }
}
