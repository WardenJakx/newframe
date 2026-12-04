import type { VisualHarnessContext } from '../newframe/visual/types.ts'
import type { CameraBridge } from './bridge.ts'
import type { MobileDriver } from './driver.ts'

/** Where the phone is and how it reaches this computer's services; fixed before the desktop harness starts. */
export type PhoneTarget = {
  device: string
  isSimulator: boolean
  /** The .app the run installs. */
  appPath: string
  /** The address the services listen on: loopback for a Simulator, every address for an iPhone. */
  listenHost: string
  /** How the phone reaches this computer, and how this computer reaches its own services. */
  phoneHost: string
  macHost: string
  anvilPort: number
  tradePort: number
  bridgePort: number
  /** On an iPhone: read the codes from the camera bridge rather than the phone's own camera. */
  feedOnPhone: boolean
  /** On an iPhone: agent-device's UI-test runner, signed for it. */
  phoneRunner?: { xctestrun: string; derivedData: string }
}

/** The desktop harness's context, with the phone, its camera bridge and the URLs it reaches the services at. */
export type MobileContext = VisualHarnessContext & {
  target: PhoneTarget
  phone: MobileDriver
  bridge: CameraBridge
  anvilRpcUrl: string
  /** The local Flash stand-in, ending in /v1, as this computer reaches it. */
  flashUrl: string
  isSimulator: boolean
  /** Where the app finds Anvil, the local Flash stand-in and the camera bridge, passed at every launch. */
  launchArguments: Record<string, string>
}

/** A stage of the phone suite; what it returns is kept in the summary as its result. */
export type MobileStage = {
  name: string
  /** A product bug the stage reproduces until it is fixed: see VisualStage. */
  knownFailure?: string
  run(context: MobileContext): Promise<unknown>
}
