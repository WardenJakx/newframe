import { AddressBookNameSchema } from '@newframe/schema/addressBook'
import { getAddress, isAddress } from 'ethers'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { CURRENCIES, currencyInfo, type Currency } from '../../currencies.ts'
import { refreshLocal, useYourCurrency } from '../../data/queries.ts'
import { savePerson } from '../../db.ts'
import { useDraft } from '../../pay/draft.ts'
import { Blockie, CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Input, Pill, TopBar } from '../../ui/Controls.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

/** Add a person: scan or paste, then name. The currency starts as Your currency and can be changed before saving. */
export default function NewPerson() {
  const router = useRouter()
  const params = useLocalSearchParams<{ address?: string; name?: string }>()
  const yours = useYourCurrency()
  const [name, setName] = useState(params.name ?? '')
  const [address, setAddress] = useState(params.address ?? '')
  const [currency, setCurrency] = useState<Currency | null>(null)
  const valid = isAddress(address.trim()) && AddressBookNameSchema.safeParse(name).success
  const shown = currency ?? yours

  const save = () => {
    const checksummed = getAddress(address.trim())
    savePerson({ address: checksummed, name: AddressBookNameSchema.parse(name), currency, chainId: null })
    // A review open for this address now shows the saved name and the green mark.
    const review = useDraft.getState().review
    if (review?.recipient.address.toLowerCase() === checksummed.toLowerCase()) {
      const recipient = { address: review.recipient.address, name: name.trim(), known: true }
      useDraft.setState({ recipient, review: { ...review, recipient } })
    }
    void refreshLocal()
    router.back()
  }

  return (
    <Screen footer={<Button label='Save' onPress={save} disabled={!valid} testID='save-person' />}>
      <TopBar
        title='New person'
        leading='close'
        onLeading={() => router.back()}
        action='scan'
        actionLabel='Scan'
        onAction={() => router.push('/scan')}
      />
      <View style={styles.head}>
        {isAddress(address.trim()) ? <Blockie address={address.trim()} avatar='avatar-hero' /> : null}
      </View>
      <View style={styles.field}>
        <Text variant='supporting' tone='muted'>
          Name
        </Text>
        <Input
          value={name}
          onChangeText={setName}
          placeholder='Name'
          accessibilityLabel='Name'
          testID='person-name'
        />
      </View>
      <View style={styles.field}>
        <Text variant='supporting' tone='muted'>
          Address
        </Text>
        <Input
          value={address}
          onChangeText={setAddress}
          placeholder='0x…'
          accessibilityLabel='Address'
          testID='person-address'
        />
      </View>
      <View style={styles.field}>
        <Text variant='supporting' tone='muted'>
          Receives
        </Text>
        <Pill
          label={`${currencyInfo[shown].name}${currency ? '' : ' · Your currency'}`}
          leading={<CurrencyIcon currency={shown} avatar='avatar-small' />}
          caret
          onPress={() => setCurrency(CURRENCIES[(CURRENCIES.indexOf(shown) + 1) % CURRENCIES.length])}
        />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({ head: { alignItems: 'center' }, field: { gap: space[3] } })
