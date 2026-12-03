import type { MobileDriver } from './driver.ts'

export type MobileContext = {
  driver: MobileDriver
  anvilRpcUrl: string
  /** The local Flash stand-in, ending in /v1. */
  flashUrl: string
  isSimulator: boolean
  /** The import reads the code handed in at launch (always on a Simulator; on an iPhone with --inject-scan). */
  injectScan: boolean
  /** Where the app finds Anvil and the local Flash stand-in, passed at every launch. */
  launchArguments: Record<string, string>
  outputDir: string
}

export type MobileStage = {
  name: string
  run(context: MobileContext): Promise<unknown>
}
