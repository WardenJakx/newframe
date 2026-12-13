import { useQuery } from '@tanstack/react-query'
import { useIsFocused, useRouter } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'

import { currencyInfo, deliveryChain } from '../../currencies.ts'
import { useSideValue } from '../../data/money.ts'
import { useHoldings, useSelectedAccount } from '../../data/queries.ts'
import { formatMoney } from '../../format.ts'
import { networkOf } from '../../networks.ts'
import { conversionReview, type ConversionResult } from '../../pay/build.ts'
import { costIsHigh } from '../../pay/cost.ts'
import { useDraft } from '../../pay/draft.ts'
import { payWithOptions } from '../../pay/plan.ts'
import { RENEW_MS } from '../../pay/renew.ts'
import { receivesTitle, spendText } from '../../pay/review.ts'
import { Amount } from '../../ui/Amount.tsx'
import { Button } from '../../ui/Button.tsx'
import { TopBar } from '../../ui/Controls.tsx'
import { HoldingIcon, holdingAmount, holdingName, onChain } from '../../ui/Holding.tsx'
import { Card, Row } from '../../ui/List.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

const SHOWN = 4

/** Flash's refusal for this balance, in plain words, under its name. */
function refusalText(result: ConversionResult | undefined) {
  if (result?.kind === 'too-small') {
    return 'Too small to convert on this network'
  }
  return result?.kind === 'no-route'
    ? 'Flash found no route between these networks for this payment'
    : undefined
}

function resultText(result: ConversionResult | undefined) {
  if (!result) {
    return '…'
  }
  switch (result.kind) {
    case 'ok':
      return spendText(result.review, true)
    case 'not-enough':
      return 'Not enough'
    case 'no-converge':
      return 'No price'
    case 'too-small':
    case 'no-route':
      return 'Not available'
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
  // Undefined when the person's network does not have the currency: nothing can pay it there.
  const delivery = deliveryChain(draft.chainId, draft.currency)
  // A balance pays through Flash only on a network whose Flash contract is pinned in this app.
  const options =
    delivery === undefined
      ? []
      : payWithOptions(holdings, draft.currency, delivery).filter(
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
      delivery === undefined
        ? Promise.resolve([])
        : Promise.all(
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
        <Text variant='supporting' tone='secondary'>{`${receivesTitle(recipient.name)} at least`}</Text>
        <Amount value={Number(draft.amount)} currency={draft.currency} />
      </View>
      {delivery === undefined ? (
        <Text variant='supporting' tone='warning' testID='not-on-network'>
          {`${currencyInfo[draft.currency].name} is not on ${draft.chainId === null ? 'any network Newframe pays on' : networkOf(draft.chainId).name}. Choose another currency or network.`}
        </Text>
      ) : null}
      <ScrollView>
        <Card>
          {shown.map((holding, index) => {
            const result = list.at(index)
            const review = result?.kind === 'ok' ? result.review : undefined
            const enough = !nothingCovers && result?.kind !== 'not-enough'
            const refusal = refusalText(result)
            const subtitle = refusal ?? `You have ${holdingAmount(holding)}`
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
                subtitle={subtitle}
                subtitleLabel={onChain(holding, subtitle)}
                subtitleTone={refusal ? 'warning' : 'muted'}
                value={nothingCovers ? undefined : resultText(result)}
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
  note: { paddingTop: space[8] }
})
