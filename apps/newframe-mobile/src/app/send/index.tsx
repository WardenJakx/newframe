import { useQuery } from '@tanstack/react-query'
import { JsonRpcProvider, getAddress, isAddress } from 'ethers'
import { getStringAsync } from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'

import { rpcUrl } from '../../config.ts'
import { useActivity, usePeople, useYourCurrency } from '../../data/queries.ts'
import type { Person } from '../../db.ts'
import { relativeTime, shortAddress } from '../../format.ts'
import { networks } from '../../networks.ts'
import { startDraft } from '../../pay/draft.ts'
import { useOpenCode } from '../../pay/openCode.ts'
import { readScan } from '../../scan.ts'
import { Blockie } from '../../ui/Avatar.tsx'
import { Input, TopBar } from '../../ui/Controls.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Row } from '../../ui/List.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

const ETHEREUM = 1

/** An ENS name, resolved on Ethereum. Off when this build pays on no Ethereum network. */
function useEnsName(name: string) {
  const enabled =
    /^[a-z0-9-]+(\.[a-z0-9-]+)*\.eth$/i.test(name) && networks.some((network) => network.chainId === ETHEREUM)
  return useQuery({
    queryKey: ['ens', name.toLowerCase()],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const provider = new JsonRpcProvider(rpcUrl(ETHEREUM), ETHEREUM, { staticNetwork: true })
      try {
        return await provider.resolveName(name)
      } finally {
        provider.destroy()
      }
    }
  }).data
}

/** Who: name, ENS name or address in one field. Recents first; a copied address is the first row. */
export default function Who() {
  const router = useRouter()
  const people = usePeople().data ?? []
  const activity = useActivity().data ?? []
  const yours = useYourCurrency()
  const openCode = useOpenCode()
  const [query, setQuery] = useState('')
  const typed = query.trim()
  const copied = useQuery({
    queryKey: ['clipboard'],
    queryFn: () => getStringAsync(),
    staleTime: 0
  }).data?.trim()
  const resolved = useEnsName(typed)

  const choose = (address: string, person?: Person) => {
    startDraft(
      person ? { address: person.address, name: person.name, known: true } : { address, known: false },
      person?.currency ?? yours,
      person?.chainId ?? null
    )
    router.push('/send/amount')
  }
  const personOf = (address: string) => people.find((person) => person.address === address.toLowerCase())

  // A pasted Newframe request link is handled like a scanned one.
  const pastedCode = typed.startsWith('newframe:') ? readScan(typed) : undefined
  const matches = people.filter(
    (person) =>
      person.name.toLowerCase().includes(typed.toLowerCase()) || person.address.includes(typed.toLowerCase())
  )
  const lastPaid = new Map<string, number>()
  for (const row of activity) {
    if (row.kind === 'sent' && row.status === 'sent' && !lastPaid.has(row.counterparty)) {
      lastPaid.set(row.counterparty, row.createdAt)
    }
  }
  const recent = [...lastPaid.keys()]
    .map((address) => personOf(address))
    .filter((person): person is Person => person !== undefined && matches.includes(person))
    .slice(0, 3)
  const pasted = isAddress(typed) ? getAddress(typed) : (resolved ?? undefined)
  const clipboardAddress = !typed && copied && isAddress(copied) ? getAddress(copied) : undefined

  const personRow =
    (prefix: string, when?: (person: Person) => string) => (person: Person, index: number) => (
      <Row
        key={person.address}
        divided={index > 0}
        testID={`${prefix}-${person.name}`}
        leading={<Blockie address={person.address} />}
        title={person.name}
        subtitle={when ? `${shortAddress(person.address)} · ${when(person)}` : shortAddress(person.address)}
        onPress={() => choose(person.address, person)}
      />
    )

  return (
    <Screen>
      <TopBar
        title='Send'
        leading='close'
        onLeading={() => router.back()}
        action='scan'
        actionLabel='Scan'
        onAction={() => router.push('/scan')}
      />
      <Input
        icon='search'
        value={query}
        onChangeText={setQuery}
        placeholder='Name or address'
        accessibilityLabel='Name or address'
        testID='who-input'
      />
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps='handled'>
        {pastedCode?.kind === 'request' ? (
          <Row
            testID='pay-request'
            leading={<Blockie address={pastedCode.code.recipient} />}
            title='Pay this request'
            subtitle={shortAddress(pastedCode.code.recipient)}
            onPress={() => openCode(pastedCode.code, false)}
          />
        ) : null}
        {pastedCode?.kind === 'refused' ? (
          <Text variant='supporting' tone='warning'>
            {pastedCode.reason}
          </Text>
        ) : null}
        {pasted ? (
          <Row
            testID='pay-address'
            leading={<Blockie address={pasted} />}
            title={personOf(pasted)?.name ?? (resolved ? typed : 'Pay this address')}
            subtitle={shortAddress(pasted)}
            onPress={() => choose(pasted, personOf(pasted))}
          />
        ) : null}
        {clipboardAddress ? (
          <Row
            testID='use-copied'
            leading={<Icon name='copy' />}
            title='Use copied address'
            subtitle={shortAddress(clipboardAddress)}
            onPress={() => choose(clipboardAddress, personOf(clipboardAddress))}
          />
        ) : null}
        {recent.length > 0 ? (
          <>
            <Text variant='supporting' tone='muted'>
              Recent
            </Text>
            {recent.map(personRow('recent', (person) => relativeTime(lastPaid.get(person.address) ?? 0)))}
          </>
        ) : null}
        <Text variant='supporting' tone='muted'>
          People
        </Text>
        {matches.map(personRow('person'))}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({ list: { gap: space[2], paddingBottom: space[13] } })
