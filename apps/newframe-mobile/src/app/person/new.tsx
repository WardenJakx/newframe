import { AddressBookNameSchema } from '@newframe/schema/addressBook'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native'

import { ADDRESS_REFUSED, payableAddress } from '../../address.ts'
import { currencyInfo, deliveryChain, type Currency } from '../../currencies.ts'
import {
  refreshLocal,
  useHoldings,
  usePeople,
  useSelectedAccount,
  useYourCurrency
} from '../../data/queries.ts'
import { savePerson } from '../../db.ts'
import { networkOf, networks } from '../../networks.ts'
import { useDraft } from '../../pay/draft.ts'
import { Blockie, CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Input, Pill, TopBar } from '../../ui/Controls.tsx'
import { NetworkSheet, ReceiveCurrencySheet } from '../../ui/CurrencySheet.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

/**
 * Add or rename a person: scan or paste, then name. The currency starts as Your currency and can be changed, or set
 * back to follow it, before saving. Only the app prefills it (from review, Sent or a person's page), never a link.
 */
export default function NewPerson() {
  const router = useRouter()
  const prefill = useDraft((state) => state.newPerson)
  const existing = (usePeople().data ?? []).find(
    (person) => person.address === prefill?.address.toLowerCase()
  )
  const yours = useYourCurrency()
  const holdings = useHoldings(useSelectedAccount()?.address).data ?? []
  const [name, setName] = useState(prefill?.name ?? existing?.name ?? '')
  const [address, setAddress] = useState(prefill?.address ?? '')
  const [currency, setCurrency] = useState<Currency | null>(existing?.currency ?? null)
  const [chainId, setChainId] = useState<number | null>(existing?.chainId ?? null)
  const [sheet, setSheet] = useState<'currency' | 'network' | null>(null)
  // What was prefilled is used once.
  useEffect(() => () => useDraft.setState({ newPerson: undefined }), [])
  const checked = payableAddress(address)
  const shown = currency ?? yours
  // Never saved to be paid in a currency on a network that does not have it.
  const unpayable = deliveryChain(chainId, shown) === undefined
  const valid = checked !== undefined && AddressBookNameSchema.safeParse(name).success && !unpayable

  const save = () => {
    if (!checked) {
      return
    }
    const checksummed = checked
    savePerson({ address: checksummed, name: AddressBookNameSchema.parse(name), currency, chainId })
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
    <Screen>
      <TopBar
        title={existing ? 'Rename' : 'New person'}
        leading='close'
        onLeading={() => router.back()}
        action='scan'
        actionLabel='Scan'
        onAction={() => router.push('/scan')}
      />
      {/* One scroll view that moves clear of the keyboard: Save is its last row, so neither covers the other. */}
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps='handled'
        contentContainerStyle={styles.form}
      >
        <View style={styles.head}>
          {checked ? <Blockie address={address.trim()} avatar='avatar-hero' /> : null}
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
            returnKeyType='done'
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
            editable={!existing}
          />
          {address.trim().length >= 42 && !checked ? (
            <Text variant='supporting' tone='warning' testID='address-refused'>
              {ADDRESS_REFUSED}
            </Text>
          ) : null}
        </View>
        <View style={styles.field}>
          <Text variant='supporting' tone='muted'>
            Receives
          </Text>
          <Pill
            testID='new-person-currency'
            label={`${currencyInfo[shown].name}${currency ? '' : ' · Your currency'}`}
            leading={<CurrencyIcon currency={shown} avatar='avatar-small' />}
            caret
            onPress={() => {
              Keyboard.dismiss()
              setSheet('currency')
            }}
          />
          <Pill
            testID='new-person-network'
            label={`Network · ${networkOf(chainId ?? deliveryChain(null, shown) ?? networks[0].chainId).name}`}
            caret
            onPress={() => {
              Keyboard.dismiss()
              setSheet('network')
            }}
          />
        </View>
        {unpayable ? (
          <Text variant='supporting' tone='warning' testID='person-unpayable'>
            {`${currencyInfo[shown].name} is not on ${chainId === null ? 'any network Newframe pays on' : networkOf(chainId).name}. Choose another currency or network.`}
          </Text>
        ) : null}
        <Button label='Save' onPress={save} disabled={!valid} testID='save-person' />
      </ScrollView>
      {sheet === 'currency' ? (
        <ReceiveCurrencySheet
          overlay
          title={`${name.trim() || 'They'} receive${name.trim() ? 's' : ''}`}
          holdings={holdings}
          chainId={chainId}
          selected={currency}
          onClose={() => setSheet(null)}
          onFollowYours={() => {
            setCurrency(null)
            setSheet(null)
          }}
          onPick={(picked) => {
            setCurrency(picked)
            setSheet(null)
          }}
          onNetwork={setChainId}
        />
      ) : null}
      {sheet === 'network' ? (
        <NetworkSheet
          chainId={chainId}
          currency={shown}
          onClose={() => setSheet(null)}
          onPick={(picked) => {
            setChainId(picked)
            setSheet(null)
          }}
        />
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  form: { gap: space[10], paddingBottom: space[13] },
  head: { alignItems: 'center' },
  field: { gap: space[3] }
})
