import { useEffect, useState } from 'react'

import type { AccountsCapability } from './accountsCapability.ts'

/** Whether Touch ID can approve a protected operation now: native biometric unlock is set up and available. */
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
          setTouchId(
            status.ok &&
              status.biometrics.enabled &&
              status.biometrics.method === 'native' &&
              status.biometrics.nativeAvailable
          )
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
