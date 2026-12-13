import { Settings } from 'react-native'

/**
 * Harness builds only: settings and test seams read from launch arguments (`-name value`). In a release bundle this
 * whole object is folded away at build time; the build fails if the sentinel string survives.
 */
export const harness =
  process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1'
    ? (() => {
        const argument = (name: string) => {
          const value: unknown = Settings.get(name)
          return typeof value === 'string' && value.length > 0 ? value : undefined
        }
        return {
          sentinel: 'newframe-harness-seam',
          rpcUrl: argument('rpcUrl') ?? 'http://127.0.0.1:8545',
          flashUrl: argument('flashUrl') ?? 'http://127.0.0.1:8422/v1',
          /**
           * The camera bridge (harness/mobile/bridge.ts): the scanner reads what it shows in place of the camera, the
           * desktop app's screen or a code the harness holds up.
           */
          scanFeed: argument('scanFeed')
        }
      })()
    : null

// Public nodes measured to answer eth_getLogs for the five tokens in one call over 5,000 blocks (2026-12-03), and for
// ten over 2,000 (2026-12-13; publicnode.com refuses more than ten addresses);
// mainnet.base.org refused it with "request limit reached".
const publicNodes: Record<number, string> = {
  8453: 'https://base-rpc.publicnode.com',
  1: 'https://ethereum-rpc.publicnode.com'
}

/** Anvil on the computer in harness builds; public network nodes otherwise. */
export const rpcUrl = (chainId: number) => (harness ? harness.rpcUrl : publicNodes[chainId])

export const flashUrl = harness ? harness.flashUrl : 'https://flash.definitive.fi/v1'
