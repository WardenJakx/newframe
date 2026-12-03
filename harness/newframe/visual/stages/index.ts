import type { VisualStage } from '../types.ts'
import { activityStage } from './activity.ts'
import { addressBookStage } from './address-book.ts'
import { aiSessionStage } from './ai-session.ts'
import { anvilPositionsStage } from './anvil-positions.ts'
import { chainOnboardingStage } from './chain-onboarding.ts'
import { harnessAccountStage } from './harness-account.ts'
import { harnessSignerStage } from './harness-signer.ts'
import { lockScreenStage } from './lock-screen.ts'
import { moveToPhoneStage } from './move-to-phone.ts'
import { privateKeyExportStage } from './private-key-export.ts'
import { rabbyImportStage } from './rabby-import.ts'
import { resetStateStage } from './reset-state.ts'
import { safeLiveStage } from './safe-live.ts'
import { safeWatchStage } from './safe-watch.ts'
import { sendStage } from './send.ts'
import { tradeCrossChainStage } from './trade-cross-chain.ts'
import { tradeLimitStage } from './trade-limit.ts'
import { tradeMarketStage } from './trade-market.ts'
import { tradeTicketStage } from './trade-ticket.ts'
import { trayOverlaysStage } from './tray-overlays.ts'
import { trayReadinessStage } from './tray-readiness.ts'
import { unlockStage } from './unlock.ts'
import { unlockedHomeStage } from './unlocked-home.ts'
import { usdcIntegrationStage } from './usdc-integration.ts'
import { vitalikAccountStage } from './vitalik-account.ts'
import { vitalikPositionsStage } from './vitalik-positions.ts'

// Adding a visual surface only requires a stage file and one registration here.
export const visualStages: VisualStage[] = [
  lockScreenStage,
  unlockStage,
  trayReadinessStage,
  resetStateStage,
  harnessSignerStage,
  vitalikAccountStage,
  unlockedHomeStage,
  trayOverlaysStage,
  vitalikPositionsStage,
  harnessAccountStage,
  chainOnboardingStage,
  rabbyImportStage,
  addressBookStage,
  privateKeyExportStage,
  moveToPhoneStage,
  safeWatchStage,
  safeLiveStage,
  anvilPositionsStage,
  tradeTicketStage,
  tradeMarketStage,
  tradeCrossChainStage,
  tradeLimitStage,
  sendStage,
  usdcIntegrationStage,
  activityStage,
  aiSessionStage
]
