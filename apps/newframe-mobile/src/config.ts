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
          /** Decoded QR strings fed to the scanner in place of the camera, separated by spaces. */
          scan: argument('scan')?.split(' ') ?? []
        }
      })()
    : null

const publicNodes: Record<number, string> = {
  8453: 'https://mainnet.base.org',
  1: 'https://ethereum-rpc.publicnode.com'
}

/** Anvil on the computer in harness builds; public network nodes otherwise. */
export const rpcUrl = (chainId: number) => (harness ? harness.rpcUrl : publicNodes[chainId])

export const flashUrl = harness ? harness.flashUrl : 'https://flash.definitive.fi/v1'
