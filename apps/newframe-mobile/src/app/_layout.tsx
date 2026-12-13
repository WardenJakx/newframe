import { QueryClientProvider, focusManager } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { AppState } from 'react-native'

import { queryClient, useAccounts } from '../data/queries.ts'
import { useReceivedPayments } from '../data/received.ts'
import { useReconcileSending } from '../pay/execute.ts'
import { color } from '../ui/theme.ts'

// Balances and prices load again whenever the app comes back to the front.
function useRefetchOnReturn() {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      focusManager.setFocused(state === 'active')
    )
    return () => subscription.remove()
  }, [])
}

function Watchers() {
  useReceivedPayments(useAccounts().data ?? [])
  useReconcileSending()
  return null
}

const sheet = {
  presentation: 'transparentModal',
  animation: 'fade',
  contentStyle: { backgroundColor: 'transparent' }
} as const

export default function Layout() {
  useRefetchOnReturn()
  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style='light' />
      <Watchers />
      {/* One screen whose content changes in place: nothing slides in. Sheets fade in over it. */}
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'none',
          contentStyle: { backgroundColor: color['bg-primary'] }
        }}
      >
        <Stack.Screen name='currency' options={sheet} />
        <Stack.Screen name='accounts' options={sheet} />
        <Stack.Screen name='your-name' options={sheet} />
        <Stack.Screen name='send/currency' options={sheet} />
        <Stack.Screen name='send/review' options={sheet} />
        <Stack.Screen name='send/details' options={sheet} />
        <Stack.Screen name='send/failed' options={sheet} />
        <Stack.Screen name='person/currency' options={sheet} />
        <Stack.Screen name='scan' options={{ presentation: 'fullScreenModal' }} />
      </Stack>
    </QueryClientProvider>
  )
}
