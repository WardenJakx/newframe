import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { AppState, Pressable, StyleSheet, View } from 'react-native'

import { useSideValue } from '../../data/money.ts'
import { formatMoney } from '../../format.ts'
import { conversionReview } from '../../pay/build.ts'
import { costIsHigh } from '../../pay/cost.ts'
import { useDraft } from '../../pay/draft.ts'
import { pay, usePayment } from '../../pay/execute.ts'
import { useTransferFee } from '../../pay/fee.ts'
import { deliveryChain } from '../../pay/plan.ts'
import { renewAtOnce, renewEvery, reviewFreshness, type RenewalFailure } from '../../pay/renew.ts'
import { receivesLabel, spendText, type Review } from '../../pay/review.ts'
import { AddressMark } from '../../ui/AddressMark.tsx'
import { Amount } from '../../ui/Amount.tsx'
import { Blockie } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { holdingName } from '../../ui/Holding.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Card, KeyValue } from '../../ui/List.tsx'
import { Sheet } from '../../ui/Sheet.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

function useFeeText(review: Review | undefined) {
  const side = useSideValue()
  const fee = useTransferFee(review)
  if (review?.conversion) {
    return 'Included'
  }
  if (fee.isPending) {
    return 'Estimating…'
  }
  if (fee.isError || fee.data === null) {
    return 'Could not estimate'
  }
  const value = side.fromUsd(fee.data)
  if (value === undefined) {
    return 'Could not estimate'
  }
  return value < 0.01 ? `Less than ${formatMoney(0.01, side.currency)}` : side.format(fee.data)
}

/** Review shows who and how much; everything else is behind Details. */
export default function ReviewSheet() {
  const router = useRouter()
  const draft = useDraft()
  const paying = usePayment((state) => state.status?.state === 'started')
  const paid = usePayment((state) => state.status !== undefined && state.status.review === draft.review)
  // A conversion's quote is renewed every 15 seconds while the review is open, for the balance chosen to pay with.
  const payWithKey = draft.payWith ? `${draft.payWith.chainId}:${draft.payWith.address}` : undefined
  const converting = Boolean(draft.review?.conversion)
  // The quote's age, honestly: Pay waits for a renewal when it is old or the app was just in the background, and
  // for a moment after a renewal changed the cost.
  const [now, setNow] = useState(Date.now())
  const [resumedAt, setResumedAt] = useState<number | undefined>(undefined)
  const [changedAt, setChangedAt] = useState<number | undefined>(undefined)
  const [failed, setFailed] = useState<{ count: number; kind?: RenewalFailure }>({ count: 0 })
  // A press already handled: a double tap pays and opens the status screen once.
  const pressed = useRef(false)
  useEffect(() => {
    if (!payWithKey || !converting || paid) {
      return undefined
    }
    // Each trip to the background starts a new epoch: a renewal begun in the last one is thrown away.
    let epoch = 0
    const renewal = renewEvery(async () => {
      const started = epoch
      const { review, payWith, chainId } = useDraft.getState()
      if (!review || !payWith || usePayment.getState().status?.review === review) {
        return false
      }
      const renewed = await conversionReview(review, payWith, deliveryChain(chainId))
      if (renewed.kind !== 'ok') {
        setFailed((previous) => ({ count: previous.count + 1, kind: renewed.kind }))
        return false
      }
      // Once Pay is pressed, the review is what was signed: it is never replaced.
      if (
        started === epoch &&
        usePayment.getState().status?.review !== review &&
        useDraft.getState().review === review
      ) {
        if (renewed.review.spendAmount !== review.spendAmount) {
          setChangedAt(Date.now())
        }
        useDraft.setState({ review: renewed.review })
        setFailed({ count: 0 })
        return true
      }
      return false
    })
    const quotedAt = useDraft.getState().review?.conversion?.quotedAt
    if (quotedAt !== undefined && renewAtOnce(quotedAt, Date.now())) {
      renewal.now()
    }
    const clock = setInterval(() => setNow(Date.now()), 250)
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setResumedAt(Date.now())
        renewal.now()
      } else {
        epoch += 1
      }
    })
    return () => {
      renewal.stop()
      clearInterval(clock)
      foreground.remove()
    }
  }, [payWithKey, converting, paid])
  const review = draft.review
  const feeText = useFeeText(review)
  if (!review) {
    return null
  }
  const { recipient } = review
  const fresh = review.conversion
    ? reviewFreshness({
        quotedAt: review.conversion.quotedAt,
        now,
        resumedAt,
        changedAt,
        failures: failed.count,
        failure: failed.kind
      })
    : { payable: true, note: undefined }
  let caption: string | undefined
  if (recipient.known && draft.recipient?.scanned) {
    caption = 'In your address book'
  } else if (recipient.nameFromCode && !recipient.known) {
    caption = 'Name set by this code, not checked'
  } else if (!recipient.known) {
    caption = 'Not in your address book'
  }

  return (
    <Sheet>
      <View style={styles.who}>
        <Blockie address={recipient.address} avatar='avatar-large' />
        <Text variant='control' testID='review-name'>
          {recipient.known ? recipient.name : (recipient.nameFromCode ?? 'New address')}
        </Text>
        <AddressMark address={recipient.address} known={recipient.known} />
        {caption ? (
          <Text variant='supporting' tone='secondary' testID='review-caption'>
            {caption}
          </Text>
        ) : null}
        <Text variant='supporting' tone='secondary'>
          {receivesLabel(review)}
        </Text>
        <Amount value={Number(review.amount)} currency={review.currency} testID='review-amount' />
      </View>
      {recipient.known ? null : (
        <Button
          appearance='outlinedSelection'
          icon={<Icon name='plus' tone='action-primary' />}
          label={recipient.nameFromCode ? 'Save to your address book' : 'Name this address for next time'}
          onPress={() => {
            useDraft.setState({
              newPerson: { address: recipient.address, name: recipient.nameFromCode ?? '' }
            })
            router.push('/person/new')
          }}
        />
      )}
      <Card raised>
        <KeyValue label='You pay' value={spendText(review)} />
        {review.conversion ? (
          <Pressable accessibilityRole='button' onPress={() => router.back()}>
            <KeyValue label='Paid with' value={`${holdingName(review.spend)} ›`} divided />
          </Pressable>
        ) : null}
        <KeyValue label='Fee' value={feeText} divided />
      </Card>
      {costIsHigh(review) ? (
        <Text variant='supporting' tone='danger'>
          This conversion costs more than 1% by Flash's own prices.
        </Text>
      ) : null}
      {fresh.note ? (
        <Text variant='supporting' tone='warning' testID='price-not-updated'>
          {fresh.note}
        </Text>
      ) : null}
      <Button
        label={fresh.payable ? 'Pay' : 'Updating price…'}
        testID='pay'
        disabled={paying || !fresh.payable}
        icon={<Icon name='face' tone='text-inverse' />}
        onPress={() => {
          if (pressed.current) {
            return
          }
          pressed.current = true
          void pay(review)
          router.push('/send/status')
        }}
      />
      <Button label='Details' appearance='row' onPress={() => router.push('/send/details')} />
    </Sheet>
  )
}

const styles = StyleSheet.create({ who: { alignItems: 'center', gap: space[3] } })
