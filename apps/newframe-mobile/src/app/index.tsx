import { Redirect } from 'expo-router'

import { useAccounts } from '../data/queries.ts'

export default function Index() {
  const accounts = useAccounts()
  if (!accounts.data) {
    return null
  }
  return <Redirect href={accounts.data.length > 0 ? '/home' : '/welcome'} />
}
