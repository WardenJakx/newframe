import { Settings } from 'react-native'

/** Set at bundle time by the harness build. Release builds carry none of the seams below. */
export const isHarnessBuild = process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1'

/** A launch argument (`-name value`), read from the argument domain of the app's user defaults. Harness builds only. */
export function launchArgument(name: string) {
  if (!isHarnessBuild) {
    return undefined
  }
  const value: unknown = Settings.get(name)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Anvil on the computer in harness builds; public network nodes otherwise. */
export const rpcUrl = isHarnessBuild
  ? (launchArgument('rpcUrl') ?? 'http://127.0.0.1:8545')
  : 'https://mainnet.base.org'
