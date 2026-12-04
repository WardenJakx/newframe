import type { ElectronApplication, Page } from 'playwright-core'

import type { SafeDeployment } from '../../../apps/newframe/src/features/accounts/domain/safe.ts'
import type { WalletStatusNotification } from '../../../apps/newframe/src/platform/state-sync/contract/projections.ts'
import type { HarnessRuntime } from '../core/service.ts'
import type { RabbyEmulator } from '../services/rabby-emulator.ts'
import type { SafeSeedManifest } from '../services/safe-contracts.ts'
import type { AnvilClient } from './anvil-client.ts'
import type { NewframeDriver } from './driver.ts'
import type { VisualHarnessRuntime } from './runtime.ts'

export type HarnessSummary = {
  durationMs: number
  evidence: HarnessEvidence[]
  ok: boolean
  failedStage: string | null
  pageErrors: PageError[]
  screenshots: string[]
  stages: StageSummary[]
  startedAt: string
}

export type HarnessEvidence = {
  label: string
  stage: string
  value: boolean | number | string | null
}

/** An error reported by a tray, a browser page, or the extension's service worker. */
export type PageError = {
  allowed: boolean
  allowance?: string
  kind: 'console' | 'crash' | 'pageerror'
  message: string
  pageUrl: string
  source?: string
}

export type StageSummary = {
  durationMs: number
  evidence: HarnessEvidence[]
  name: string
  screenshots: string[]
  status: 'failed' | 'known-failing' | 'passed' | 'running'
  /** Why a known-failing stage failed this time. */
  error?: string
}

export type AccountInfo = {
  id: string
  address: string
  name?: string
  ensName?: string
}

export type AppBalance = {
  address?: string
  chainId?: number | string
  [key: string]: unknown
}

export type AppActivity = {
  account?: string | null
  hash?: string | null
  id?: string
  status?: 'submitted' | 'confirming' | 'succeeded' | 'reverted'
  [key: string]: unknown
}

export type AppChain = {
  name?: string
  [key: string]: unknown
}

export type AppOrigin = {
  name?: string
  [key: string]: unknown
}

export type AppAccountAccessGrant = {
  requestId?: string
  origin?: string
  [key: string]: unknown
}

export type AddChain = {
  explorer?: unknown
  [key: string]: unknown
}

export type AppRequest = {
  approvalGate?:
    | { type: 'gas-fee'; feeUSD: string; currentSymbol: string }
    | {
        type: 'signer-compatibility'
        reason: 'incompatible' | 'no-signer' | 'signer-unavailable'
      }
  chain?: AddChain
  requestId?: string
  notice?: unknown
  status?: string
  tx?: { hash?: string }
  type?: string
  [key: string]: unknown
}

export type CurrentRequest = AppRequest & {
  accountId: string
  requestId: string
}

export type AppAccount = AccountInfo & {
  profileId?: string
  lastSignerType?: string
  rabbySource?: { type: string; derivationPath?: string }
  signer?: string
  safe?: Record<string, SafeDeployment>
  aiSessionsEnabled?: boolean
  requests?: Record<string, AppRequest>
}

export type FlashOrder = {
  open?: boolean
  orderId?: string
  orderType?: string
  status?: string
  [key: string]: unknown
}

export type AppState = {
  view?: {
    notifications?: Record<string, WalletStatusNotification>
  }
  operations?: Record<
    string,
    {
      operation?: {
        type?: string
        status?: 'pending' | 'succeeded' | 'failed'
        phase?: string
        error?: { code?: string; message?: string }
        entityRefs?: Array<{
          id?: string
          type?: 'account' | 'profile' | 'signer' | 'chain' | 'transaction' | 'request' | 'order' | 'token'
        }>
      }
    }
  >
  main?: {
    accounts?: Record<string, AppAccount>
    accountOrder?: string[]
    addressBook?: Record<string, Record<string, string>>
    currentProfile?: string
    activity?: Record<string, AppActivity>
    balances?: Record<string, AppBalance[]>
    currentAccount?: string
    extensionAccess?: Record<string, { all?: boolean; accounts?: string[] }>
    knownExtensions?: Record<string, boolean>
    chains?: { ethereum?: Record<string, AppChain> }
    profiles?: Record<string, { id: string; name: string }>
    orders?: Record<string, FlashOrder>
    origins?: Record<string, AppOrigin>
    accountAccessGrants?: Record<string, Record<string, AppAccountAccessGrant>>
    showTestnets?: boolean
    signers?: Record<string, unknown>
  }
  windows?: {
    panel?: {
      nav?: Array<{
        view?: string
        data?: {
          accountId?: string
          requestId?: string
        }
      }>
    }
  }
}

export type HarnessAccounts = {
  harness: AccountInfo
  vitalik: AccountInfo
}

export type VisualHarnessContext = {
  anvil: AnvilClient
  safeSeed: SafeSeedManifest
  rabby: RabbyEmulator
  app: ElectronApplication
  driver: NewframeDriver
  runtime: VisualHarnessRuntime
  services: HarnessRuntime
  tray: Page
  accounts?: HarnessAccounts
}

export type VisualStage<C extends VisualHarnessContext = VisualHarnessContext> = {
  name: string
  /**
   * A product bug this stage reproduces, until it is fixed. Its failure is recorded as known-failing and the run goes
   * on; a pass is logged so the mark is removed.
   */
  knownFailure?: string
  run(context: C): Promise<void>
}

/** Stages that run in order against the desktop app; `context` adds what they need beyond it. */
export type VisualSuite<C extends VisualHarnessContext> = {
  stages: VisualStage<C>[]
  context(desktop: VisualHarnessContext): C
}
