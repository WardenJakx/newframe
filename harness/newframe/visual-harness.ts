import path from 'node:path'
import process from 'node:process'

import { _electron as electron, type ElectronApplication } from 'playwright-core'

import {
  appDir,
  electronExecutable,
  harnessAccountAddress,
  readHarnessPassword,
  rootDir
} from './core/config.ts'
import { expectSuccessfulExit, ProcessService } from './core/process-service.ts'
import { ensureCommand, runCommand } from './core/process.ts'
import { HarnessRuntime, installSignalHandlers } from './core/service.ts'
import { elapsed } from './core/utils.ts'
import { createAnvilService } from './services/anvil.ts'
import { createSeedAnvilService } from './services/contracts.ts'
import { ElectronApplicationService } from './services/electron.ts'
import { HarnessProfileService } from './services/harness-profile.ts'
import { createLocalSafeService } from './services/local-safe.ts'
import { createLocalTradeService } from './services/local-trade.ts'
import { RabbyEmulatorService, type RabbyEmulator } from './services/rabby-emulator.ts'
import type { SafeSeedManifest } from './services/safe-contracts.ts'
import { XvfbService } from './services/xvfb.ts'
import { AnvilClient } from './visual/anvil-client.ts'
import { NewframeDriver, waitForElectronPage } from './visual/driver.ts'
import { VisualHarnessRuntime } from './visual/runtime.ts'
import type { VisualHarnessContext, VisualSuite } from './visual/types.ts'

const isLinux = process.platform === 'linux'

function buildCommand(name: string, args: string[], cwd: string) {
  // Without the checkout's harness lock held for the run (the phone dev loop), a build takes it while it writes.
  const lock = process.env.NEWFRAME_HARNESS_BUILD_LOCK
  const command = lock ? [path.join(rootDir, 'scripts/with-lock.sh'), lock, ...args] : args
  return new ProcessService({
    name,
    command: command[0],
    args: command.slice(1),
    spawn: {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    },
    exitIsFailure: false
  })
}

async function bootstrap(services: HarnessRuntime, visual: VisualHarnessRuntime) {
  visual.phase('preflight')
  visual.log(`artifacts: ${visual.outputDir}`)
  await visual.prepareOutput()
  electronExecutable()

  const password = readHarnessPassword()
  visual.log(`unlock password configured: ${password.length > 0}`)
  if (!password) {
    visual.fail('Newframe unlock password is not configured')
  }

  await Promise.all([
    ensureCommand('bun'),
    ensureCommand('anvil'),
    ensureCommand('forge'),
    ...(isLinux ? [ensureCommand('Xvfb', ['-help'])] : [])
  ])

  visual.phase('bootstrap build and anvil')
  await services.start(createAnvilService())

  const runBuild = async (script: string) => {
    const startedAt = Date.now()
    const build = await services.start(buildCommand(`newframe ${script}`, ['bun', 'run', script], appDir))
    await expectSuccessfulExit(build, `newframe ${script}`)
    visual.log(`built newframe ${script} (${elapsed(startedAt)})`)
  }
  // Main and renderer builds share their inputs but not their outputs, so they build side by side.
  const build = async () => {
    await runBuild('build:inputs')
    await Promise.all([runBuild('compile:main'), runBuild('bundle:renderer')])
  }

  const seedStartedAt = Date.now()
  const seed = await services.start(createSeedAnvilService(harnessAccountAddress))
  void seed.completed.then(
    () => visual.log(`seeded anvil (${elapsed(seedStartedAt)})`),
    () => undefined
  )
  await services.watch(Promise.all([seed.completed, build()]))

  const safeSeed = await seed.completed
  await services.watch(services.start(createLocalSafeService(safeSeed)))

  visual.phase('local Flash service')
  await services.watch(services.start(createLocalTradeService()))
  const rabby = await services.start(new RabbyEmulatorService(visual.outputDir, safeSeed))
  return { safeSeed, rabby }
}

async function createContext(
  app: ElectronApplication,
  services: HarnessRuntime,
  runtime: VisualHarnessRuntime,
  safeSeed: SafeSeedManifest,
  rabby: RabbyEmulator,
  launch: () => Promise<ElectronApplication>
): Promise<VisualHarnessContext> {
  runtime.phase('wait for tray')
  const tray = await waitForElectronPage(app, 'bundle/tray.html', runtime)

  const anvil = new AnvilClient()
  return {
    anvil,
    safeSeed,
    rabby,
    app,
    driver: new NewframeDriver(app, tray, runtime, anvil),
    runtime,
    services,
    tray,
    async relaunch() {
      const next = await launch()
      const nextTray = await waitForElectronPage(next, 'bundle/tray.html', runtime)
      Object.assign(this, {
        app: next,
        tray: nextTray,
        driver: new NewframeDriver(next, nextTray, runtime, anvil)
      })
    }
  }
}

export async function runVisualHarness<C extends VisualHarnessContext>(suite: VisualSuite<C>) {
  const visual = new VisualHarnessRuntime()
  const services = new HarnessRuntime((message) => visual.log(message))
  const removeSignalHandlers = installSignalHandlers(services, () => visual.writeSummary())
  let app: ElectronApplication | undefined

  try {
    const { safeSeed, rabby } = await bootstrap(services, visual)

    visual.phase('launch electron')
    const profileDirectory = await services.start(new HarnessProfileService())
    const display = isLinux ? await services.watch(services.start(new XvfbService())) : undefined
    let electronService: ElectronApplicationService | undefined
    // The app on the same profile: first at startup, again when a suite rebuilds it (the phone dev loop's watch).
    const launch = async () => {
      await electronService?.stop()
      electronService = new ElectronApplicationService(
        electron,
        profileDirectory,
        visual.uiTimeoutMs,
        display,
        rabby.cameraFile,
        suite.visible
      )
      app = await services.watch(services.start(electronService))
      visual.monitorElectron(app)
      return app
    }
    app = await launch()
    await visual.startTrace(app)

    const context = suite.context(
      await services.watch(createContext(app, services, visual, safeSeed, rabby, launch))
    )
    visual.assertNoUnexpectedPageErrors()
    for (const stage of suite.stages) {
      await services.watch(visual.runStage(context, stage))
    }

    visual.summary.ok = true
    visual.summary.failedStage = null
    await visual.writeSummary()
    visual.log(`done: ${visual.screenshotDir}`)
  } catch (err) {
    visual.summary.ok = false
    visual.summary.failedStage = visual.currentStage
    if (app) {
      await visual.captureElectronFailureArtifacts(app)
    }
    await visual.captureBrowserFailureArtifacts()
    await visual.writeSummary().catch(() => undefined)
    throw err
  } finally {
    removeSignalHandlers()
    visual.phase('teardown')
    await services.stop()
    visual.logTimings()
    await visual.writeSummary().catch(() => undefined)
  }

  if (process.env.NEWFRAME_HARNESS_OPEN_SCREENSHOTS === '1' && visual.summary.screenshots.length > 0) {
    const screenshots = visual.summary.screenshots.map((name) => path.resolve(visual.screenshotDir, name))
    // xdg-open opens one path, so Linux gets the screenshot directory.
    const [command, args] =
      process.platform === 'darwin'
        ? ['open', ['-a', 'Preview', ...screenshots]]
        : ['xdg-open', [visual.screenshotDir]]
    await runCommand('open screenshots', command, args, appDir).catch((err: unknown) =>
      visual.log(`could not open screenshots: ${err instanceof Error ? err.message : String(err)}`)
    )
  }
}
