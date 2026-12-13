import { statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

import { computeAddress, HDNodeWallet } from 'ethers'

export const rootDir = path.resolve(import.meta.dirname, '../../..')
export const appDir = path.join(rootDir, 'apps/newframe')
export const contractsDir = path.join(rootDir, 'newframe-contracts')

function positiveInteger(value: string | undefined, fallback: number, label: string) {
  const parsed = Number(value ?? fallback)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${label}: ${value}`)
  }

  return parsed
}

export const ports = {
  anvil: positiveInteger(
    process.env.NEWFRAME_HARNESS_ANVIL_PORT ?? process.env.ANVIL_PORT,
    8545,
    'Anvil port'
  ),
  cdp: Number(process.env.NEWFRAME_HARNESS_CDP_PORT ?? 9333),
  localTrade: Number(process.env.FLASH_LOCAL_TRADE_PORT ?? 8422),
  localSafe: positiveInteger(process.env.NEWFRAME_LOCAL_SAFE_PORT, 8423, 'local Safe port'),
  newframeRpc: 1248,
  visualRpc: positiveInteger(process.env.NEWFRAME_HARNESS_RPC_PORT, 1249, 'visual RPC port')
} as const

export const anvilHost = process.env.NEWFRAME_HARNESS_ANVIL_HOST ?? process.env.ANVIL_HOST ?? '127.0.0.1'
export const anvilChainId = positiveInteger(
  process.env.NEWFRAME_HARNESS_ANVIL_CHAIN_ID ?? process.env.CHAIN_ID,
  31337,
  'Anvil chain ID'
)
export const anvilBlockTimeSeconds = positiveInteger(
  process.env.NEWFRAME_HARNESS_ANVIL_BLOCK_TIME ?? process.env.ANVIL_BLOCK_TIME,
  1,
  'Anvil block time'
)
// A device harness binds the local services to the address an iPhone reaches the computer on.
const urlHost = (host: string) => (host.includes(':') ? `[${host}]` : host)
export const anvilRpcUrl =
  process.env.NEWFRAME_HARNESS_ANVIL_RPC_URL ??
  process.env.ANVIL_RPC_URL ??
  `http://${urlHost(anvilHost)}:${ports.anvil}`
export const newframeRpcUrl = `http://127.0.0.1:${ports.visualRpc}`
export const localTradeServiceUrl = `http://${urlHost(process.env.FLASH_LOCAL_TRADE_HOST ?? '127.0.0.1')}:${ports.localTrade}`
export const localTradeServiceHealthUrl = `${localTradeServiceUrl}/health`
export const localSafeServiceUrl = `http://127.0.0.1:${ports.localSafe}`
export const passwordEnvKeys = ['NEWFRAME_HARNESS_PASSWORD', 'FRAME_HARNESS_PASSWORD'] as const
export const harnessAccountPrivateKey =
  process.env.NEWFRAME_HARNESS_PRIVATE_KEY ??
  HDNodeWallet.fromPhrase(
    'test test test test test test test test test test test junk',
    undefined,
    "m/44'/60'/0'/0/2"
  ).privateKey
export const harnessAccountAddress = computeAddress(harnessAccountPrivateKey).toLowerCase()

export function readHarnessPassword() {
  for (const key of passwordEnvKeys) {
    const value = process.env[key]
    if (value) {
      return value
    }
  }

  return ''
}

export function definedEnv(overrides: NodeJS.ProcessEnv = {}): Record<string, string> {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
  const definedOverrides = Object.fromEntries(
    Object.entries(overrides).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
  return {
    ...inherited,
    ...definedOverrides
  }
}

export function newframeEnv(overrides: NodeJS.ProcessEnv = {}): Record<string, string> {
  const env = definedEnv({
    NODE_ENV: 'production',
    FRAME_PROFILE: 'dev',
    NEWFRAME_SAFE_SERVICE_URL: `${localSafeServiceUrl}/api`,
    NEWFRAME_SAFE_CHAIN_ID: String(anvilChainId),
    ...overrides
  })

  delete env.ELECTRON_RUN_AS_NODE
  delete env.NEWFRAME_HARNESS_PRIVATE_KEY
  for (const key of passwordEnvKeys) {
    delete env[key]
  }

  return env
}

export function electronExecutable() {
  return createRequire(path.join(appDir, 'package.json'))('electron') as string
}

/**
 * Chromium's sandbox needs unprivileged user namespaces or a setuid-root `chrome-sandbox` helper. Ubuntu
 * 23.10+ restricts the namespaces, and package installs never make the helper setuid, so Electron aborts at
 * launch. Without the helper, run unsandboxed; `sudo chown root` and `chmod 4755` on it to keep the sandbox.
 */
export function electronSandboxArgs() {
  if (process.platform !== 'linux') {
    return []
  }
  const { mode, uid } = statSync(path.join(path.dirname(electronExecutable()), 'chrome-sandbox'))
  return uid === 0 && mode & 0o4000 ? [] : ['--no-sandbox']
}
