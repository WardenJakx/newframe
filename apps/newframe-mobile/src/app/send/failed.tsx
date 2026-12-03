import { useRouter } from 'expo-router'

import { useDraft } from '../../pay/draft.ts'
import { usePayment } from '../../pay/execute.ts'
import { Button } from '../../ui/Button.tsx'
import { Sheet } from '../../ui/Sheet.tsx'
import { Text } from '../../ui/Text.tsx'

/** Could not send, over the amount for the same person: Try again goes back to it. */
export default function Failed() {
  const router = useRouter()
  const status = usePayment((state) => state.status)
  const message = status?.state === 'failed' ? status.message : ''
  return (
    <Sheet onClose={() => router.dismissAll()}>
      <Text variant='control' testID='payment-failed'>
        The payment did not go through
      </Text>
      <Text variant='supporting' tone='secondary' testID='failure-message'>
        {message}
      </Text>
      <Button
        label='Try again'
        onPress={() => {
          useDraft.setState({ review: undefined })
          router.back()
        }}
      />
      <Button label='Close' appearance='ghost' onPress={() => router.dismissAll()} />
    </Sheet>
  )
}
