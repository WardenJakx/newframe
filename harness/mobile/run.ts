// The phone suite: the desktop dev app (as the desktop visual harness runs it) and the iPhone app on a Simulator or an
// iPhone, against the same Anvil, contracts and local Flash stand-in. The phone imports from the desktop's real Move to
// phone code, read off the desktop window by the camera bridge.
//   bun run visual:harness:mobile -- --device <udid> [--no-build] [--stage <name>]… [--host <address>] [--inject-scan]
//   bun run dev:mobile -- --device <udid> [--no-build] [--stage import]   (the dev loop: stays up until Ctrl-C or
//   `bun run mobile stop`; on a Simulator a debug build whose JavaScript comes from this checkout's Metro, so an edit
//   lands by fast refresh)
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { elapsed, freePort, waitForHttpOk } from '../newframe/core/utils.ts'
import type { VisualStage } from '../newframe/visual/types.ts'
import type { MobileContext } from './types.ts'

const { values } = parseArgs({
  options: {
    device: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    host: { type: 'string' },
    stage: { type: 'string', multiple: true },
    // On an iPhone: the app reads codes from the camera bridge rather than its camera, so no one holds the phone up.
    'inject-scan': { type: 'boolean', default: false },
    // The dev loop: set everything up, then stay up for a person or agent to drive both apps.
    loop: { type: 'boolean', default: false }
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
const log = (message: string) => console.log(`[mobile-harness] ${message}`)

const bootedSimulators = () =>
  Object.values(
    (
      JSON.parse(
        execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '--json'], { encoding: 'utf8' })
      ) as { devices: Record<string, { udid: string }[]> }
    ).devices
  ).flatMap((runtime) => runtime.map(({ udid }) => udid))
const simulatorAppOpen = () =>
  execFileSync('osascript', ['-e', 'application "Simulator" is running'], { encoding: 'utf8' }).trim() ===
  'true'

// A Simulator this run boots is shut down however the run ends (Ctrl-C and SIGTERM end in exit too), its builds kept;
// one already booted is someone else's and stays up. Simulator.app is quit only when this run opened it and it shows
// nothing else.
if (isSimulator && !bootedSimulators().includes(device)) {
  const appWasOpen = simulatorAppOpen()
  process.once('exit', () => {
    log(`shut down Simulator ${device}`)
    spawnSync('xcrun', ['simctl', 'shutdown', device], { stdio: 'inherit' })
    if (!appWasOpen && bootedSimulators().length === 0) {
      spawnSync('osascript', ['-e', 'quit app "Simulator"'])
    }
  })
}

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
const phoneHost = isSimulator ? '127.0.0.1' : (values.host ?? cableAddress())
const listenHost = isSimulator ? '127.0.0.1' : '::'
const macHost = isSimulator ? '127.0.0.1' : '[::1]'
const urlHost = phoneHost.includes(':') ? `[${phoneHost}]` : phoneHost
// Free ports before the shared config loads, as the desktop harness does, so runs never collide.
const anvilPort = await freePort()
const tradePort = await freePort()
const bridgePort = await freePort()
process.env.NEWFRAME_HARNESS_ANVIL_HOST = listenHost
process.env.NEWFRAME_HARNESS_ANVIL_PORT = String(anvilPort)
process.env.NEWFRAME_HARNESS_ANVIL_RPC_URL = `http://${macHost}:${anvilPort}`
process.env.FLASH_LOCAL_TRADE_HOST = listenHost
process.env.FLASH_LOCAL_TRADE_PORT = String(tradePort)
process.env.NEWFRAME_LOCAL_SAFE_PORT = String(await freePort())
process.env.NEWFRAME_HARNESS_RPC_PORT = String(await freePort())
// Chosen here, as the desktop harness would, so the phone's session can start before the desktop harness does.
const outputDir =
  process.env.NEWFRAME_HARNESS_OUTPUT_DIR ?? mkdtempSync(path.join(tmpdir(), 'newframe-visual-harness-'))
process.env.NEWFRAME_HARNESS_OUTPUT_DIR = outputDir

const { anvilRpcUrl, rootDir } = await import('../newframe/core/config.ts')
const { ProcessService } = await import('../newframe/core/process-service.ts')
const { runVisualHarness } = await import('../newframe/visual-harness.ts')
const { CameraBridge } = await import('./bridge.ts')
const { DesktopControl } = await import('./control.ts')
const { DesktopWatch } = await import('./watch.ts')
const { MobileDriver } = await import('./driver.ts')
const { asVisualStage, desktopSetup, mobileStages, phoneSetup } = await import('./stages/stages.ts')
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

const simulatorBuild = values.loop ? 'simulator-dev' : 'simulator'
const build = isSimulator ? simulatorBuild : 'device-harness'
const appDir = path.join(rootDir, 'apps/newframe-mobile')
// Metro for the debug build, on its own port so every checkout's loop loads its own JavaScript. Started now, beside
// the desktop's build; its first bundle is made before the app first asks for it.
const metroUrl = `http://127.0.0.1:${await freePort()}`
const metro =
  build === 'simulator-dev'
    ? new ProcessService({
        name: 'Metro',
        command: 'bun',
        args: ['expo', 'start', '--port', new URL(metroUrl).port],
        spawn: {
          cwd: appDir,
          env: { ...process.env, EXPO_PUBLIC_NEWFRAME_HARNESS: '1' },
          stdio: ['ignore', 'inherit', 'inherit']
        },
        ready: async () => {
          await waitForHttpOk(`${metroUrl}/status`, 'Metro', 60_000)
          await (await fetch(`${metroUrl}/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true`)).text()
        }
      })
    : undefined
const metroReady = metro?.start()
metroReady?.catch(() => undefined)
// An old .app would test an old bundle: rebuild unless told not to (about a minute when warm).
if (!values['no-build']) {
  log(`build ${build}`)
  const startedAt = Date.now()
  if (spawnSync('bun', ['./scripts/build.ts', build], { cwd: appDir, stdio: 'inherit' }).status !== 0) {
    throw new Error(`The ${build} build failed`)
  }
  log(`built ${build} (${elapsed(startedAt)})`)
}

const target = {
  device,
  isSimulator,
  appPath: path.join(appDir, 'build', build, 'Newframe.app'),
  feedOnPhone: isSimulator || values['inject-scan'],
  phoneRunner: isSimulator ? undefined : buildPhoneRunner()
}
const phone = new MobileDriver(device, path.join(outputDir, 'screenshots'), log, target.phoneRunner)
// The phone's session (agent-device's UI-test runner, the Simulator booted, Face ID enrolled) takes most of a minute:
// it starts now, beside the desktop's build and launch, and the prepare stage's start waits for it.
phone.start().catch(() => undefined)
// Every stage, or the ones named; the loop runs none unless named.
const named = values.stage ?? (values.loop ? [] : mobileStages.map((stage) => stage.name))
const chosen = mobileStages.filter((stage) => named.includes(stage.name))
// A loop's state, for the loop's command line (harness/mobile/cli.ts) to find.
const loopFile = path.join(rootDir, 'node_modules/.newframe-mobile-loop.json')
// Required on every bridge and desktop-control route: only this run, and who reads the loop file, can feed the phone.
const token = randomBytes(16).toString('hex')
const bridgeUrl = `http://${macHost}:${bridgePort}/${token}`

/**
 * The dev loop: the desktop dev app in view and rebuilt on every source change, the phone app open on the camera
 * bridge, then up until Ctrl-C, its state in `loopFile`.
 */
const loopStage: VisualStage<MobileContext> = {
  name: 'dev loop',
  async run(context) {
    const { driver, phone, launchArguments, runtime, services } = context
    // A person keeps the tray open while using the phone.
    await driver.executeCommand(driver.tray, { type: 'settings.update', setting: 'autohide', value: false })
    await phone.launch(launchArguments)
    // `bun run mobile stage <name>`: one stage, as the suite runs it, on the apps and services already up.
    const stage = async (name: string) => {
      const named = mobileStages.find((candidate) => candidate.name === name)
      if (!named) {
        throw new Error(`No stage ${name}; the stages: ${mobileStages.map((known) => known.name).join(', ')}`)
      }
      const startedAt = Date.now()
      await runtime.runStage(context, asVisualStage(named))
      return `${name} passed (${elapsed(startedAt)}); screenshots in ${runtime.screenshotDir}`
    }
    const desktop = await services.start(new DesktopControl(() => context, token, stage))
    await services.start(new DesktopWatch(context, log))
    const state = {
      device,
      simulator: isSimulator,
      pid: process.pid,
      agentDevice: phone.options,
      launchArguments,
      bridge: bridgeUrl,
      desktop,
      ...(metro ? { metro: metroUrl } : {}),
      anvil: anvilRpcUrl,
      flash: `http://${macHost}:${tradePort}/v1`,
      screenshots: runtime.screenshotDir
    }
    await services.start({
      name: 'dev loop state',
      start: async () => {
        writeFileSync(loopFile, `${JSON.stringify(state, null, 2)}\n`)
        // Only its owner reads the token, even when a loop file was already there.
        chmodSync(loopFile, 0o600)
      },
      stop: async () => rmSync(loopFile, { force: true })
    })
    const shown = JSON.stringify(state, null, 2).replaceAll(token, '<token>')
    log(
      `dev loop up (${loopFile}, with the token):\n${shown}\nCtrl-C or bun run mobile stop stops everything.`
    )
    await new Promise(() => undefined)
  }
}

if (values.loop) {
  // The loop does not hold the checkout's harness lock for its life, so the desktop harnesses here still run; its
  // builds take the lock while they write.
  process.env.NEWFRAME_HARNESS_BUILD_LOCK = path.join(rootDir, 'node_modules/.visual-harness.lock')
}

try {
  await runVisualHarness({
    visible: values.loop,
    stages: [
      ...desktopSetup,
      ...(metro
        ? [
            {
              name: 'Metro',
              async run({ services }: MobileContext) {
                await services.start(metro)
                await metroReady
              }
            }
          ]
        : []),
      ...[...phoneSetup, ...chosen].map(asVisualStage),
      ...(values.loop ? [loopStage] : [])
    ],
    context: (desktop) => {
      const context: MobileContext = {
        ...desktop,
        target,
        phone,
        // The windows of the app the context names now: a rebuild launches a new one.
        bridge: new CameraBridge(listenHost, bridgePort, token, () => context.app.windows()),
        bridgeUrl,
        anvilRpcUrl,
        flashUrl: `http://${macHost}:${tradePort}/v1`,
        isSimulator,
        moved: [],
        launchArguments: {
          rpcUrl: `http://${urlHost}:${anvilPort}`,
          flashUrl: `http://${urlHost}:${tradePort}/v1`,
          ...(target.feedOnPhone ? { scanFeed: `http://${urlHost}:${bridgePort}/${token}` } : {}),
          // React Native's own setting for where its debug build finds Metro.
          ...(metro ? { RCT_jsLocation: new URL(metroUrl).host } : {})
        }
      }
      return context
    }
  })
} finally {
  // Closes the phone's session and Metro when the run failed before they were registered with the run's services.
  await phone.stop()
  await metro?.stop()
}
