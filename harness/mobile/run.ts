// The mobile harness: the real iPhone app on a Simulator or an iPhone, against the desktop harness's Anvil,
// contracts and local Flash stand-in.
//   bun run visual:harness:mobile -- --device <udid> [--no-build] [--host <address the iPhone reaches>] [--inject-scan]
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync } from 'node:fs'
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
    stage: { type: 'string', multiple: true },
    // On an iPhone: import from the code handed in at launch rather than the camera, so no one holds the phone up.
    'inject-scan': { type: 'boolean', default: false }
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

/**
 * Where the phone reaches the services. A Simulator shares the Mac's loopback. An iPhone reaches the cable address,
 * but the Mac cannot reach its own end of the cable: there the services listen on every address and the Mac's own
 * calls go to [::1].
 */
const host = isSimulator ? '127.0.0.1' : (values.host ?? cableAddress())
const urlHost = host.includes(':') ? `[${host}]` : host
const macHost = isSimulator ? '127.0.0.1' : '[::1]'
// Free ports before the shared config loads, as the desktop harness does, so runs never collide.
const anvilPort = await freePort()
const tradePort = await freePort()
process.env.NEWFRAME_HARNESS_ANVIL_HOST = isSimulator ? host : '::'
process.env.NEWFRAME_HARNESS_ANVIL_PORT = String(anvilPort)
process.env.NEWFRAME_HARNESS_ANVIL_RPC_URL = `http://${macHost}:${anvilPort}`
process.env.FLASH_LOCAL_TRADE_HOST = isSimulator ? host : '::'
process.env.FLASH_LOCAL_TRADE_PORT = String(tradePort)
const phoneUrls = { rpcUrl: `http://${urlHost}:${anvilPort}`, flashUrl: `http://${urlHost}:${tradePort}/v1` }
const macFlashUrl = `http://${macHost}:${tradePort}/v1`

const { anvilRpcUrl, contractsDir, rootDir } = await import('../newframe/core/config.ts')
const { HarnessRuntime, installSignalHandlers } = await import('../newframe/core/service.ts')
const { createAnvilService } = await import('../newframe/services/anvil.ts')
const { createSeedAnvilService } = await import('../newframe/services/contracts.ts')
const { createLocalTradeService } = await import('../newframe/services/local-trade.ts')
const { MobileDriver } = await import('./driver.ts')
const { fundPayer } = await import('./fixtures.ts')
const { mobileStages } = await import('./stages/stages.ts')
const { default: appConfig } = await import('../../apps/newframe-mobile/app.config.ts')

/**
 * Builds agent-device's runner for an iPhone, signed with the team in the app's own config (Xcode has no signed-in
 * account to do it unasked), and returns what each agent-device command needs to use it. About 25 s.
 */
function buildPhoneRunner() {
  const team = (appConfig as { ios?: { appleTeamId?: string } }).ios?.appleTeamId
  if (!team) {
    throw new Error('apps/newframe-mobile/app.config.ts names no Apple team to sign the UI-test runner with')
  }
  const derivedData = path.join(tmpdir(), 'newframe-mobile-agent-device-runner')
  const project = path.join(
    rootDir,
    'harness/node_modules/agent-device/dist/apple/runner/AgentDeviceRunner/AgentDeviceRunner.xcodeproj'
  )
  log(`build the UI-test runner for an iPhone (team ${team})`)
  const built = spawnSync(
    'xcodebuild',
    [
      'build-for-testing',
      '-project',
      project,
      '-scheme',
      'AgentDeviceRunner',
      '-destination',
      'generic/platform=iOS',
      '-derivedDataPath',
      derivedData,
      '-allowProvisioningUpdates',
      'CODE_SIGN_STYLE=Automatic',
      `DEVELOPMENT_TEAM=${team}`
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  )
  if (built.status !== 0) {
    throw new Error('The UI-test runner for the iPhone did not build')
  }
  const products = path.join(derivedData, 'Build/Products')
  const xctestrun = readdirSync(products).find(
    (file) => file.endsWith('.xctestrun') && file.includes('iphoneos')
  )
  if (!xctestrun) {
    throw new Error(`No iPhone .xctestrun in ${products}`)
  }
  return { xctestrun: path.join(products, xctestrun), derivedData }
}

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
// An iPhone needs agent-device's UI-test runner signed with the app's own team; a Simulator does not.
const driver = new MobileDriver(device, outputDir, log, isSimulator ? undefined : buildPhoneRunner())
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
    flashUrl: macFlashUrl,
    isSimulator,
    injectScan: isSimulator || values['inject-scan'],
    launchArguments: phoneUrls,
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
