import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { VaultLock } from '@newframe/schema/phoneExport'

import { openFileDialog } from '../../../../core/desktop-ui/windows/dialog.ts'
import {
  createOneResultCallbackBoundary,
  type OneResultCallback
} from '../../../../platform/callbacks/oneResult.ts'
import type { HotSignerImport } from '../../../../platform/signing/domain/hotImport.ts'
import type Signer from '../../../../platform/signing/signers/Signer/index.ts'
import { randomLetters } from '../../../../shared/domain/text.ts'
import type { AccountOnboardingPorts, OnboardingSigner } from './service.ts'

type PasswordConfirmation = { method: 'password'; password: string } | { method: 'native' }

interface PairingSigner {
  pair(pairCode: string): Promise<void>
}

function isPairingSigner(signer: Signer): signer is Signer & PairingSigner {
  return 'pair' in signer && typeof signer.pair === 'function'
}

export interface ProductionAccountOnboardingExternal {
  signers: {
    createFromPhrase(phrase: string, password: string, callback: OneResultCallback<Signer>): void
    createFromPrivateKey(privateKey: string, password: string, callback: OneResultCallback<Signer>): void
    createFromKeystore(
      keystore: string | { version: number },
      keystorePassword: string,
      password: string,
      callback: OneResultCallback<Signer>
    ): void
    exportAccountPrivateKey(
      address: string,
      callback: OneResultCallback<{ type: string; value: string }>
    ): void
    confirmPassword(
      confirmation: PasswordConfirmation,
      callback: OneResultCallback<boolean>,
      reason?: string
    ): void
    hasPassword(): boolean
    phoneExportVault(): { key: string; lock: VaultLock }
    get(id: string): Signer | undefined
    newPhrase(callback: OneResultCallback<string>): void
    reload(id: string): void
    remove(id: string): void
    importHotSigners?<T>(
      inputs: HotSignerImport[],
      password: string | undefined,
      commit: (signers: Signer[]) => T
    ): T
  }
  store: {
    getState(): {
      updateLattice(deviceId: string, update: Record<string, unknown>): void
    }
  }
  trezorBridge: {
    pinEntered(signerId: string, value: string): void
    passphraseEntered(signerId: string, value: string): void
    enterPassphraseOnDevice(signerId: string): void
  }
}

export function createProductionAccountOnboardingAdapters(
  external: ProductionAccountOnboardingExternal
): Pick<AccountOnboardingPorts, 'hardware' | 'keystore' | 'secrets' | 'signers'> & {
  dispose(): void
  protectedOperations: {
    exportSecret(address: string): Promise<{ type: string; value: string }>
    confirmPassword(confirmation: PasswordConfirmation, reason?: string): Promise<void>
    hasPassword(): boolean
    phoneExportVault(): { key: string; lock: VaultLock }
  }
  rabby: {
    importSigners<T>(
      inputs: HotSignerImport[],
      password: string | undefined,
      commit: (signers: Signer[]) => T
    ): T
  }
} {
  const callbacks = createOneResultCallbackBoundary()
  return {
    rabby: {
      importSigners(inputs, password, commit) {
        if (!external.signers.importHotSigners) {
          throw new Error('Wallet import is unavailable')
        }
        return external.signers.importHotSigners(inputs, password, commit)
      }
    },
    dispose: () => callbacks.dispose(),
    hardware: {
      configureLattice(deviceId, deviceName) {
        external.store.getState().updateLattice(deviceId, {
          deviceId,
          baseUrl: 'https://signing.gridpl.us',
          endpointMode: 'default',
          paired: true,
          deviceName: (deviceName || 'GridPlus').substring(0, 14),
          tag: randomLetters(6),
          privKey: randomBytes(32).toString('hex')
        })
        return `lattice-${deviceId}`
      },
      loadAccounts(signerId, accountCount) {
        const signer = external.signers.get(signerId) as
          | (Signer & { loadAccounts(accountCount: number): void })
          | undefined
        if (signer?.type !== 'ledger') {
          return false
        }
        signer.loadAccounts(accountCount)
        return true
      },
      async pairLattice(signerId, pairCode) {
        const signer = external.signers.get(signerId)
        if (signer?.type !== 'lattice' || !isPairingSigner(signer)) {
          return false
        }
        await signer.pair(pairCode)
        return true
      },
      submitTrezorInput(command) {
        const signer = external.signers.get(command.signerId)
        if (signer?.type !== 'trezor') {
          return false
        }
        if (command.input === 'pin') {
          external.trezorBridge.pinEntered(command.signerId, command.value)
        }
        if (command.input === 'passphrase') {
          external.trezorBridge.passphraseEntered(command.signerId, command.value)
        }
        if (command.input === 'device-passphrase') {
          external.trezorBridge.enterPassphraseOnDevice(command.signerId)
        }
        return true
      }
    },
    keystore: {
      async locate() {
        const selection = await openFileDialog()
        const filePath = selection.filePaths[0]
        if (!filePath) {
          return
        }
        const parsed = JSON.parse(await readFile(filePath, 'utf8')) as Record<string, unknown>
        if (![1, 3].includes(Number(parsed.version))) {
          throw new Error('Invalid keystore version')
        }
        return parsed
      }
    },
    signers: {
      create(command): Promise<OnboardingSigner> {
        return callbacks.run((done) => {
          if (command.source === 'phrase') {
            external.signers.createFromPhrase(command.phrase, command.framePassword, done)
          } else if (command.source === 'private-key') {
            external.signers.createFromPrivateKey(command.privateKey, command.framePassword, done)
          } else {
            external.signers.createFromKeystore(
              command.keystore,
              command.keystorePassword,
              command.framePassword,
              done
            )
          }
        })
      },
      get: (signerId) => external.signers.get(signerId),
      reload(signerId) {
        if (!external.signers.get(signerId)) {
          return false
        }
        external.signers.reload(signerId)
        return true
      },
      remove(signerId) {
        if (!external.signers.get(signerId)) {
          return false
        }
        external.signers.remove(signerId)
        return true
      }
    },
    protectedOperations: {
      exportSecret: (address) =>
        callbacks.run((done) => external.signers.exportAccountPrivateKey(address, done)),
      confirmPassword: async (confirmation, reason) => {
        await callbacks.run<boolean>((done) => external.signers.confirmPassword(confirmation, done, reason))
      },
      hasPassword: () => external.signers.hasPassword(),
      phoneExportVault: () => external.signers.phoneExportVault()
    },
    secrets: {
      generateSeedPhrase: () => callbacks.run((done) => external.signers.newPhrase(done))
    }
  }
}
