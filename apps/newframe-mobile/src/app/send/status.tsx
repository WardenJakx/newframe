import { useRouter } from 'expo-router'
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
import { Sheet } from '../../ui/Sheet.tsx'
import { Text } from '../../ui/Text.tsx'
import { color, radius, size, space } from '../../ui/theme.ts'

/** Sending, Sent, or Could not send. The payment finishes in the background if the person leaves. */
export default function Status() {
  const router = useRouter()
  const status = usePayment((state) => state.status)
  if (!status) {
    return null
  }
  const { review } = status
  const name = review.recipient.known ? (review.recipient.name ?? '') : shortAddress(review.recipient.address)
  const home = () => router.dismissAll()

  if (status.state === 'failed') {
    return (
      <Sheet onClose={home}>
        <Text variant='control' testID='payment-failed'>
          The payment did not go through
        </Text>
        <Text variant='supporting' tone='secondary' testID='failure-message'>
          {status.message}
        </Text>
        <Button
          label='Try again'
          onPress={() => {
            useDraft.setState({ review: undefined })
            router.back()
          }}
        />
        <Button label='Close' appearance='subtle' onPress={home} />
      </Sheet>
    )
  }

  if (status.state === 'sending') {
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
        </View>
      </Screen>
    )
  }

  const extra = Number(status.delivered) - Number(review.amount)
  return (
    <Screen
      footer={
        review.recipient.known ? (
          <View style={styles.buttons}>
            <View style={styles.button}>
              <Button label='Receipt' appearance='subtle' onPress={() => router.push('/send/details')} />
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
              onPress={() =>
                router.push({ pathname: '/person/new', params: { address: review.recipient.address } })
              }
            />
            <Button label='Done' appearance='subtle' onPress={home} testID='done' />
          </>
        )
      }
    >
      <View style={styles.middle}>
        <View style={styles.check}>
          <Icon name='check' tone='text-inverse' />
        </View>
        <Text variant='label' testID='payment-sent'>{`${name} received`}</Text>
        <Amount value={Number(status.delivered)} currency={review.currency} testID='delivered' />
        {review.conversion && extra > 0 ? (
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
  buttons: { flexDirection: 'row', gap: space[5] },
  button: { flex: 1 },
  center: { textAlign: 'center' }
})
