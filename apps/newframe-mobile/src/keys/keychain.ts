import {
  getGenericPassword,
  hasGenericPassword,
  resetGenericPassword,
  setGenericPassword
} from 'react-native-keychain'

import { keyReadOptions, keyService, keyWriteOptions } from './keychainOptions.ts'

/** The one message for any failed key read: a cancel, a face not recognized, a key iOS dropped. */
const KEY_UNAVAILABLE = 'Not sent. Face ID did not unlock this account.'

const KEY_NOT_SAVED = 'Could not save the key on this phone.'

export async function storeKey(address: string, privateKey: string) {
  const saved = await setGenericPassword(address.toLowerCase(), privateKey, keyWriteOptions(address)).catch(
    () => false
  )
  if (!saved) {
    throw new Error(KEY_NOT_SAVED)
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

/** Whether a key is stored for the address; reads no secret and raises no Face ID sheet. */
export function hasKey(address: string) {
  return hasGenericPassword({ service: keyService(address), cloudSync: false })
}

export async function deleteKey(address: string) {
  await resetGenericPassword({ service: keyService(address), cloudSync: false })
}
