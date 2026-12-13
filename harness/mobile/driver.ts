import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import type { HarnessService } from '../newframe/core/service.ts'

const run = promisify(execFile)
export const agentDevice = path.resolve(import.meta.dirname, '../node_modules/.bin/agent-device')

export const APP_ID = 'sh.newframe.mobile.harness'

/** Commands that change nothing when repeated, so one that timed out can go out again. */
const REPEATABLE = new Set(['open', 'settings', 'screenshot', 'snapshot', 'wait', 'close', 'clipboard'])
/** Commands that only read the phone: the last snapshot still shows the screen after them. */
const READS = new Set(['snapshot', 'screenshot'])

/** Launch arguments as agent-device's `open` takes them: `-name value`, which the app reads as user defaults. */
export const launchArgs = (values: Record<string, string>) =>
  Object.entries(values).flatMap(([name, value]) => ['--launch-args', `-${name}`, '--launch-args', value])

/** Drives the app on one Simulator or iPhone with `agent-device`; as a service, its session closes with the run. */
export class MobileDriver implements HarnessService<void> {
  readonly name = 'phone session'
  private steps = 0
  private started?: Promise<void>
  readonly device: string
  readonly outputDir: string
  // One name per checkout: a run killed before it closed its session leaves it to the next run, not in its way.
  readonly session = `newframe-mobile-${createHash('sha256')
    .update(import.meta.dirname)
    .digest('hex')
    .slice(0, 8)}`
  private readonly log: (message: string) => void
  /** On an iPhone: the UI-test runner built and signed for it. A Simulator uses agent-device's own. */
  private readonly phoneRunner?: { xctestrun: string; derivedData: string }
  /** The last snapshot, until a command acts on the phone. */
  private latest?: string

  constructor(
    device: string,
    outputDir: string,
    log: (message: string) => void,
    phoneRunner?: { xctestrun: string; derivedData: string }
  ) {
    this.device = device
    this.outputDir = outputDir
    this.log = log
    this.phoneRunner = phoneRunner
  }

  /** The options every agent-device command for this phone takes, for a person or agent driving it by hand. */
  get options() {
    const runner = this.phoneRunner
      ? [
          '--ios-xctestrun-file',
          this.phoneRunner.xctestrun,
          '--ios-xctest-derived-data-path',
          this.phoneRunner.derivedData
        ]
      : []
    return ['--platform', 'ios', '--udid', this.device, '--session', this.session, ...runner]
  }

  get isPhone() {
    return this.phoneRunner !== undefined
  }

  /**
   * One agent-device command. On a busy computer its daemon gives up after 90 s: a command it says it never sent, or
   * one safe to repeat, goes out again, up to three times. A press or a fill that may have landed is not repeated.
   */
  async command(...args: string[]): Promise<string> {
    if (!READS.has(args[0])) {
      this.latest = undefined
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        const { stdout } = await run(agentDevice, [...args, ...this.options], {
          maxBuffer: 16 * 1024 * 1024,
          timeout: 180_000
        })
        return stdout
      } catch (error) {
        const stderr = String((error as { stderr?: string }).stderr)
        const repeatable =
          stderr.includes('Not dispatched') ||
          (REPEATABLE.has(args[0]) && stderr.includes('Daemon request timed out'))
        if (attempt === 3 || !repeatable) {
          throw error
        }
        this.log(`agent-device did not send ${args[0]}; sending it again`)
      }
    }
  }

  /** On an iPhone, tells the person watching this terminal what to do on the phone now (Face ID). */
  tell(message: string) {
    if (this.isPhone) {
      this.log(`>>> ${message}`)
    }
  }

  /**
   * Uninstalls and installs, so every run starts from an empty app. A Simulator's through simctl, which has no
   * deadline: agent-device gives xcrun 20 s, too short on a busy computer.
   */
  async reinstall(appPath: string) {
    if (this.isPhone) {
      return this.command('reinstall', APP_ID, appPath)
    }
    await run('xcrun', ['simctl', 'uninstall', this.device, APP_ID])
    await run('xcrun', ['simctl', 'install', this.device, appPath])
    return ''
  }

  /**
   * Starts agent-device's UI-test runner up front, with the time a busy computer needs, so the first tap does not pay
   * for it; a Simulator gets Face ID enrolled, as a phone that pays with Face ID has it.
   */
  start() {
    this.started ??= this.prepare()
    return this.started
  }

  private async prepare() {
    const prepare = () =>
      run(agentDevice, ['prepare', 'ios-runner', '--timeout', '600000', ...this.options], {
        timeout: 660_000
      })
    // The runner's build is shared by every agent-device on this computer; one caught mid-rebuild is tried again.
    await prepare().catch(prepare)
    if (!this.isPhone) {
      await this.command('settings', 'faceid', 'enroll')
    }
  }

  /**
   * Closes the session once, whoever asks first: the run's services, or the run itself when it failed before the phone
   * was registered with them. A session that never started has nothing to close.
   */
  async stop() {
    const started = this.started
    this.started = undefined
    if (
      started &&
      (await started.then(
        () => true,
        () => false
      ))
    ) {
      await this.command('close')
    }
  }

  /**
   * Relaunches the app with launch arguments, which the harness build reads as user defaults. Without agent-device's
   * wait for a first screen: every caller waits for the screen it needs.
   */
  launch(launchArguments: Record<string, string>) {
    return this.command(
      'open',
      APP_ID,
      '--relaunch',
      '--no-post-gesture-stabilization',
      ...launchArgs(launchArguments)
    )
  }

  async snapshot() {
    this.latest = await this.command('snapshot')
    return this.latest
  }

  /** Waits for text on screen (or a snapshot that passes a check) and returns the snapshot that showed it. */
  async waitForText(pattern: RegExp | ((snapshot: string) => boolean), timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs
    let snapshot = ''
    while (Date.now() < deadline) {
      snapshot = await this.snapshot()
      if (typeof pattern === 'function' ? pattern(snapshot) : pattern.test(snapshot)) {
        return snapshot
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error(`Timed out waiting for ${pattern} on screen. Last snapshot:\n${snapshot}`)
  }

  /**
   * Never a bare label: a testID, or a button by its role and label. A label alone can match a second element that
   * happens to carry the same words.
   */
  private selector = (target: string) => (target.startsWith('id=') ? target : `role=button label="${target}"`)

  /**
   * Waits for the target to be on screen and the screen to stop changing, then acts, in one agent-device request. A
   * press that lands while a screen is re-rendering (a payment finishing and its balances refreshing) can be lost, so
   * no tap goes out before that.
   */
  private settledOn(target: string, ...actions: Array<{ command: string; input: Record<string, unknown> }>) {
    const steps = [
      { command: 'wait', input: { selector: this.selector(target), timeoutMs: 20_000 } },
      { command: 'wait', input: { stable: true, quietMs: 300, timeoutMs: 10_000 } },
      ...actions
    ]
    return this.command('batch', '--on-error', 'stop', '--steps', JSON.stringify(steps))
  }

  /**
   * A press, not settled: what follows waits for what it needs, and the next tap for a settled screen. agent-device's
   * own settle holds every press that replaces the screen for at least 1.5 s, a second wait for the same quiet.
   */
  private press(selector: string) {
    return this.command('press', selector)
  }

  /** Taps by accessibility label, or by `id=` for a testID, once the target is present and the screen settled. */
  tap(target: string) {
    return this.settledOn(target, { command: 'press', input: { selector: this.selector(target) } })
  }

  /** Taps a list row by its title: a row's label reads its title, then its details (`Savings, Can send, $2,908.30`). */
  async tapRow(title: string) {
    // By its whole label, read once no row still loads its value: a row's label changes as its value loads.
    const row = new RegExp(`\\[button\\] "(${title}(?:, [^"]*)?)"`)
    for (let attempt = 1; ; attempt += 1) {
      const loaded = await this.waitForText(
        (snapshot) => row.test(snapshot) && !snapshot.includes('Loading…')
      )
      const label = row.exec(loaded)?.[1] ?? title
      try {
        return await this.tap(label)
      } catch (error) {
        if (attempt === 3) {
          throw error
        }
      }
    }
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
  fill(target: `id=${string}`, text: string) {
    return this.settledOn(target, { command: 'fill', input: { selector: target, text } })
  }

  /**
   * Ends typing with the keyboard's return key, when a keyboard is up: agent-device cannot dismiss every keyboard,
   * and one can hide Save.
   */
  async endEditing() {
    if ((await this.snapshot()).includes('[key] "return"')) {
      await this.press('role=key label="return"')
    }
  }

  /** The back swipe, as a person makes it. Returns whether anything changed: with nothing behind, it changes nothing. */
  async back() {
    try {
      await this.command('back')
      return true
    } catch (error) {
      if (String((error as { stderr?: string }).stderr).includes('changed nothing')) {
        return false
      }
      throw error
    }
  }

  /** Presses a button on a system prompt that is up: no wait for a quiet screen, which one never reads as. */
  answer(button: string) {
    return this.press(this.selector(button))
  }

  /** Answers a system alert, such as the camera permission, when one is up. */
  async acceptAlert() {
    await this.command('alert', 'accept').catch(() => undefined)
  }

  /** Types an amount on the keypad: the keypad is settled once, then its keys pressed in turn. */
  async keypad(amount: string) {
    if (amount) {
      const keys = amount
        .split('')
        .map((key) => ({ command: 'press', input: { selector: this.selector(key) } }))
      await this.settledOn(amount[0], ...keys)
    }
  }

  /** Saves `phone-NN-name.png` and `phone-NN-name.txt` (the accessibility snapshot) for the current screen. */
  async step(name: string) {
    this.steps += 1
    await fsp.mkdir(this.outputDir, { recursive: true })
    const base = path.join(this.outputDir, `phone-${String(this.steps).padStart(2, '0')}-${name}`)
    // Only a Simulator takes a pixel density; an iPhone captures at its own.
    await this.command('screenshot', `${base}.png`, ...(this.isPhone ? [] : ['--pixel-density', '3']))
    // The snapshot a wait just read, when nothing has acted on the phone since.
    await fsp.writeFile(`${base}.txt`, this.latest ?? (await this.snapshot()))
    this.log(`step ${path.basename(base)}`)
    return base
  }
}
