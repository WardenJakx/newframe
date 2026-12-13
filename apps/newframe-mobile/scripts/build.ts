// Builds the iPhone app.
//   simulator-dev    debug harness build for the iOS Simulator that loads its JavaScript from Metro (the dev loop)
//   simulator        harness build for the iOS Simulator (sh.newframe.mobile.harness), its bundle embedded
//   device-harness   harness build for a connected iPhone, for the phone run with a person present
//   device           release build with the real configuration: live Flash and public network nodes
// The app lands in build/<target>/Newframe.app.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PNG } from 'pngjs'

/** Only harness code carries this string; a release bundle that contains it fails the build. */
export const HARNESS_SENTINEL = 'newframe-harness-seam'

const simulator = { sdk: 'iphonesimulator', destination: 'generic/platform=iOS Simulator' } as const
const iphone = { sdk: 'iphoneos', destination: 'generic/platform=iOS' } as const
const targets = {
  'simulator-dev': { ...simulator, harness: true, configuration: 'Debug' },
  simulator: { ...simulator, harness: true, configuration: 'Release' },
  'device-harness': { ...iphone, harness: true, configuration: 'Release' },
  device: { ...iphone, harness: false, configuration: 'Release' }
} as const

const target = process.argv[2] as keyof typeof targets
if (!(target in targets)) {
  throw new Error(`Usage: bun scripts/build.ts ${Object.keys(targets).join('|')}`)
}
const { sdk, destination, harness, configuration } = targets[target]
const appDir = path.resolve(import.meta.dirname, '..')
const repoDir = path.resolve(appDir, '../..')

// Xcode's output is shared by every checkout: one DerivedData per target, and one module cache, where Xcode keeps its
// own. A build holds two locks: this checkout's, since every kind builds from this checkout's ios/ project, and the
// target's, so checkouts building the same target wait for each other.
const shared = path.join(homedir(), 'Library/Developer/Xcode/DerivedData')
const derivedData = path.join(shared, `newframe-${target}`)
if (!process.argv.includes('--locked')) {
  mkdirSync(shared, { recursive: true })
  mkdirSync(path.join(appDir, 'build'), { recursive: true })
  const withLock = path.join(repoDir, 'scripts/with-lock.sh')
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
// CI keeps Metro's transform cache: React Native's bundle step asks for a reset on every build, which Expo skips on CI.
// Expo keys a cached transform by the EXPO_PUBLIC_ values it inlined, so harness and release code never mix.
const env = { ...process.env, CI: '1', EXPO_PUBLIC_NEWFRAME_HARNESS: harness ? '1' : '0' }

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
  }
}

// The app icon is the desktop app's. iOS rounds the corners itself and Expo fills transparent pixels with white, so the
// icon's transparent corners take its own background, the colour at the middle of its top edge.
const brandIcon = readFileSync(fileURLToPath(import.meta.resolve('@newframe/brand/app-icon.png')))
const icon = PNG.sync.read(brandIcon)
const edge = (icon.width / 2) * 4
for (let at = 0; at < icon.data.length; at += 4) {
  const alpha = icon.data[at + 3] / 255
  for (let channel = 0; channel < 3; channel++) {
    icon.data[at + channel] = Math.round(
      icon.data[at + channel] * alpha + icon.data[edge + channel] * (1 - alpha)
    )
  }
  icon.data[at + 3] = 255
}
writeFileSync(path.join(appDir, 'build', 'app-icon.png'), PNG.sync.write(icon))

// The native project is generated from the config, the native dependencies (with the lockfile's versions), the icons
// and this script, and regenerated when any of them changed since. Harness and release each keep their own: the
// other's waits in build/ios-<identity> and moves back into ios/ untouched, so Xcode finds its files as it left them
// instead of rebuilding everything.
const identity = harness ? 'harness' : 'release'
const ios = path.join(appDir, 'ios')
const stampFile = path.join(ios, '.newframe-prebuild')
const stamp = `${identity} ${createHash('sha256')
  .update(brandIcon)
  .update(readFileSync(path.join(appDir, 'app.config.ts')))
  .update(readFileSync(path.join(appDir, 'package.json')))
  .update(readFileSync(path.join(appDir, 'assets/harness-icon.png')))
  .update(readFileSync(path.join(repoDir, 'bun.lock')))
  .update(readFileSync(import.meta.filename))
  .digest('hex')}`
const parked = (kind: string) => path.join(appDir, 'build', `ios-${kind}`)
const other = harness ? 'release' : 'harness'
const madeFor = existsSync(stampFile) ? readFileSync(stampFile, 'utf8').split(' ')[0] : undefined
if (madeFor === other) {
  rmSync(parked(other), { recursive: true, force: true })
  renameSync(ios, parked(other))
}
if (madeFor !== identity && existsSync(parked(identity))) {
  rmSync(ios, { recursive: true, force: true })
  renameSync(parked(identity), ios)
}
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
    configuration,
    '-sdk',
    sdk,
    '-destination',
    destination,
    '-derivedDataPath',
    derivedData,
    `MODULE_CACHE_DIR=${path.join(shared, 'ModuleCache.noindex')}`,
    // Apple silicon Simulators and iPhones are arm64 only; a generic Simulator destination would add x86_64.
    'ARCHS=arm64',
    // Compilations are cached by content in one store for every checkout and kind, with the repository's path mapped
    // out of the keys, so a new checkout, or a project regenerated in place, replays them instead of compiling.
    'COMPILATION_CACHE_ENABLE_CACHING=YES',
    `COMPILATION_CACHE_CAS_PATH=${path.join(shared, 'CompilationCache.noindex')}`,
    'CLANG_ENABLE_PREFIX_MAPPING=YES',
    'SWIFT_ENABLE_PREFIX_MAPPING=YES',
    `CLANG_OTHER_PREFIX_MAPPINGS=${repoDir}=/^repo`,
    `SWIFT_OTHER_PREFIX_MAPPINGS=${repoDir}=/^repo`,
    ...(sdk === 'iphoneos'
      ? ['-allowProvisioningUpdates', 'CODE_SIGN_STYLE=Automatic', 'DEVELOPMENT_TEAM=ZTPJ98SJ2Z']
      : []),
    'build'
  ],
  appDir
)

const built = path.join(derivedData, 'Build', 'Products', `${configuration}-${sdk}`, 'Newframe.app')
// A debug Simulator build embeds no bundle: Metro serves it.
if (configuration === 'Release') {
  const bundle = readFileSync(path.join(built, 'main.jsbundle'))
  if (bundle.includes(HARNESS_SENTINEL) !== harness) {
    throw new Error(`${target}: the bundle ${harness ? 'lacks' : 'carries'} the harness seam`)
  }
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
