import type { MobileDriver } from './driver.ts'

export type MobileContext = {
  driver: MobileDriver
  /** Where the app finds Anvil and the local Flash stand-in, passed at every launch. */
  launchArguments: Record<string, string>
}

export type MobileStage = {
  name: string
  run(context: MobileContext): Promise<unknown>
}
