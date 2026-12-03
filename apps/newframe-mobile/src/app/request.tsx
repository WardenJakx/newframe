import { formatRequestCode } from '@newframe/schema/requestCode'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'

import { currencyInfo } from '../currencies.ts'
import { useSelectedAccount, useYourCurrency } from '../data/queries.ts'
import { Amount } from '../ui/Amount.tsx'
import { Button } from '../ui/Button.tsx'
import { Input, TopBar } from '../ui/Controls.tsx'
import { Icon } from '../ui/Icon.tsx'
import { Keypad, editAmount } from '../ui/Keypad.tsx'
import { QrCode } from '../ui/QrCode.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { color, radius, space } from '../ui/theme.ts'

/** Request an amount: the code carries amount, currency and note, so the payer only confirms. */
export default function Request() {
  const router = useRouter()
  const account = useSelectedAccount()
  const currency = useYourCurrency()
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(true)
  if (!account) {
    return null
  }
  const code = formatRequestCode({
    v: 1,
    recipient: account.address,
    currency,
    ...(amount ? { amount } : {}),
    ...(note ? { note } : {}),
    name: account.name
  })

  if (editing) {
    return (
      <Screen
        footer={<Button label='Show code' onPress={() => setEditing(false)} disabled={!Number(amount)} />}
      >
        <TopBar title='Request' leading='close' onLeading={() => router.back()} />
        <View style={styles.middle}>
          <Text variant='supporting' tone='secondary'>
            You receive
          </Text>
          <Text variant='amount'>{`${currencyInfo[currency].sign}${amount || '0'}${currencyInfo[currency].suffix}`}</Text>
        </View>
        <Input value={note} onChangeText={setNote} placeholder='Add a note' accessibilityLabel='Add a note' />
        <Keypad onKey={(key) => setAmount(editAmount(amount, key, currencyInfo[currency].places))} />
      </Screen>
    )
  }

  return (
    <Screen
      footer={
        <View style={styles.buttons}>
          <View style={styles.button}>
            <Button label='Edit' appearance='subtle' onPress={() => setEditing(true)} />
          </View>
          <View style={styles.button}>
            <Button
              label='Share'
              icon={<Icon name='share' tone='text-inverse' />}
              onPress={() => void Share.share({ message: code })}
            />
          </View>
        </View>
      }
    >
      <TopBar
        title='Request'
        leading='close'
        onLeading={() => router.back()}
        action='share'
        actionLabel='Share'
        onAction={() => void Share.share({ message: code })}
      />
      <View style={styles.middle}>
        <Text variant='supporting' tone='secondary'>
          You receive
        </Text>
        <Amount value={Number(amount)} currency={currency} />
        <QrCode value={code} />
        {note ? (
          <View style={styles.tag}>
            <Text variant='caption' tone='secondary'>
              {note}
            </Text>
          </View>
        ) : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  middle: { alignItems: 'center', gap: space[8], paddingTop: space[8] },
  buttons: { flexDirection: 'row', gap: space[5] },
  button: { flex: 1 },
  tag: {
    paddingHorizontal: space[5],
    paddingVertical: space[1],
    borderRadius: radius.pill,
    backgroundColor: color['bg-hover']
  }
})
