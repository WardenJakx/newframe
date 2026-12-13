import { QueryClient, useQuery } from '@tanstack/react-query'

import { OFFERED_CURRENCIES, type Currency } from '../currencies.ts'
import { getSetting, listAccounts, listActivity, listPeople, setSetting, type Account } from '../db.ts'
import { loadHoldings, type Holding } from './flash.ts'
import { usePrices } from './prices.ts'
import { priceCurrencies } from './pricing.ts'

const savedPrices = getSetting('prices')
if (savedPrices) {
  usePrices.setState(JSON.parse(savedPrices) as ReturnType<typeof usePrices.getState>)
}
usePrices.subscribe((state) => setSetting('prices', JSON.stringify(state)))

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })
// A balance is read again only when asked (pull, return to the app, after a payment) or once 30 s old, not by every
// screen that shows it: each read can quote prices, and a payment's own Flash calls must not wait behind them.
queryClient.setQueryDefaults(['holdings'], { staleTime: 30_000, refetchOnWindowFocus: 'always' })

/** Re-read everything this phone stores after a write. */
export const refreshLocal = () => queryClient.invalidateQueries({ queryKey: ['local'] })

export const useAccounts = () => useQuery({ queryKey: ['local', 'accounts'], queryFn: listAccounts })
export const usePeople = () => useQuery({ queryKey: ['local', 'people'], queryFn: listPeople })
export const useActivity = () => useQuery({ queryKey: ['local', 'activity'], queryFn: listActivity })

export const canSend = (account: Pick<Account, 'type'>) => account.type === 'hot'

/** The saved Your currency; the dollar when none is saved or this build does not offer the saved one. */
export function savedCurrency(): Currency {
  const saved = getSetting('currency')
  return OFFERED_CURRENCIES.find((currency) => currency === saved) ?? 'USD'
}

/** Your currency: the unit for the balance and side values, and where new payments and people start. */
export function useYourCurrency(): Currency {
  return useQuery({ queryKey: ['local', 'currency'], queryFn: savedCurrency }).data ?? 'USD'
}

/** Your name: what people who scan your codes see, whichever account receives. Undefined until you set it. */
export function useYourName(): string | undefined {
  return (
    useQuery({ queryKey: ['local', 'name'], queryFn: () => getSetting('name') ?? null }).data ?? undefined
  )
}

/** The account that pays: the one chosen in Accounts, else the first that can send. */
export function useSelectedAccount(): Account | undefined {
  const accounts = useAccounts().data ?? []
  const chosen = useQuery({ queryKey: ['local', 'account'], queryFn: () => getSetting('account') ?? '' }).data
  return accounts.find((account) => account.address === chosen) ?? accounts.find(canSend) ?? accounts[0]
}

/** The selected account's payments: each account has its own activity, as it has its own balance. */
export function useAccountActivity() {
  const account = useSelectedAccount()
  const rows = useActivity().data ?? []
  return account ? rows.filter((row) => row.account === account.address) : []
}

/** Names for addresses: the people in the address book and this phone's own accounts. */
export function useNames() {
  const people = usePeople().data ?? []
  const accounts = useAccounts().data ?? []
  return [...accounts.map(({ address, name }) => ({ address, name, own: true })), ...people]
}

const savedHoldings = (account: string) => {
  const saved = getSetting(`holdings:${account}`)
  return saved ? (JSON.parse(saved) as Holding[]) : undefined
}

/**
 * One account's holdings, read and priced the same wherever they show: Home, Balance, Accounts. Each read is saved, as
 * the desktop keeps its balances, and shown at once on the next launch while Flash is read again.
 */
export const holdingsQuery = (account: string) => ({
  queryKey: ['holdings', account],
  queryFn: async () => {
    const holdings = await loadHoldings(account)
    setSetting(`holdings:${account}`, JSON.stringify(holdings))
    void priceCurrencies(account, holdings, { yours: savedCurrency() })
    return holdings
  },
  initialData: () => savedHoldings(account),
  // A saved read is as old as a read can be: Flash is asked again at once.
  initialDataUpdatedAt: 0
})

/** Holdings to show: the saved read until Flash answers. */
export function useShownHoldings(account: string | undefined) {
  return useQuery({ ...holdingsQuery(account ?? ''), enabled: Boolean(account) })
}

/** Holdings to pay from: only what Flash said since launch, never a saved read. */
export function useHoldings(account: string | undefined) {
  const query = useShownHoldings(account)
  return query.dataUpdatedAt > 0 ? query : { ...query, data: undefined }
}
