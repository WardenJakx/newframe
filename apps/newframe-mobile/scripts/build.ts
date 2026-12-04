// Builds the iPhone app with its JavaScript bundle embedded.
//   simulator        harness build for the iOS Simulator (sh.newframe.mobile.harness)
//   device-harness   harness build for a connected iPhone, for the phone run with a person present
//   device           release build with the real configuration: live Flash and public network nodes
// The app lands in build/<target>/Newframe.app.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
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

// Xcode's output is shared by every checkout: one DerivedData per target, and one module cache, where Xcode keeps its
// own. A build holds two locks: this checkout's, since every kind regenerates the same ios/ project here, and the
// target's, so checkouts building the same target wait for each other.
const shared = path.join(homedir(), 'Library/Developer/Xcode/DerivedData')
const derivedData = path.join(shared, `newframe-${target}`)
if (!process.argv.includes('--locked')) {
  mkdirSync(shared, { recursive: true })
  mkdirSync(path.join(appDir, 'build'), { recursive: true })
  const withLock = path.resolve(appDir, '../../scripts/with-lock.sh')
  const locked = spawnSync(
    withLock,
    [
      path.join(appDir, 'build/.lock'),
      withLock,
      `${derivedData}.lock`,
      'bun',
      import.meta.filename,
      target,
      '--locked'
    ],
    { stdio: 'inherit' }
  )
  process.exit(locked.status ?? 1)
}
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
    `MODULE_CACHE_DIR=${path.join(shared, 'ModuleCache.noindex')}`,
    ...(sdk === 'iphoneos'
      ? ['-allowProvisioningUpdates', 'CODE_SIGN_STYLE=Automatic', 'DEVELOPMENT_TEAM=ZTPJ98SJ2Z']
      : []),
    'build'
  ],
  appDir
)

const built = path.join(derivedData, 'Build', 'Products', `Release-${sdk}`, 'Newframe.app')
const bundle = readFileSync(path.join(built, 'main.jsbundle'))
if (bundle.includes(HARNESS_SENTINEL) !== harness) {
  throw new Error(`${target}: the bundle ${harness ? 'lacks' : 'carries'} the harness seam`)
}
// The app is the kind asked for: a harness build never installs as the real app, nor the release as the harness.
const identifier = spawnSync(
  'plutil',
  ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(built, 'Info.plist')],
  { encoding: 'utf8' }
).stdout.trim()
const expected = harness ? 'sh.newframe.mobile.harness' : 'sh.newframe.mobile'
if (identifier !== expected) {
  throw new Error(`${target}: built ${identifier || 'no bundle identifier'}, not ${expected}`)
}
// This checkout's own copy, taken under the lock: the shared product is the last checkout's to build.
const app = path.join(appDir, 'build', target, 'Newframe.app')
rmSync(path.dirname(app), { recursive: true, force: true })
mkdirSync(path.dirname(app), { recursive: true })
cpSync(built, app, { recursive: true, verbatimSymlinks: true })
console.log(app)
