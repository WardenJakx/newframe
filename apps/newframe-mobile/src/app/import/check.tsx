import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'

import { refreshLocal } from '../../data/queries.ts'
import { capability, commitImport } from '../../import/importer.ts'
import { useImport } from '../../import/store.ts'
import { Blockie } from '../../ui/Avatar.tsx'
import { Button } from '../../ui/Button.tsx'
import { TopBar } from '../../ui/Controls.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Card, Row } from '../../ui/List.tsx'
import { Screen } from '../../ui/Screen.tsx'
import { Text } from '../../ui/Text.tsx'
import { space } from '../../ui/theme.ts'

export default function ImportCheck() {
  const router = useRouter()
  const payload = useImport((state) => state.payload)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  if (!payload) {
    return null
  }
  const people = Object.keys(payload.addressBook).length
  const count = payload.accounts.length

  const confirm = async () => {
    setSaving(true)
    try {
      await commitImport(payload)
      useImport.setState({ data: undefined, payload: undefined })
      await refreshLocal()
      // Committed: the import's screens (and Welcome or the Accounts sheet it began from) are left behind, so nothing
      // from here on, Face ID turned on or not, can go back to an emptied import.
      if (router.canDismiss()) {
        router.dismissAll()
      }
      router.replace('/import/face-id')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Nothing was imported.')
      setSaving(false)
    }
  }

  return (
    <Screen
      footer={
        <Button
          label={`Import ${count} account${count === 1 ? '' : 's'}`}
          onPress={() => void confirm()}
          disabled={saving}
        />
      }
    >
      <TopBar title='Ready to import' leading='back' onLeading={() => router.back()} />
      <ScrollView contentContainerStyle={styles.list}>
        <Card>
          {payload.accounts.map((account, index) => (
            <Row
              key={account.address}
              divided={index > 0}
              leading={<Blockie address={account.address} />}
              title={account.name}
              subtitle={capability(account.type)}
            />
          ))}
        </Card>
        <Row
          leading={
            <View style={styles.people}>
              <Icon name='people' />
            </View>
          }
          title={`${people} ${people === 1 ? 'person' : 'people'}`}
          subtitle='Your address book comes too'
        />
        {error ? (
          <Text variant='supporting' tone='danger'>
            {error}
          </Text>
        ) : null}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  list: { gap: space[8] },
  people: { paddingHorizontal: space[4] }
})
