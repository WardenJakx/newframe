import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { currencyOfToken } from '../../currencies.ts'
import { useSideValue } from '../../data/money.ts'
import { formatMoney } from '../../format.ts'
import { conversionReview, costIsHigh } from '../../pay/build.ts'
import { useDraft } from '../../pay/draft.ts'
import { pay } from '../../pay/execute.ts'
import { useTransferFee } from '../../pay/fee.ts'
import { deliveryChain } from '../../pay/plan.ts'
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

const spendText = (review: Review) => {
  const currency = currencyOfToken(review.spend.chainId, review.spend.address)
  return currency
    ? formatMoney(Number(review.spendAmount), currency)
    : `${review.spendAmount} ${review.spend.symbol}`
}

/** Review shows who and how much; everything else is behind Details. */
export default function ReviewSheet() {
  const router = useRouter()
  const draft = useDraft()
  const side = useSideValue()
  // A conversion's quote is renewed every 15 seconds while the review is open.
  useQuery({
    queryKey: ['review-quote', draft.review?.conversion?.quote.id, draft.payWith?.address],
    enabled: Boolean(draft.review?.conversion && draft.payWith),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const { review, payWith } = useDraft.getState()
      if (review && payWith) {
        const renewed = await conversionReview(review, payWith, deliveryChain(draft.chainId))
        if (renewed) {
          useDraft.setState({ review: renewed })
        }
      }
      return Date.now()
    }
  })
  const review = draft.review
  const fee = useTransferFee(review)
  if (!review) {
    return null
  }
  const { recipient } = review
  const feeText =
    fee.data !== undefined && fee.data !== null && fee.data >= 0.01
      ? side.format(fee.data)
      : 'Less than $0.01'
  let caption: string | undefined
  if (recipient.nameFromCode && !recipient.known) {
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
          <Text variant='supporting' tone='secondary'>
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
          onPress={() =>
            router.push({
              pathname: '/person/new',
              params: { address: recipient.address, name: recipient.nameFromCode ?? '' }
            })
          }
        />
      )}
      <Card raised>
        <KeyValue label='You pay' value={spendText(review)} />
        {review.conversion ? (
          <KeyValue
            label='Paid with'
            value={`${holdingName({ ...review.spend, balance: 0, amount: '', usd: 0, imageUrl: '' })} ›`}
            divided
          />
        ) : null}
        <KeyValue label='Fee' value={review.conversion ? 'Included' : feeText} divided />
      </Card>
      {costIsHigh(review) ? (
        <Text variant='supporting' tone='danger'>
          This conversion costs more than 1% by Flash's own prices.
        </Text>
      ) : null}
      <Button
        label='Pay'
        testID='pay'
        icon={<Icon name='face' tone='text-inverse' />}
        onPress={() => {
          void pay(review)
          router.dismissAll()
          router.push('/send/status')
        }}
      />
      <Button label='Details' appearance='ghost' onPress={() => router.push('/send/details')} />
    </Sheet>
  )
}

const styles = StyleSheet.create({ who: { alignItems: 'center', gap: space[3] } })
