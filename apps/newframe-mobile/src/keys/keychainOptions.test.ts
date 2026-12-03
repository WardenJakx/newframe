import { describe, expect, it } from 'bun:test'

import { ACCESS_CONTROL, ACCESSIBLE } from 'react-native-keychain/lib/module/enums.js'

import { keyReadOptions, keyWriteOptions } from './keychainOptions.ts'

const address = '0x00000000000000000000000000000000000000Aa'

describe('Keychain options', () => {
  it('stores keys for this device only, behind Face ID of the faces enrolled now', () => {
    expect(keyWriteOptions(address)).toEqual({
      service: 'sh.newframe.mobile.key.0x00000000000000000000000000000000000000aa',
      accessible: ACCESSIBLE.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
      accessControl: ACCESS_CONTROL.BIOMETRY_CURRENT_SET,
      cloudSync: false
    })
    expect(String(keyWriteOptions(address).accessible)).toBe('AccessibleWhenPasscodeSetThisDeviceOnly')
    expect(String(keyWriteOptions(address).accessControl)).toBe('BiometryCurrentSet')
  })

  it('reads the same item with the same access control', () => {
    expect(keyReadOptions(address)).toEqual({
      service: keyWriteOptions(address).service,
      accessControl: ACCESS_CONTROL.BIOMETRY_CURRENT_SET,
      cloudSync: false,
      authenticationPrompt: { title: 'Confirm payment' }
    })
  })
})
