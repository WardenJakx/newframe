import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { canSend, useAccounts } from '../../data/queries.ts'
import { useImport } from '../../import/store.ts'
import { readKey } from '../../keys/keychain.ts'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { color, radius, size, space } from '../../ui/theme.ts'

/** Keys are already behind Face ID; this reads one once so the person sees the sheet before their first payment. */
export default function ImportFaceId() {
  const router = useRouter()
  const account = (useAccounts().data ?? []).find(canSend)
  const [error, setError] = useState('')
  // The scanned code and what it opened to are not kept once the import is done.
  useEffect(() => useImport.setState({ data: undefined, payload: undefined }), [])

  const turnOn = async () => {
    try {
      if (account) {
        await readKey(account.address)
      }
      // Home alone: the import's screens (and Welcome or the Accounts sheet it began from) are left behind, so no swipe
      // back from Home or People lands on an emptied import.
      if (router.canDismiss()) {
        router.dismissAll()
      }
      router.replace('/home')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  return (
    <Screen footer={<Button label='Turn on Face ID' onPress={() => void turnOn()} />}>
      <View style={styles.middle}>
        <View style={styles.badge}>
          <Icon name='face' />
        </View>
        <Text variant='heading'>Pay with Face ID</Text>
        <Text variant='supporting' tone='secondary' style={styles.center}>
          {'You confirm every payment.\nKeys never leave this phone.'}
        </Text>
        {error ? (
          <Text variant='supporting' tone='danger'>
            {error}
          </Text>
        ) : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[6] },
  badge: {
    width: size['avatar-large'],
    height: size['avatar-large'],
    borderRadius: radius.card,
    backgroundColor: color['bg-control'],
    alignItems: 'center',
    justifyContent: 'center'
  },
  center: { textAlign: 'center' }
})
