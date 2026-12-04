// The phone's camera, virtualized: a harness build given `-scanFeed <url>` reads codes from here instead of its
// camera (apps/newframe-mobile/src/ui/Scanner.tsx). What it reads is whatever the desktop app's windows show, decoded
// from their rendered pixels, or a code the harness holds up.
// Every route is under /<token>, the run's random token (in the loop file):
//   GET  /frame    the code in view now (text), or 204: the phone reads it ten times a second
//   POST /show     hold up codes (one per line; several play as a moving code, a frame every 100 ms)
//   DELETE /show   put them down: the camera sees the desktop again
//   GET  /status   what the camera sees, as JSON
//   GET  /screen   the code in view, redrawn on this computer's screen for a real phone's camera
import { createServer, type Server } from 'node:http'

import type { Page } from 'playwright-core'
import { PNG } from 'pngjs'
import { decodeQR } from 'qr/decode.js'
import QRCode from 'qrcode'

import type { HarnessService } from '../newframe/core/service.ts'
import { sleep } from '../newframe/core/utils.ts'

// A frame read longer ago than this is off the screen; the camera stops looking once the phone stops asking.
const FRAME_FRESH_MS = 600
const LOOKING_MS = 2_000
const MOVING_CODE_MS = 100

/** Decodes the QR code in a screenshot, or returns undefined when there is none. */
export function readQr(png: Buffer) {
  try {
    const image = PNG.sync.read(png)
    return decodeQR({ width: image.width, height: image.height, data: image.data }) || undefined
  } catch {
    return undefined
  }
}

export class CameraBridge implements HarnessService<string> {
  readonly name = 'phone camera bridge'
  private server?: Server
  private held: string[] = []
  private seen?: { text: string; at: number; window: string }
  private framesRead = 0
  private lookedAt = 0
  private running = false
  private capture?: Promise<void>
  private readonly host: string
  private readonly port: number
  /** The desktop app's windows. */
  private readonly windows: () => Page[]
  private readonly token: string

  constructor(host: string, port: number, token: string, windows: () => Page[]) {
    this.host = host
    this.port = port
    this.token = token
    this.windows = windows
  }

  /** Holds codes up to the camera until `putDown`. */
  show(frames: string[]) {
    this.held = frames.filter(Boolean)
  }

  putDown() {
    this.held = []
  }

  /** The code in view now: a held code, else what the desktop showed in the last moments. */
  frame() {
    if (this.held.length > 0) {
      return this.held[Math.floor(Date.now() / MOVING_CODE_MS) % this.held.length]
    }
    return this.seen && Date.now() - this.seen.at < FRAME_FRESH_MS ? this.seen.text : undefined
  }

  status() {
    return {
      source: this.held.length > 0 ? 'held' : 'desktop',
      held: this.held.length,
      looking: Date.now() - this.lookedAt < LOOKING_MS,
      framesRead: this.framesRead,
      lastFrame: this.seen && {
        text: `${this.seen.text.slice(0, 32)}…`,
        window: this.seen.window,
        ageMs: Date.now() - this.seen.at
      }
    }
  }

  /** Looks at the desktop until it shows a code, for up to `tries` looks; the code, if any. */
  async waitForDesktop(tries = 20) {
    for (let attempt = 0; attempt < tries; attempt += 1) {
      const text = await this.readDesktop()
      if (text) {
        return text
      }
      await sleep(250)
    }
    return undefined
  }

  /** One look at every desktop window: the code the last of them with one shows, if any. */
  async readDesktop() {
    for (const page of this.windows()) {
      const shot = await page.screenshot({ timeout: 2_000 }).catch(() => undefined)
      const text = shot && readQr(shot)
      if (text) {
        this.framesRead += 1
        this.seen = { text, at: Date.now(), window: page.url().split('/').pop() ?? '' }
      }
    }
    return this.seen && Date.now() - this.seen.at < FRAME_FRESH_MS ? this.seen.text : undefined
  }

  /** Looks at the desktop again and again while the phone is looking and no code is held up. */
  private async look() {
    while (this.running) {
      if (this.held.length > 0 || Date.now() - this.lookedAt > LOOKING_MS) {
        await sleep(50)
        continue
      }
      await this.readDesktop()
      await sleep(10)
    }
  }

  private answer(route: string, method: string, body: string): [status: number, type: string, text: string] {
    const json = (): [number, string, string] => [200, 'application/json', JSON.stringify(this.status())]
    if (route === '/frame' && method === 'GET') {
      this.lookedAt = Date.now()
      const frame = this.frame()
      return [frame ? 200 : 204, 'text/plain', frame ?? '']
    }
    if (route === '/show' && method === 'POST') {
      this.show(body.split('\n').map((line) => line.trim()))
      return json()
    }
    if (route === '/show' && method === 'DELETE') {
      this.putDown()
      return json()
    }
    if (route === '/status') {
      return json()
    }
    if (route === '/screen') {
      return [
        200,
        'text/html',
        `<!doctype html><body style="background:#fff;display:grid;place-items:center;height:100vh;margin:0"><img id="q" width="600"><script>setInterval(()=>{q.src='frame.svg?'+Date.now()},${MOVING_CODE_MS})</script>`
      ]
    }
    return [404, 'text/plain', '']
  }

  /** The code in view drawn again, for a real phone's camera. Only a UR code is upper-cased (its QR alphanumeric mode). */
  private async svg() {
    this.lookedAt = Date.now()
    const frame = this.frame()
    return frame
      ? QRCode.toString(/^ur:/i.test(frame) ? frame.toUpperCase() : frame, {
          type: 'svg',
          errorCorrectionLevel: 'L'
        })
      : undefined
  }

  async start() {
    this.server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://bridge')
      // Every route sits under the run's token: nothing else on this computer or its network can feed the phone.
      if (!url.pathname.startsWith(`/${this.token}/`)) {
        response.writeHead(404).end()
        return
      }
      const route = url.pathname.slice(this.token.length + 1)
      if (route === '/frame.svg') {
        this.svg().then(
          (svg) =>
            svg
              ? response
                  .writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' })
                  .end(svg)
              : response.writeHead(204).end(),
          () => response.writeHead(500).end()
        )
        return
      }
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => {
        const [status, type, text] = this.answer(route, request.method ?? 'GET', body)
        response.writeHead(status, { 'content-type': type }).end(text)
      })
    })
    const server = this.server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.port, this.host, resolve)
    })
    this.running = true
    this.capture = this.look()
    const host = this.host.includes(':') ? `[${this.host}]` : this.host
    return `http://${host}:${this.port}/${this.token}`
  }

  async stop() {
    this.running = false
    await this.capture
    await new Promise((resolve) => this.server?.close(resolve) ?? resolve(undefined))
  }
}
