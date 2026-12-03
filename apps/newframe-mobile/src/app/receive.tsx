import { setStringAsync } from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'

import { useSelectedAccount } from '../data/queries.ts'
import { shortAddress } from '../format.ts'
import { Button } from '../ui/Button.tsx'
import { TopBar } from '../ui/Controls.tsx'
import { Icon } from '../ui/Icon.tsx'
import { QrCode } from '../ui/QrCode.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { space } from '../ui/theme.ts'

/** Your code: anyone with a wallet can scan it. */
export default function Receive() {
  const router = useRouter()
  const account = useSelectedAccount()
  const [copied, setCopied] = useState(false)
  if (!account) {
    return null
  }
  return (
    <Screen
      footer={
        <View style={styles.buttons}>
          <View style={styles.button}>
            <Button
              label={copied ? 'Copied' : 'Copy'}
              appearance='subtle'
              icon={<Icon name='copy' />}
              onPress={() => void setStringAsync(account.address).then(() => setCopied(true))}
            />
          </View>
          <View style={styles.button}>
            <Button label='Set amount' onPress={() => router.push('/request')} />
          </View>
        </View>
      }
    >
      <TopBar
        title='Receive'
        leading='close'
        onLeading={() => router.back()}
        action='share'
        actionLabel='Share'
        onAction={() => void Share.share({ message: account.address })}
      />
      <View style={styles.middle}>
        <QrCode value={account.address} />
        <Text variant='control'>{account.name}</Text>
        <Text variant='code' tone='secondary' testID='receive-address'>
          {shortAddress(account.address)}
        </Text>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  middle: { alignItems: 'center', gap: space[4], paddingTop: space[10] },
  buttons: { flexDirection: 'row', gap: space[5] },
  button: { flex: 1 }
})
