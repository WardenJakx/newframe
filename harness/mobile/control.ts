// The dev loop's hold on the desktop dev app, for `bun run mobile desktop …` (harness/mobile/cli.ts). Playwright owns
// the app's DevTools connection, so a second client cannot attach; this answers for it, on the tray:
//   POST /shot  {file}            a screenshot, and its ARIA snapshot beside it
//   GET  /aria                     the ARIA snapshot
//   POST /click {role, name}       press a control by its role and name
//   POST /fill  {label, text}      type into a field by its label
import { createServer, type Server } from 'node:http'

import type { Page } from 'playwright-core'

import type { HarnessService } from '../newframe/core/service.ts'

type Command = { file?: string; role?: string; name?: string; label?: string; text?: string }

export class DesktopControl implements HarnessService<string> {
  readonly name = 'desktop control'
  private server?: Server
  private readonly tray: Page

  constructor(tray: Page) {
    this.tray = tray
  }

  private async answer(route: string, command: Command) {
    if (route === '/aria') {
      return this.tray.locator('body').ariaSnapshot()
    }
    if (route === '/shot' && command.file) {
      await this.tray.screenshot({ path: command.file })
      return command.file
    }
    if (route === '/click' && command.role && command.name) {
      await this.tray
        .getByRole(command.role as Parameters<Page['getByRole']>[0], { name: command.name, exact: true })
        .click({ timeout: 10_000 })
      return 'clicked'
    }
    if (route === '/fill' && command.label) {
      await this.tray.getByLabel(command.label, { exact: true }).fill(command.text ?? '', { timeout: 10_000 })
      return 'filled'
    }
    throw new Error(`Unknown desktop command ${route} ${JSON.stringify(command)}`)
  }

  async start() {
    this.server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => {
        const route = new URL(request.url ?? '/', 'http://control').pathname
        this.answer(route, body ? (JSON.parse(body) as Command) : {}).then(
          (text) => response.writeHead(200, { 'content-type': 'text/plain' }).end(text),
          (error: unknown) =>
            response.writeHead(400).end(error instanceof Error ? error.message : String(error))
        )
      })
    })
    const server = this.server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  }

  async stop() {
    await new Promise((resolve) => this.server?.close(resolve) ?? resolve(undefined))
  }
}
