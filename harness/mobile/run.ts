// The mobile harness: the real iPhone app on a Simulator (or an iPhone), against the desktop harness's Anvil,
// contracts and local Flash stand-in.
//   bun run visual:harness:mobile -- --device <udid> [--build]
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { freePort } from '../newframe/core/utils.ts'

const { values } = parseArgs({
  options: { device: { type: 'string' }, build: { type: 'boolean', default: false } }
})
const device = values.device ?? process.env.NEWFRAME_MOBILE_DEVICE
if (!device) {
  throw new Error(
    'Pass --device <udid> or set NEWFRAME_MOBILE_DEVICE: the Simulator or iPhone the harness drives'
  )
}

// Free ports before the shared config loads, as the desktop harness does, so runs never collide.
const anvilPort = await freePort()
process.env.NEWFRAME_HARNESS_ANVIL_PORT = String(anvilPort)
process.env.NEWFRAME_HARNESS_ANVIL_RPC_URL = `http://127.0.0.1:${anvilPort}`
process.env.FLASH_LOCAL_TRADE_PORT = String(await freePort())

const { anvilRpcUrl, harnessAccountAddress, localTradeServiceUrl, rootDir } =
  await import('../newframe/core/config.ts')
const { HarnessRuntime, installSignalHandlers } = await import('../newframe/core/service.ts')
const { createAnvilService } = await import('../newframe/services/anvil.ts')
const { createSeedAnvilService } = await import('../newframe/services/contracts.ts')
const { createLocalTradeService } = await import('../newframe/services/local-trade.ts')
const { MobileDriver } = await import('./driver.ts')
const { mobileStages } = await import('./stages/stages.ts')

const outputDir =
  process.env.NEWFRAME_HARNESS_OUTPUT_DIR ?? mkdtempSync(path.join(tmpdir(), 'newframe-mobile-harness-'))
await fsp.mkdir(outputDir, { recursive: true })
const log = (message: string) => console.log(`[mobile-harness] ${message}`)
const isSimulator = execFileSync('xcrun', ['simctl', 'list', 'devices'], { encoding: 'utf8' }).includes(
  device
)
const target = isSimulator ? 'simulator' : 'device-harness'
const appDir = path.join(rootDir, 'apps/newframe-mobile')
const appPath = path.join(
  appDir,
  'build',
  target,
  'Build/Products',
  isSimulator ? 'Release-iphonesimulator' : 'Release-iphoneos',
  'Newframe.app'
)

const summary: Record<string, unknown> & { stages: Array<Record<string, unknown>> } = {
  device,
  target,
  startedAt: new Date().toISOString(),
  stages: [],
  ok: false
}
const services = new HarnessRuntime(log)
const removeSignalHandlers = installSignalHandlers(services)
try {
  if (values.build || !existsSync(appPath)) {
    log(`build ${target}`)
    const started = Date.now()
    if (spawnSync('bun', ['./scripts/build.ts', target], { cwd: appDir, stdio: 'inherit' }).status !== 0) {
      throw new Error(`The ${target} build failed`)
    }
    summary.buildMs = Date.now() - started
  }

  await services.start(createAnvilService())
  const seed = await services.start(createSeedAnvilService(harnessAccountAddress))
  await services.watch(seed.completed)
  await services.watch(services.start(createLocalTradeService()))

  const driver = new MobileDriver(device, outputDir, log)
  log(`install ${appPath}`)
  await driver.install(appPath)
  const context = {
    driver,
    launchArguments: { rpcUrl: anvilRpcUrl, flashUrl: `${localTradeServiceUrl}/v1` }
  }
  for (const stage of mobileStages) {
    const started = Date.now()
    log(`stage ${stage.name}`)
    const result = await services.watch(stage.run(context))
    summary.stages.push({ name: stage.name, ok: true, durationMs: Date.now() - started, result })
  }
  summary.ok = true
} catch (error) {
  summary.error = error instanceof Error ? error.message : String(error)
  throw error
} finally {
  removeSignalHandlers()
  await services.stop()
  await fsp.writeFile(path.join(outputDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  log(`artifacts: ${outputDir}`)
}
