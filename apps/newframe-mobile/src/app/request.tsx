import { formatRequestCode } from '@newframe/schema/requestCode'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'

import { parseAmount } from '../address.ts'
import { OFFERED_CURRENCIES, currencyInfo, type Currency } from '../currencies.ts'
import { useSelectedAccount, useYourCurrency, useYourName } from '../data/queries.ts'
import { groupTyped } from '../format.ts'
import { Amount } from '../ui/Amount.tsx'
import { AmountEntry } from '../ui/AmountEntry.tsx'
import { CurrencyIcon } from '../ui/Avatar.tsx'
import { Button } from '../ui/Button.tsx'
import { Pill, TopBar } from '../ui/Controls.tsx'
import { ReceiveCurrencySheet } from '../ui/CurrencySheet.tsx'
import { Icon } from '../ui/Icon.tsx'
import { editAmount } from '../ui/Keypad.tsx'
import { QrCode } from '../ui/QrCode.tsx'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'
import { color, radius, space } from '../ui/theme.ts'

/** Request an amount: the code carries amount, currency, note and your name, so the payer only confirms. */
export default function Request() {
  const router = useRouter()
  const account = useSelectedAccount()
  const yours = useYourCurrency()
  const name = useYourName()
  const params = useLocalSearchParams<{ currency?: Currency }>()
  const [currency, setCurrency] = useState<Currency>(
    OFFERED_CURRENCIES.find((candidate) => candidate === params.currency) ?? yours
  )
  const [choosing, setChoosing] = useState(false)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(true)
  const [noting, setNoting] = useState(false)
  if (!account) {
    return null
  }
  const code = formatRequestCode({
    v: 1,
    recipient: account.address,
    currency,
    ...(parseAmount(amount) ? { amount: parseAmount(amount) } : {}),
    ...(note ? { note } : {}),
    // Your name, never the account's: the payer sees who asks, not which of your accounts receives.
    ...(name ? { name } : {})
  })

  if (editing) {
    return (
      <Screen
        footer={
          noting ? undefined : (
            <Button label='Show code' onPress={() => setEditing(false)} disabled={!Number(amount)} />
          )
        }
      >
        <TopBar title='Request' leading='close' onLeading={() => router.back()} />
        <AmountEntry
          amount={
            <>
              <Text variant='supporting' tone='secondary'>
                You receive
              </Text>
              <Text variant='amount'>{`${currencyInfo[currency].sign}${groupTyped(amount || '0')}${currencyInfo[currency].suffix}`}</Text>
              <Pill
                testID='request-currency'
                label={currencyInfo[currency].name}
                leading={<CurrencyIcon currency={currency} avatar='avatar-small' />}
                caret
                onPress={() => setChoosing(true)}
              />
            </>
          }
          note={note}
          onNote={setNote}
          onKey={(key) => setAmount(editAmount(amount, key, currencyInfo[currency].places))}
          noting={noting}
          onNoting={setNoting}
          noteTestID='request-note'
        />
        {choosing ? (
          <ReceiveCurrencySheet
            overlay
            title='You receive'
            holdings={[]}
            chainId={null}
            selected={currency}
            onClose={() => setChoosing(false)}
            onPick={(picked) => {
              setCurrency(picked)
              setAmount('')
              setChoosing(false)
            }}
          />
        ) : null}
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
        {name ? <Text variant='control'>{name}</Text> : null}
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
