import { Button } from '@newframe/ui/button'
import { Field } from '@newframe/ui/field'
import { Input } from '@newframe/ui/input'
import { Spinner } from '@newframe/ui/spinner'
import { Stack } from '@newframe/ui/stack'
import { Surface } from '@newframe/ui/surface'
import { Text } from '@newframe/ui/text'
import { ToggleButton } from '@newframe/ui/toggle-button'
import { useEffect, useRef, useState } from 'react'

import { useWalletSelector } from '../../../platform/state-sync/renderer/useAppSelector.tsx'
import { plural } from '../../../shared/domain/text.ts'
import { AddressAvatar } from '../../../shared/renderer/ui/AddressAvatar.tsx'
import { TrayOverlay } from '../../../shared/renderer/ui/TrayOverlay.tsx'
import type { AccountsCapability } from './accountsCapability.ts'
import { QrCodeSequence } from './airgap/QrCodeSequence.tsx'
import { useAccountList } from './useAccountList.ts'

const phoneAbility = (displayType: string) => {
  const signerType = displayType.toLowerCase()
  if (['ring', 'seed'].includes(signerType)) {
    return 'Can send from the phone'
  }
  return signerType === 'airgap' ? 'Can send, scan to sign' : 'Receive only on the phone'
}

function useWindowFocus() {
  const [focused, setFocused] = useState(() => document.hasFocus())
  useEffect(() => {
    const blur = () => setFocused(false)
    const focus = () => setFocused(true)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
    }
  }, [])
  return focused
}

export function MoveToPhone({
  capability,
  onBack
}: {
  capability: Pick<AccountsCapability, 'exportForPhone' | 'getSecurityStatus'>
  onBack: () => void
}) {
  const { projection, model } = useAccountList()
  const locked = useWalletSelector((state) => state.appLock.locked)
  const people = useWalletSelector(
    (state) => Object.values(state.addressNames).filter((entry) => entry.source === 'address-book').length
  )
  const accounts = model.items.filter((item) => item.profileId === projection.currentProfile)
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const [password, setPassword] = useState('')
  const [frames, setFrames] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const focused = useWindowFocus()
  const chosen = accounts.filter((account) => !excluded.has(account.id))
  const [hasPassword, setHasPassword] = useState<boolean>()

  useEffect(() => {
    let active = true
    capability.getSecurityStatus().then(
      (status) => active && setHasPassword(status.ok && status.vaultExists),
      () => active && setHasPassword(false)
    )
    return () => {
      active = false
    }
  }, [capability])

  useEffect(() => {
    if (!locked) {
      return
    }
    request.current += 1
    queueMicrotask(() => {
      setPassword('')
      setFrames([])
      setBusy(false)
    })
  }, [locked])

  async function showCode() {
    if (!password || !chosen.length || busy) {
      return
    }
    const current = ++request.current
    setBusy(true)
    setError('')
    try {
      const result = await capability.exportForPhone({
        accountIds: chosen.map((account) => account.id),
        password
      })
      if (current !== request.current) {
        return
      }
      setPassword('')
      if (result.ok) {
        setFrames(result.frames)
      } else if (result.error === 'no_password') {
        setHasPassword(false)
      } else {
        setError(
          result.error === 'confirmation_failed'
            ? 'Wrong Newframe password.'
            : (result.message ?? 'Could not build the code. Try again.')
        )
      }
    } catch {
      if (current === request.current) {
        setPassword('')
        setError('Could not build the code. Try again.')
      }
    } finally {
      if (current === request.current) {
        setBusy(false)
      }
    }
  }

  const close = () => {
    request.current += 1
    onBack()
  }

  if (frames.length) {
    return (
      <TrayOverlay closeLabel='Back' label='Move to phone' onClose={close} title='Scan with your phone'>
        <Stack align='center' gap='medium'>
          {focused ? (
            <QrCodeSequence
              active
              caption='Hides if this window loses focus'
              displayError='Could not display the code. Close it and try again.'
              frames={frames}
              intervalMs={100}
              label='Move to phone code'
            />
          ) : (
            <Surface padding='medium' radius='card' tone='card'>
              <Text tone='muted' variant='supporting'>
                Code hidden while this window is in the background.
              </Text>
            </Surface>
          )}
          <Button appearance='control' onPress={close} size='large' width='full'>
            <Text variant='action'>Done</Text>
          </Button>
        </Stack>
      </TrayOverlay>
    )
  }

  return (
    <TrayOverlay closeLabel='Back' label='Move to phone' onClose={close} title='Move to phone'>
      <Stack gap='medium'>
        <Text tone='muted' variant='supporting'>
          Enter your Newframe password and choose what to move.
        </Text>
        {hasPassword === false ? (
          <Surface padding='medium' radius='card' tone='card'>
            <Text variant='supporting'>
              Move to phone needs a Newframe password. It is created when you add an account with a key, such
              as a recovery phrase or a private key.
            </Text>
          </Surface>
        ) : (
          <Field label='Newframe password' vertical>
            <Input
              disabled={busy}
              label='Newframe password'
              onSubmit={() => void showCode()}
              onValueChange={setPassword}
              spellCheck={false}
              type='password'
              value={password}
            />
          </Field>
        )}
        <Text variant='label'>
          {plural(chosen.length, 'account')}, {plural(people, 'person', 'people')}
        </Text>
        <Stack gap='xsmall'>
          {accounts.map((account) => (
            <Surface key={account.id} padding='small' radius='control' tone='control'>
              <Stack align='center' direction='row' gap='small'>
                <AddressAvatar address={account.address} size='sm' />
                <Stack gap='xsmall' grow>
                  <Text truncate variant='label'>
                    {account.displayName}
                  </Text>
                  <Text tone='muted' variant='caption'>
                    {phoneAbility(account.signerType)}
                  </Text>
                </Stack>
                <ToggleButton
                  appearance='switch'
                  disabled={busy}
                  label={`Move ${account.displayName}`}
                  onPress={() =>
                    setExcluded((current) => {
                      const next = new Set(current)
                      if (!next.delete(account.id)) {
                        next.add(account.id)
                      }
                      return next
                    })
                  }
                  pressed={!excluded.has(account.id)}
                />
              </Stack>
            </Surface>
          ))}
        </Stack>
        {error ? (
          <div role='alert'>
            <Text tone='danger' variant='supporting'>
              {error}
            </Text>
          </div>
        ) : null}
        {hasPassword === false ? null : (
          <Button
            appearance='primary'
            disabled={busy || !password || !chosen.length}
            onPress={() => void showCode()}
            size='large'
            width='full'
          >
            {busy ? <Spinner label='Building the code' /> : null}
            <Text variant='action'>Show QR code</Text>
          </Button>
        )}
      </Stack>
    </TrayOverlay>
  )
}
