// Builds the iPhone app with its JavaScript bundle embedded.
//   simulator        harness build for the iOS Simulator (sh.newframe.mobile.harness)
//   device-harness   harness build for a connected iPhone, for the phone run with a person present
//   device           release build with the real configuration: live Flash and public network nodes
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Only harness code carries this string; a release bundle that contains it fails the build. */
export const HARNESS_SENTINEL = 'newframe-harness-seam'

const targets = {
  simulator: { sdk: 'iphonesimulator', destination: 'generic/platform=iOS Simulator', harness: true },
  'device-harness': { sdk: 'iphoneos', destination: 'generic/platform=iOS', harness: true },
  device: { sdk: 'iphoneos', destination: 'generic/platform=iOS', harness: false }
} as const

const target = process.argv[2] as keyof typeof targets
if (!(target in targets)) {
  throw new Error(`Usage: bun scripts/build.ts ${Object.keys(targets).join('|')}`)
}
const { sdk, destination, harness } = targets[target]
const appDir = path.resolve(import.meta.dirname, '..')
const env = { ...process.env, EXPO_PUBLIC_NEWFRAME_HARNESS: harness ? '1' : '0' }

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
  }
}

// The native project is generated from the config and the native dependencies; regenerate it when either,
// or the harness/release identity, changed since it was last made.
const stampFile = path.join(appDir, 'ios', '.newframe-prebuild')
const stamp = createHash('sha256')
  .update(String(harness))
  .update(readFileSync(path.join(appDir, 'app.config.ts')))
  .update(readFileSync(path.join(appDir, 'package.json')))
  .digest('hex')
if (!existsSync(stampFile) || readFileSync(stampFile, 'utf8') !== stamp) {
  run('bun', ['expo', 'prebuild', '--platform', 'ios', '--clean', '--no-install'], appDir)
  run('pod', ['install'], path.join(appDir, 'ios'))
  writeFileSync(stampFile, stamp)
}

const derivedData = path.join(appDir, 'build', target)
run(
  'xcodebuild',
  [
    '-workspace',
    'ios/Newframe.xcworkspace',
    '-scheme',
    'Newframe',
    '-configuration',
    'Release',
    '-sdk',
    sdk,
    '-destination',
    destination,
    '-derivedDataPath',
    derivedData,
    ...(sdk === 'iphoneos'
      ? ['-allowProvisioningUpdates', 'CODE_SIGN_STYLE=Automatic', 'DEVELOPMENT_TEAM=ZTPJ98SJ2Z']
      : []),
    'build'
  ],
  appDir
)

const app = path.join(derivedData, 'Build', 'Products', `Release-${sdk}`, 'Newframe.app')
const bundle = readFileSync(path.join(app, 'main.jsbundle'))
if (bundle.includes(HARNESS_SENTINEL) !== harness) {
  throw new Error(`${target}: the bundle ${harness ? 'lacks' : 'carries'} the harness seam`)
}
console.log(app)
