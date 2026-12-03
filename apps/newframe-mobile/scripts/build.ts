// Builds the iPhone app with its JavaScript bundle embedded.
//   simulator        harness build for the iOS Simulator (scan seam, local services by launch argument)
//   device-harness   harness build for a connected iPhone, for the phone run with a person present
//   device           release build with the real configuration: live Flash and public network nodes
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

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
const derivedData = path.join(appDir, 'build', target)

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
  }
}

if (!existsSync(path.join(appDir, 'ios', 'Pods'))) {
  run('bun', ['expo', 'prebuild', '--platform', 'ios', '--no-install'], appDir)
  run('pod', ['install'], path.join(appDir, 'ios'))
}

const env = { ...process.env, EXPO_PUBLIC_NEWFRAME_HARNESS: harness ? '1' : '0' }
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
      ? ['-allowProvisioningUpdates', 'DEVELOPMENT_TEAM=ZTPJ98SJ2Z', 'CODE_SIGN_STYLE=Automatic']
      : []),
    'build'
  ],
  appDir,
  env
)
const product = sdk === 'iphoneos' ? 'Release-iphoneos' : 'Release-iphonesimulator'
console.log(path.join(derivedData, 'Build', 'Products', product, 'Newframe.app'))
