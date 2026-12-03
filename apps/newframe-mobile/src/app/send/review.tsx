import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { currencyOfToken } from '../../currencies.ts'
import { useSideValue } from '../../data/money.ts'
import { formatExact, formatMoney } from '../../format.ts'
import { conversionReview, costIsHigh } from '../../pay/build.ts'
import { useDraft } from '../../pay/draft.ts'
import { pay, usePayment } from '../../pay/execute.ts'
import { useTransferFee } from '../../pay/fee.ts'
import { deliveryChain } from '../../pay/plan.ts'
import { renewEvery } from '../../pay/renew.ts'
import { receivesLabel, type Review } from '../../pay/review.ts'
import { AddressMark } from '../../ui/AddressMark.tsx'
import { Amount } from '../../ui/Amount.tsx'
import { Blockie } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Card, KeyValue } from '../../ui/List.tsx'
import { Sheet } from '../../ui/Sheet.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'
import { holdingName } from './pay-with.tsx'

/** The amount spent, exactly, in its own currency or token. */
export const spentText = (review: Review) => {
  const currency = currencyOfToken(review.spend.chainId, review.spend.address)
  return currency ? formatExact(review.spendAmount, currency) : `${review.spendAmount} ${review.spend.symbol}`
}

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
  useEffect(() => {
    if (!payWithKey || !converting || paid) {
      return undefined
    }
    return renewEvery(async () => {
      const { review, payWith, chainId } = useDraft.getState()
      if (!review || !payWith || usePayment.getState().status?.review === review) {
        return
      }
      const renewed = await conversionReview(review, payWith, deliveryChain(chainId))
      // Once Pay is pressed, the review is what was signed: it is never replaced.
      if (
        renewed.kind === 'ok' &&
        usePayment.getState().status?.review !== review &&
        useDraft.getState().review === review
      ) {
        useDraft.setState({ review: renewed.review })
      }
    })
  }, [payWithKey, converting, paid])
  const review = draft.review
  const feeText = useFeeText(review)
  if (!review) {
    return null
  }
  const { recipient } = review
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
          appearance='ghost'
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
        <KeyValue label='You pay' value={spentText(review)} />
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
      <Button
        label='Pay'
        testID='pay'
        disabled={paying}
        icon={<Icon name='face' tone='text-inverse' />}
        onPress={() => {
          void pay(review)
          router.push('/send/status')
        }}
      />
      <Button label='Details' appearance='ghost' onPress={() => router.push('/send/details')} />
    </Sheet>
  )
}

const styles = StyleSheet.create({ who: { alignItems: 'center', gap: space[3] } })
