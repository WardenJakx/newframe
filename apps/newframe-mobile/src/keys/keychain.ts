import { getGenericPassword, resetGenericPassword, setGenericPassword } from 'react-native-keychain'

import { keyReadOptions, keyService, keyWriteOptions } from './keychainOptions.ts'

/** The one message for any failed key read: a cancel, a face not recognized, a key iOS dropped. */
export const KEY_UNAVAILABLE = 'Not sent. Face ID did not unlock this account.'

export async function storeKey(address: string, privateKey: string) {
  if (!(await setGenericPassword(address.toLowerCase(), privateKey, keyWriteOptions(address)))) {
    throw new Error('Could not save the key on this phone.')
  }
}

/** Raises the Face ID sheet. Returns the key, or throws `KEY_UNAVAILABLE` and nothing else. */
export async function readKey(address: string) {
  try {
    const item = await getGenericPassword(keyReadOptions(address))
    if (item && item.username === address.toLowerCase()) {
      return item.password
    }
  } catch {
    // Every failure reads the same; the Keychain's own text never reaches the screen.
  }
  throw new Error(KEY_UNAVAILABLE)
}

export async function deleteKey(address: string) {
  await resetGenericPassword({ service: keyService(address), cloudSync: false })
}
