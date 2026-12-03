import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'

import { currencyInfo, currencyOfToken } from '../../currencies.ts'
import type { Holding } from '../../data/flash.ts'
import { useSideValue } from '../../data/money.ts'
import { useHoldings, useSelectedAccount } from '../../data/queries.ts'
import { formatMoney } from '../../format.ts'
import { conversionReview, costIsHigh } from '../../pay/build.ts'
import { useDraft } from '../../pay/draft.ts'
import { deliveryChain, payWithOptions } from '../../pay/plan.ts'
import { Amount } from '../../ui/Amount.tsx'
import { CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { TopBar } from '../../ui/Controls.tsx'
import { Card, Row } from '../../ui/List.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

export const holdingName = (holding: Holding) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency ? currencyInfo[currency].name : holding.symbol
}

/** Only when the payer does not hold the currency: one balance pays, and each choice shows what it would cost. */
export default function PayWith() {
  const router = useRouter()
  const draft = useDraft()
  const account = useSelectedAccount()
  const holdings = useHoldings(account?.address).data ?? []
  const side = useSideValue()
  const delivery = deliveryChain(draft.chainId)
  const options = payWithOptions(holdings, draft.currency, delivery).slice(0, 4)
  const recipient = draft.recipient
  // A new quote every 15 seconds while the payment is being set up.
  const reviews = useQuery({
    queryKey: [
      'pay-with',
      account?.address,
      recipient?.address,
      draft.currency,
      draft.amount,
      delivery,
      options.map((option) => `${option.chainId}:${option.address}`)
    ],
    enabled: Boolean(account && recipient),
    refetchInterval: 15_000,
    queryFn: () =>
      Promise.all(
        options.map((holding) =>
          conversionReview(
            {
              payer: { address: account?.address ?? '', name: account?.name },
              recipient: recipient ?? { address: '', known: false },
              currency: draft.currency,
              amount: draft.amount,
              note: draft.note
            },
            holding,
            delivery
          ).catch(() => null)
        )
      )
  })
  if (!recipient) {
    return null
  }
  const results = reviews.data ?? []
  const nothingCovers = reviews.isSuccess && results.every((review) => review === null)
  const largest = options[0]

  return (
    <Screen
      footer={nothingCovers ? <Button label='Change amount' onPress={() => router.back()} /> : undefined}
    >
      <TopBar title='Pay with' leading='back' onLeading={() => router.back()} />
      <View style={styles.header}>
        <Text
          variant='supporting'
          tone='secondary'
        >{`${recipient.name ?? 'They'} receive${recipient.name ? 's' : ''} at least`}</Text>
        <Amount value={Number(draft.amount)} currency={draft.currency} />
      </View>
      <ScrollView>
        <Card>
          {options.map((holding, index) => {
            const review = results[index]
            const currency = currencyOfToken(holding.chainId, holding.address)
            let cost: string | undefined
            if (review) {
              cost = currency
                ? formatMoney(Number(review.spendAmount), currency)
                : `${review.spendAmount} ${holding.symbol}`
            }
            let value = cost
            if (!review && !reviews.isSuccess) {
              value = '…'
            } else if (!review) {
              value = 'Not enough'
            }
            return (
              <Row
                key={`${holding.chainId}:${holding.address}`}
                divided={index > 0}
                testID={`pay-with-${holding.symbol}`}
                leading={currency ? <CurrencyIcon currency={currency} /> : undefined}
                title={holdingName(holding)}
                subtitle={`You have ${currency ? formatMoney(holding.balance, currency) : `${holding.amount} ${holding.symbol}`}`}
                value={value}
                valueTone={review && costIsHigh(review) ? 'danger' : 'primary'}
                detail={review ? side.format(Number(review.conversion?.quote.inputNotional)) : undefined}
                onPress={
                  review
                    ? () => {
                        useDraft.setState({ payWith: holding, review })
                        router.push('/send/review')
                      }
                    : undefined
                }
              />
            )
          })}
        </Card>
        {nothingCovers && options.length > 0 ? (
          <Text variant='supporting' tone='secondary' style={styles.note}>
            {`No single balance covers ${formatMoney(Number(draft.amount), draft.currency)}. The most you can send is about ${side.format(largest.usd)}, from ${holdingName(largest)}.`}
          </Text>
        ) : null}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', gap: space[2] },
  note: { paddingTop: space[8] }
})
