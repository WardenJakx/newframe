import type { GetOptions, SetOptions } from 'react-native-keychain'
import { ACCESS_CONTROL, ACCESSIBLE } from 'react-native-keychain/lib/module/enums.js'

export const keyService = (address: string) => `sh.newframe.mobile.key.${address.toLowerCase()}`

/** This device only, never in a backup, and Face ID of the faces enrolled today for every read. */
export const keyWriteOptions = (address: string) =>
  ({
    service: keyService(address),
    accessible: ACCESSIBLE.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
    accessControl: ACCESS_CONTROL.BIOMETRY_CURRENT_SET,
    cloudSync: false
  }) satisfies SetOptions

export const keyReadOptions = (address: string) =>
  ({
    service: keyService(address),
    accessControl: ACCESS_CONTROL.BIOMETRY_CURRENT_SET,
    cloudSync: false,
    authenticationPrompt: { title: 'Confirm payment' }
  }) satisfies GetOptions
