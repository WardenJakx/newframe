import { useQuery } from '@tanstack/react-query'
import { useIsFocused, useRouter } from 'expo-router'
import { Image, ScrollView, StyleSheet, View } from 'react-native'

import { currencyInfo, currencyOfToken } from '../../currencies.ts'
import type { Holding } from '../../data/flash.ts'
import { useSideValue } from '../../data/money.ts'
import { useHoldings, useSelectedAccount } from '../../data/queries.ts'
import { formatExact, formatMoney } from '../../format.ts'
import { networkOf } from '../../networks.ts'
import { conversionReview, costIsHigh, type ConversionResult } from '../../pay/build.ts'
import { useDraft } from '../../pay/draft.ts'
import { deliveryChain, payWithOptions } from '../../pay/plan.ts'
import { RENEW_MS } from '../../pay/renew.ts'
import { Amount } from '../../ui/Amount.tsx'
import { CurrencyIcon } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { TopBar } from '../../ui/Controls.tsx'
import { Card, Row } from '../../ui/List.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { radius, size, space } from '../../ui/theme.ts'

const SHOWN = 4

export const holdingName = (holding: Pick<Holding, 'chainId' | 'address' | 'symbol'>) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency ? currencyInfo[currency].name : holding.symbol
}

/** The holding's picture: one of the five currency icons, or the image Flash returns for any other token. */
export function HoldingIcon({ holding }: { holding: Holding }) {
  const currency = currencyOfToken(holding.chainId, holding.address)
  if (currency) {
    return <CurrencyIcon currency={currency} />
  }
  return holding.imageUrl ? (
    <Image accessibilityIgnoresInvertColors source={{ uri: holding.imageUrl }} style={styles.image} />
  ) : (
    <View style={styles.image} />
  )
}

export const holdingAmount = (holding: Holding) => {
  const currency = currencyOfToken(holding.chainId, holding.address)
  return currency ? formatMoney(holding.balance, currency) : `${holding.amount} ${holding.symbol}`
}

function resultText(result: ConversionResult | undefined, holding: Holding) {
  if (!result) {
    return '…'
  }
  switch (result.kind) {
    case 'ok': {
      const currency = currencyOfToken(holding.chainId, holding.address)
      return currency
        ? formatExact(result.review.spendAmount, currency)
        : `${result.review.spendAmount} ${holding.symbol}`
    }
    case 'not-enough':
      return 'Not enough'
    case 'no-converge':
      return 'No price'
    case 'error':
      return 'Flash did not answer'
  }
}

/** Only when the payer does not hold the currency: one balance pays, and each choice shows what it would cost. */
export default function PayWith() {
  const router = useRouter()
  const draft = useDraft()
  const account = useSelectedAccount()
  const holdings = useHoldings(account?.address).data ?? []
  const side = useSideValue()
  const delivery = deliveryChain(draft.chainId)
  // A balance pays through Flash only on a network whose Flash contract is pinned in this app.
  const options = payWithOptions(holdings, draft.currency, delivery).filter(
    (holding) => networkOf(holding.chainId).flashContract !== undefined
  )
  const shown = options.slice(0, SHOWN)
  const rest = options.slice(SHOWN)
  const recipient = draft.recipient
  // A new quote every 15 seconds while this screen is in front; not under Review, which renews its own.
  const focused = useIsFocused()
  const results = useQuery({
    queryKey: [
      'pay-with',
      account?.address,
      recipient?.address,
      draft.currency,
      draft.amount,
      delivery,
      shown.map((option) => `${option.chainId}:${option.address}`)
    ],
    enabled: Boolean(account && recipient),
    refetchInterval: focused ? RENEW_MS : false,
    queryFn: () =>
      Promise.all(
        shown.map((holding) =>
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
          )
        )
      )
  })
  if (!recipient) {
    return null
  }
  const list = results.data ?? []
  const nothingCovers = results.isSuccess && list.every((result) => result.kind === 'not-enough')
  const largest = options.at(0)
  const typedUsd = side.toUsd(Number(draft.amount), draft.currency)

  return (
    <Screen
      footer={nothingCovers ? <Button label='Change amount' onPress={() => router.back()} /> : undefined}
    >
      <TopBar title='Pay with' leading='back' onLeading={() => router.back()} />
      <View style={styles.header}>
        <Text
          variant='supporting'
          tone='secondary'
        >{`${recipient.name ?? recipient.nameFromCode ?? 'They'} receive${recipient.name ? 's' : ''} at least`}</Text>
        <Amount value={Number(draft.amount)} currency={draft.currency} />
      </View>
      <ScrollView>
        <Card>
          {shown.map((holding, index) => {
            const result = list.at(index)
            const review = result?.kind === 'ok' ? result.review : undefined
            const enough = !nothingCovers && result?.kind !== 'not-enough'
            let costDetail: string | undefined
            if (nothingCovers) {
              costDetail = 'Not enough'
            } else if (review) {
              // The side value is approximate; the cost above it is exact.
              costDetail = `≈ ${side.format(Number(review.conversion?.quote.inputNotional))}`
            }
            return (
              <Row
                key={`${holding.chainId}:${holding.address}`}
                divided={index > 0}
                testID={`pay-with-${holding.symbol}`}
                leading={<HoldingIcon holding={holding} />}
                title={holdingName(holding)}
                subtitle={`You have ${holdingAmount(holding)}`}
                value={nothingCovers ? undefined : resultText(result, holding)}
                detail={costDetail}
                valueTone={review && costIsHigh(review) ? 'danger' : 'primary'}
                onPress={
                  review && enough
                    ? () => {
                        useDraft.setState({ payWith: holding, review })
                        router.push('/send/review')
                      }
                    : undefined
                }
              />
            )
          })}
          {rest.length > 0 ? (
            <Row
              divided
              title={`${rest.length} more`}
              subtitle={
                typedUsd !== undefined && rest.every((holding) => holding.usd < typedUsd)
                  ? 'Too small for this payment'
                  : undefined
              }
            />
          ) : null}
        </Card>
        {nothingCovers && largest ? (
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
  note: { paddingTop: space[8] },
  image: { width: size.avatar, height: size.avatar, borderRadius: radius.pill }
})
