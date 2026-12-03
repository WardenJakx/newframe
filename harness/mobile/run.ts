// The mobile harness: the real iPhone app on a Simulator or an iPhone, against the desktop harness's Anvil,
// contracts and local Flash stand-in.
//   bun run visual:harness:mobile -- --device <udid> [--no-build] [--host <address the iPhone reaches>]
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { freePort } from '../newframe/core/utils.ts'

const { values } = parseArgs({
  options: {
    device: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    host: { type: 'string' },
    stage: { type: 'string', multiple: true }
  }
})
const device = values.device ?? process.env.NEWFRAME_MOBILE_DEVICE
if (!device) {
  throw new Error(
    'Pass --device <udid> or set NEWFRAME_MOBILE_DEVICE: the Simulator or iPhone the harness drives'
  )
}
const isSimulator = execFileSync('xcrun', ['simctl', 'list', 'devices'], { encoding: 'utf8' }).includes(
  device
)

/**
 * The Mac's end of the USB cable's own network (the CoreDevice tunnel: an `fd…::2` address on a `utun` interface).
 * An iPhone reaches it with no local-network prompt; the Wi-Fi address raises one.
 */
function cableAddress() {
  const candidates = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    name.startsWith('utun')
      ? (addresses ?? []).filter(
          (address) =>
            address.family === 'IPv6' &&
            /^fd[0-9a-f]{2}:.*::2$/.test(address.address) &&
            address.cidr?.endsWith('/64')
        )
      : []
  )
  if (candidates.length !== 1) {
    throw new Error(`Found ${candidates.length} cable addresses; pass --host <address the iPhone reaches>`)
  }
  return candidates[0].address
}

const host = isSimulator ? '127.0.0.1' : (values.host ?? cableAddress())
const urlHost = host.includes(':') ? `[${host}]` : host
// Free ports before the shared config loads, as the desktop harness does, so runs never collide.
const anvilPort = await freePort()
process.env.NEWFRAME_HARNESS_ANVIL_HOST = host
process.env.NEWFRAME_HARNESS_ANVIL_PORT = String(anvilPort)
process.env.NEWFRAME_HARNESS_ANVIL_RPC_URL = `http://${urlHost}:${anvilPort}`
process.env.FLASH_LOCAL_TRADE_HOST = host
process.env.FLASH_LOCAL_TRADE_PORT = String(await freePort())

const { anvilRpcUrl, contractsDir, localTradeServiceUrl, rootDir } =
  await import('../newframe/core/config.ts')
const { HarnessRuntime, installSignalHandlers } = await import('../newframe/core/service.ts')
const { createAnvilService } = await import('../newframe/services/anvil.ts')
const { createSeedAnvilService } = await import('../newframe/services/contracts.ts')
const { createLocalTradeService } = await import('../newframe/services/local-trade.ts')
const { MobileDriver } = await import('./driver.ts')
const { fundPayer } = await import('./fixtures.ts')
const { mobileStages } = await import('./stages/stages.ts')

const outputDir =
  process.env.NEWFRAME_HARNESS_OUTPUT_DIR ?? mkdtempSync(path.join(tmpdir(), 'newframe-mobile-harness-'))
await fsp.mkdir(outputDir, { recursive: true })
const log = (message: string) => console.log(`[mobile-harness] ${message}`)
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
const stages = values.stage
  ? mobileStages.filter((stage) => values.stage?.includes(stage.name))
  : mobileStages

const summary: Record<string, unknown> & { stages: Array<Record<string, unknown>> } = {
  device,
  target,
  host,
  startedAt: new Date().toISOString(),
  stages: [],
  ok: false
}
const services = new HarnessRuntime(log)
const removeSignalHandlers = installSignalHandlers(services)
const driver = new MobileDriver(device, outputDir, log)
try {
  // An old .app would test an old bundle: rebuild unless told not to (about 40 s when warm).
  if (!values['no-build']) {
    log(`build ${target}`)
    const started = Date.now()
    if (spawnSync('bun', ['./scripts/build.ts', target], { cwd: appDir, stdio: 'inherit' }).status !== 0) {
      throw new Error(`The ${target} build failed`)
    }
    summary.buildMs = Date.now() - started
  }

  await services.start(createAnvilService())
  const seed = await services.start(createSeedAnvilService())
  await services.watch(seed.completed)
  await services.watch(services.start(createLocalTradeService()))
  await fundPayer(anvilRpcUrl, contractsDir)

  // Uninstall and install: every run starts from an empty app.
  log(`reinstall ${appPath}`)
  await driver.reinstall(appPath)
  const context = {
    driver,
    anvilRpcUrl,
    flashUrl: `${localTradeServiceUrl}/v1`,
    isSimulator,
    launchArguments: { rpcUrl: anvilRpcUrl, flashUrl: `${localTradeServiceUrl}/v1` },
    outputDir
  }
  for (const stage of stages) {
    const started = Date.now()
    log(`stage ${stage.name}`)
    const result = await services.watch(stage.run(context))
    summary.stages.push({ name: stage.name, ok: true, durationMs: Date.now() - started, result })
  }
  summary.ok = true
} catch (error) {
  summary.error = error instanceof Error ? error.message : String(error)
  await driver.step('failure').catch(() => undefined)
  throw error
} finally {
  removeSignalHandlers()
  await driver.close().catch(() => undefined)
  await services.stop()
  await fsp.writeFile(path.join(outputDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  log(`artifacts: ${outputDir}`)
}
