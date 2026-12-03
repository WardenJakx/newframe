import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const agentDevice = path.resolve(import.meta.dirname, '../node_modules/.bin/agent-device')

export const APP_ID = 'sh.newframe.mobile.harness'

/** Drives the app on one Simulator or iPhone with `agent-device`, and keeps a screenshot and snapshot per step. */
export class MobileDriver {
  private steps = 0

  constructor(
    readonly device: string,
    readonly outputDir: string,
    private readonly log: (message: string) => void
  ) {}

  async command(...args: string[]) {
    const { stdout } = await run(
      agentDevice,
      [...args, '--platform', 'ios', '--udid', this.device, '--session', `newframe-mobile-${process.pid}`],
      { maxBuffer: 16 * 1024 * 1024, timeout: 180_000 }
    )
    return stdout
  }

  /** Uninstalls and installs, so every run starts from an empty app. */
  reinstall(appPath: string) {
    return this.command('reinstall', APP_ID, appPath)
  }

  close() {
    return this.command('close')
  }

  /** Relaunches the app with launch arguments, which the harness build reads as user defaults. */
  launch(launchArguments: Record<string, string>) {
    return this.command(
      'open',
      APP_ID,
      '--relaunch',
      ...Object.entries(launchArguments).flatMap(([name, value]) => [
        '--launch-args',
        `-${name}`,
        '--launch-args',
        value
      ])
    )
  }

  snapshot() {
    return this.command('snapshot')
  }

  /** Waits for text on screen and returns the snapshot that showed it. */
  async waitForText(pattern: RegExp, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs
    let snapshot = ''
    while (Date.now() < deadline) {
      snapshot = await this.snapshot()
      if (pattern.test(snapshot)) {
        return snapshot
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`Timed out waiting for ${pattern} on screen. Last snapshot:\n${snapshot}`)
  }

  /** Taps by accessibility label, or by `id=` for a testID. */
  tap(target: string) {
    return this.command('press', target.startsWith('id=') ? target : `label="${target}"`, '--settle')
  }

  fill(target: string, text: string) {
    return this.command('fill', target.startsWith('id=') ? target : `label="${target}"`, text, '--settle')
  }

  /** Answers a system alert, such as the camera permission, when one is up. */
  async acceptAlert() {
    await this.command('alert', 'accept').catch(() => undefined)
  }

  /** Types an amount on the keypad. */
  async keypad(amount: string) {
    for (const key of amount) {
      await this.tap(key)
    }
  }

  /** Saves `NN-name.png` and `NN-name.txt` (the accessibility snapshot) for the current screen. */
  async step(name: string) {
    this.steps += 1
    const base = path.join(this.outputDir, `${String(this.steps).padStart(2, '0')}-${name}`)
    await this.command('screenshot', `${base}.png`, '--pixel-density', '3')
    await fsp.writeFile(`${base}.txt`, await this.snapshot())
    this.log(`step ${path.basename(base)}`)
    return base
  }
}
