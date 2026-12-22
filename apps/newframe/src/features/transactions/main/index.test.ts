import { expect, it } from 'bun:test'

import type { SignerSummary } from '../../../platform/signing/signers/Signer/index.ts'
import type { TransactionData } from '../domain/index.ts'
import { signerCompatibility } from './index.ts'

// The first firmware of each device whose maker added EIP-1559. Older ones cannot sign such a transaction.
it.each([
  ['ledger', '', '1.9.0', '1.8.9'],
  ['trezor', 'Trezor One', '1.10.4', '1.10.3'],
  ['trezor', 'Trezor T', '2.4.2', '2.4.1'],
  ['lattice', '', '0.11.0', '0.10.9']
])(
  'a %s %s signs a fee market transaction from firmware %s, and any legacy one',
  (type, model, first, before) => {
    const compatible = (version: string, transactionType: string) => {
      const [major, minor, patch] = version.split('.').map(Number)
      const signer = { type, model, appVersion: { major, minor, patch } } as SignerSummary
      return signerCompatibility({ type: transactionType } as TransactionData, signer).compatible
    }
    expect([first, '9.0.0', before].map((version) => compatible(version, '0x2'))).toEqual([true, true, false])
    expect(compatible(before, '0x0')).toBe(true)
  }
)
