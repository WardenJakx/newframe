import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'

import { currencyInfo, currencyOfToken } from '../../currencies.ts'
import { formatMoney, shortAddress } from '../../format.ts'
import { useDraft } from '../../pay/draft.ts'
import { usePayment } from '../../pay/execute.ts'
import { Amount } from '../../ui/Amount.tsx'
import { Blockie } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { color, radius, size, space } from '../../ui/theme.ts'

/** Sending, then Sent; a failure goes back to the amount for the same person, under the Could not send sheet. */
export default function Status() {
  const router = useRouter()
  const status = usePayment((state) => state.status)
  const failed = status?.state === 'failed'
  useEffect(() => {
    if (failed) {
      router.dismissTo('/send/amount')
      router.push('/send/failed')
    }
  }, [failed, router])
  if (!status || failed) {
    return null
  }
  const { review } = status
  const name = review.recipient.known ? (review.recipient.name ?? '') : shortAddress(review.recipient.address)
  const home = () => router.dismissAll()

  if (status.state === 'started' || status.state === 'sending') {
    const spent = currencyOfToken(review.spend.chainId, review.spend.address)
    return (
      <Screen footer={<Button label='Close' appearance='subtle' onPress={home} />}>
        <View style={styles.middle}>
          <Blockie address={review.recipient.address} avatar='avatar-large' />
          <Text variant='label' testID='payment-sending'>{`Sending to ${name}`}</Text>
          <Amount value={Number(review.amount)} currency={review.currency} />
          {review.conversion ? (
            <View style={styles.tag}>
              <Text variant='caption' tone='secondary'>
                {`Converting ${spent ? currencyInfo[spent].noun : review.spend.symbol} to ${currencyInfo[review.currency].noun}`}
              </Text>
            </View>
          ) : null}
          {status.state === 'sending' ? (
            <Text variant='supporting' tone='secondary' style={styles.center} testID='still-sending'>
              Still sending. It will show in Activity when it is done.
            </Text>
          ) : null}
        </View>
      </Screen>
    )
  }

  const short = status.state === 'short'
  const extra = Number(status.delivered) - Number(review.amount)
  // The extra is mentioned only when it is at least one shown unit, so never as €0.00.
  const shownUnit = 10 ** -currencyInfo[review.currency].places
  return (
    <Screen
      footer={
        review.recipient.known ? (
          <View style={styles.buttons}>
            <View style={styles.button}>
              <Button
                label='Receipt'
                appearance='subtle'
                onPress={() => router.push({ pathname: '/send/details', params: { receipt: '1' } })}
              />
            </View>
            <View style={styles.button}>
              <Button label='Done' onPress={home} testID='done' />
            </View>
          </View>
        ) : (
          <>
            <Button
              label='Name this address'
              icon={<Icon name='plus' tone='text-inverse' />}
              onPress={() => {
                useDraft.setState({ newPerson: { address: review.recipient.address, name: '' } })
                router.push('/person/new')
              }}
            />
            <Button label='Done' appearance='subtle' onPress={home} testID='done' />
          </>
        )
      }
    >
      <View style={styles.middle}>
        <View style={[styles.check, short && styles.warning]}>
          <Icon name={short ? 'alert' : 'check'} tone='text-inverse' />
        </View>
        <Text variant='label' testID='payment-sent'>{`${name} received`}</Text>
        <Amount value={Number(status.delivered)} currency={review.currency} testID='delivered' />
        {short ? (
          <Text variant='supporting' tone='danger' style={styles.center} testID='short'>
            {`Less than the ${formatMoney(Number(review.amount), review.currency)} you sent. Flash filled the order below its quote.`}
          </Text>
        ) : null}
        {!short && review.conversion && extra >= shownUnit ? (
          <Text variant='caption' tone='muted' style={styles.center}>
            {`The extra ${formatMoney(extra, review.currency)} from the conversion is theirs.`}
          </Text>
        ) : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[6] },
  tag: {
    paddingHorizontal: space[5],
    paddingVertical: space[2],
    borderRadius: radius.pill,
    backgroundColor: color['bg-hover']
  },
  check: {
    width: size.success,
    height: size.success,
    borderRadius: radius.pill,
    backgroundColor: color['action-primary'],
    alignItems: 'center',
    justifyContent: 'center'
  },
  warning: { backgroundColor: color['status-warning'] },
  buttons: { flexDirection: 'row', gap: space[5] },
  button: { flex: 1 },
  center: { textAlign: 'center' }
})
