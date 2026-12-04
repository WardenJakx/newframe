import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ImportRefused, openImport } from '../../import/importer.ts'
import { useImport } from '../../import/store.ts'
import { Button } from '../../ui/Button.tsx'
import { Input, TopBar } from '../../ui/Controls.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { color, radius, size, space } from '../../ui/theme.ts'

export default function ImportPassword() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  // Leaving the import, by finishing or by going back, drops the scanned code and what it opened to.
  useEffect(() => () => useImport.setState({ data: undefined, payload: undefined }), [])

  const unlock = async () => {
    const data = useImport.getState().data
    if (!data) {
      router.replace('/import/scan')
      return
    }
    setOpening(true)
    setError('')
    try {
      useImport.setState({ payload: await openImport(data, password) })
      // The desktop password is not kept once the code is open.
      setPassword('')
      router.push('/import/check')
    } catch (caught) {
      setError(caught instanceof ImportRefused ? caught.message : 'Could not open the code.')
    } finally {
      setOpening(false)
    }
  }

  return (
    <Screen
      footer={
        <Button
          label={opening ? 'Opening…' : 'Unlock'}
          onPress={() => void unlock()}
          disabled={opening || !password}
        />
      }
    >
      <TopBar title='Import' leading='back' onLeading={() => router.back()} />
      <View style={styles.middle}>
        <View style={styles.lock}>
          <Icon name='lock' />
        </View>
        <Text variant='heading' style={styles.center}>
          {'Enter your\nNewframe password'}
        </Text>
        <Text variant='supporting' tone='secondary' style={styles.center}>
          {'The one you use on your computer.\nIt is not kept on this phone.'}
        </Text>
      </View>
      <Input
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        placeholder='Newframe password'
        accessibilityLabel='Newframe password'
        testID='import-password'
        onSubmitEditing={() => void unlock()}
      />
      {error ? (
        <Text variant='supporting' tone='danger' testID='import-error'>
          {error}
        </Text>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  middle: { alignItems: 'center', gap: space[6], paddingTop: space[13] },
  lock: {
    width: size['avatar-large'],
    height: size['avatar-large'],
    borderRadius: radius.card,
    backgroundColor: color['bg-control'],
    alignItems: 'center',
    justifyContent: 'center'
  },
  center: { textAlign: 'center' }
})
