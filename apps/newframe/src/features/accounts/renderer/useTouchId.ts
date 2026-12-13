import { useEffect, useState } from 'react'

import type { AccountsCapability } from './accountsCapability.ts'

type SecurityStatus = Awaited<ReturnType<AccountsCapability['getSecurityStatus']>>

/** Whether Touch ID can approve a protected operation: native biometric unlock is set up and available. */
export const touchIdReady = (status: SecurityStatus) =>
  status.ok &&
  status.biometrics.enabled &&
  status.biometrics.method === 'native' &&
  status.biometrics.nativeAvailable

/** `touchIdReady`, read when `active` turns on. */
export function useTouchId(capability: Pick<AccountsCapability, 'getSecurityStatus'>, active: boolean) {
  const [touchId, setTouchId] = useState(false)
  useEffect(() => {
    if (!active) {
      return
    }
    let current = true
    capability.getSecurityStatus().then(
      (status) => {
        if (current) {
          setTouchId(touchIdReady(status))
        }
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [active, capability])
  return touchId
}
