import { useLocalSearchParams, useRouter } from 'expo-router'

import { useDraft } from '../../pay/draft.ts'
import { usePayment } from '../../pay/execute.ts'
import { detailRows } from '../../pay/review.ts'
import { Button } from '../../ui/Button.tsx'
import { Card, KeyValue } from '../../ui/List.tsx'
import { Sheet } from '../../ui/Sheet.tsx'
import { Text } from '../../ui/Text.tsx'

/** Only behind a tap. Every row is read from what will be signed. */
export default function Details() {
  const router = useRouter()
  const draftReview = useDraft((state) => state.review)
  const paid = usePayment((state) => state.status?.review)
  // From Sent, the receipt: exactly what was paid.
  const { receipt } = useLocalSearchParams<{ receipt?: string }>()
  const review = receipt ? paid : draftReview
  if (!review) {
    return null
  }
  return (
    <Sheet>
      <Text variant='control'>Details</Text>
      <Card raised>
        {detailRows(review).map(([label, value], index) => (
          <KeyValue
            key={label}
            label={label}
            value={value}
            mono={label !== 'From' && label !== 'Converted by'}
            divided={index > 0}
          />
        ))}
      </Card>
      <Button label='Done' appearance='subtle' onPress={() => router.back()} testID='details-done' />
    </Sheet>
  )
}
