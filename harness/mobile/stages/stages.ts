import type { MobileStage } from '../types.ts'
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
  yourCurrencyStage
} from './payments.ts'

export const mobileStages: MobileStage[] = [
  importStage,
  payHeldStage,
  payConversionStage,
  payNewAddressStage,
  scanRequestStage,
  yourCurrencyStage,
  receiveStage,
  belowFloorStage,
  faceIdRefusedStage,
  screensStage
]
