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
    private readonly log: (message: string) => void,
    /** On an iPhone: the UI-test runner built and signed for it. A Simulator uses agent-device's own. */
    private readonly phoneRunner?: { xctestrun: string; derivedData: string }
  ) {}

  get isPhone() {
    return this.phoneRunner !== undefined
  }

  async command(...args: string[]) {
    const runner = this.phoneRunner
      ? [
          '--ios-xctestrun-file',
          this.phoneRunner.xctestrun,
          '--ios-xctest-derived-data-path',
          this.phoneRunner.derivedData
        ]
      : []
    const { stdout } = await run(
      agentDevice,
      [
        ...args,
        '--platform',
        'ios',
        '--udid',
        this.device,
        '--session',
        `newframe-mobile-${process.pid}`,
        ...runner
      ],
      { maxBuffer: 16 * 1024 * 1024, timeout: 180_000 }
    )
    return stdout
  }

  /** On an iPhone, tells the person watching this terminal what to do on the phone now (Face ID). */
  tell(message: string) {
    if (this.isPhone) {
      this.log(`>>> ${message}`)
    }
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

  /**
   * Never a bare label: a testID, or a button by its role and label. A label alone can match a second element that
   * happens to carry the same words.
   */
  private selector = (target: string) => (target.startsWith('id=') ? target : `role=button label="${target}"`)

  /**
   * Waits for the target to be on screen and the screen to stop changing. A press that lands while a screen is
   * re-rendering (a payment finishing and its balances refreshing) can be lost, so no tap goes out before that.
   */
  private async settledOn(target: string) {
    await this.command('wait', this.selector(target), '20000')
    await this.command('wait', 'stable', '500', '10000')
  }

  /** Taps by accessibility label, or by `id=` for a testID, once the target is present and the screen settled. */
  async tap(target: string) {
    await this.settledOn(target)
    return this.command('press', this.selector(target), '--settle')
  }

  /**
   * Taps something that opens a screen and waits for it. If the screen did not change and the target is still there,
   * the press was lost: it is pressed once more.
   */
  async open(target: string, pattern: RegExp, timeoutMs = 20_000) {
    await this.tap(target)
    try {
      return await this.waitForText(pattern, 5_000)
    } catch {
      this.log(`press on ${target} changed nothing; pressing again`)
      await this.tap(target)
      return this.waitForText(pattern, timeoutMs)
    }
  }

  /** Fills a field by its testID: a field has no button role to narrow a label with. */
  async fill(target: `id=${string}`, text: string) {
    await this.settledOn(target)
    return this.command('fill', this.selector(target), text, '--settle')
  }

  /** Answers a system alert, such as the camera permission, when one is up. */
  async acceptAlert() {
    await this.command('alert', 'accept').catch(() => undefined)
  }

  /** Types an amount on the keypad: the keypad is settled once, then its keys pressed in turn. */
  async keypad(amount: string) {
    if (amount) {
      await this.settledOn(amount[0])
    }
    for (const key of amount) {
      await this.command('press', this.selector(key), '--settle')
    }
  }

  /** Saves `NN-name.png` and `NN-name.txt` (the accessibility snapshot) for the current screen. */
  async step(name: string) {
    this.steps += 1
    const base = path.join(this.outputDir, `${String(this.steps).padStart(2, '0')}-${name}`)
    // Only a Simulator takes a pixel density; an iPhone captures at its own.
    await this.command('screenshot', `${base}.png`, ...(this.isPhone ? [] : ['--pixel-density', '3']))
    await fsp.writeFile(`${base}.txt`, await this.snapshot())
    this.log(`step ${path.basename(base)}`)
    return base
  }
}
