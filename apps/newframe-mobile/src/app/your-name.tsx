import { REQUEST_NAME_MAX_LENGTH, RequestNameSchema } from '@newframe/schema/requestCode'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, StyleSheet } from 'react-native'

import { refreshLocal, useYourName } from '../data/queries.ts'
import { setSetting } from '../db.ts'
import { Button } from '../ui/Button.tsx'
import { Input } from '../ui/Controls.tsx'
import { Sheet } from '../ui/Sheet.tsx'
import { Text } from '../ui/Text.tsx'

/** Your name, one for this phone: Receive shows it and request codes carry it, whichever account receives. */
export default function YourName() {
  const router = useRouter()
  const current = useYourName()
  const [name, setName] = useState(current ?? '')
  const valid = RequestNameSchema.safeParse(name)
  const save = () => {
    if (!valid.success) {
      return
    }
    setSetting('name', valid.data)
    void refreshLocal()
    router.back()
  }
  return (
    // The sheet rises above the keyboard, so the field and Save stay in view.
    <KeyboardAvoidingView behavior='padding' style={styles.fill}>
      <Sheet>
        <Text variant='control'>Your name</Text>
        <Text variant='supporting' tone='secondary'>
          People who scan your codes see this name, whichever account receives.
        </Text>
        <Input
          value={name}
          onChangeText={setName}
          placeholder='Your name'
          accessibilityLabel='Your name'
          testID='your-name-input'
          autoFocus
          autoCapitalize='words'
          maxLength={REQUEST_NAME_MAX_LENGTH}
          returnKeyType='done'
          onSubmitEditing={save}
        />
        <Button label='Save' onPress={save} disabled={!valid.success} testID='save-your-name' />
      </Sheet>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
