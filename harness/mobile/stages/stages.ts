import { chainOnboardingStage } from '../../newframe/visual/stages/chain-onboarding.ts'
import { harnessAccountStage } from '../../newframe/visual/stages/harness-account.ts'
import { harnessSignerStage } from '../../newframe/visual/stages/harness-signer.ts'
import { resetStateStage } from '../../newframe/visual/stages/reset-state.ts'
import { unlockStage } from '../../newframe/visual/stages/unlock.ts'
import { vitalikAccountStage } from '../../newframe/visual/stages/vitalik-account.ts'
import type { VisualStage } from '../../newframe/visual/types.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import {
  addPersonStage,
  balanceStage,
  convertToOwnAccountStage,
  desktopSeesFundsStage,
  homeTotalStage,
  payOwnAccountStage,
  peopleAndBackStage,
  prepareStage,
  receivingAccountStage
} from './flows.ts'
import { importStage } from './import.ts'
import {
  belowFloorStage,
  faceIdRefusedStage,
  payConversionStage,
  payHeldStage,
  payNewAddressStage,
  receiveStage,
  scanRequestStage,
  screensStage,
  submitAnswerLostStage,
  yourCurrencyStage
} from './payments.ts'

/** The desktop dev app made ready as the desktop suite makes it: unlocked, its harness accounts, Anvil added. */
export const desktopSetup: VisualStage[] = [
  unlockStage,
  resetStateStage,
  harnessSignerStage,
  vitalikAccountStage,
  harnessAccountStage,
  chainOnboardingStage
]

/** Always first, whatever stages are chosen. */
export const phoneSetup: MobileStage[] = [prepareStage]

export const mobileStages: MobileStage[] = [
  importStage,
  homeTotalStage,
  balanceStage,
  peopleAndBackStage,
  addPersonStage,
  payOwnAccountStage,
  convertToOwnAccountStage,
  receivingAccountStage,
  desktopSeesFundsStage,
  payHeldStage,
  payConversionStage,
  submitAnswerLostStage,
  payNewAddressStage,
  scanRequestStage,
  yourCurrencyStage,
  receiveStage,
  belowFloorStage,
  faceIdRefusedStage,
  screensStage
]

/** A phone stage as a stage of the desktop harness: what it returns goes in the summary as its result. */
export const asVisualStage = (stage: MobileStage): VisualStage<MobileContext> => ({
  name: stage.name,
  knownFailure: stage.knownFailure,
  async run(context) {
    try {
      const result = await stage.run(context)
      if (result !== undefined) {
        context.runtime.evidence('result', JSON.stringify(result))
      }
    } catch (error) {
      // The phone's screen as the stage failed: the repro a known failure keeps.
      await context.phone.step(`failed-${stage.name.replaceAll(' ', '-')}`).catch(() => undefined)
      throw error
    }
  }
})
