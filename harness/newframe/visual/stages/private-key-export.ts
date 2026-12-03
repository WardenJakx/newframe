import { harnessAccountPrivateKey, readHarnessPassword } from '../../core/config.ts'
import type { VisualStage } from '../types.ts'
import { requireAccounts, waitForAnimations } from './helpers.ts'

const normalizedKey = harnessAccountPrivateKey.replace(/^0x/, '').toLowerCase()

export const privateKeyExportStage: VisualStage = {
  name: 'private key export asks for password confirmation',
  async run(context) {
    const { driver, runtime, tray } = context
    const { harness } = await requireAccounts(context)
    const keyShown = async () => (await tray.content()).toLowerCase().includes(normalizedKey)

    const unconfirmed = await driver
      .executeQuery(tray, { type: 'account.private-key-export', accountId: harness.address } as never)
      .then(
        () => 'revealed',
        (error: unknown) => String(error)
      )
    if (!unconfirmed.includes('invalid_query')) {
      runtime.fail(`Private key export without confirmation was not refused: ${unconfirmed}`)
    }

    const accounts = tray.getByRole('dialog', { name: 'Accounts' })
    try {
      await driver.clearPanelAndOverlays()
      await tray.getByRole('button', { name: 'Accounts', exact: true }).click()
      const name = harness.name ?? 'Harness Account'
      await accounts.getByRole('button', { name: `${name} account actions`, exact: true }).click()
      await accounts.getByRole('button', { name: 'Export private key', exact: true }).click()
      const password = accounts.getByLabel('Newframe password', { exact: true })
      await password.waitFor()
      await waitForAnimations(tray)
      const exportButton = accounts.getByRole('button', { name: `Export ${name}`, exact: true })
      if (await exportButton.isEnabled()) {
        runtime.fail('Private key export is enabled before the password is entered')
      }
      if (await keyShown()) {
        runtime.fail('The private key is in the tray before confirmation')
      }
      await runtime.screenshot(tray, '09a-private-key-export-confirm.png')

      await password.fill('wrong harness password')
      await exportButton.click()
      await accounts
        .getByText('Password or Touch ID did not match.', { exact: true })
        .waitFor({ timeout: 15_000 })
      if (await keyShown()) {
        runtime.fail('A wrong password revealed the private key')
      }
      await runtime.screenshot(tray, '09b-private-key-export-wrong-password.png')

      await password.fill(readHarnessPassword())
      await exportButton.click()
      await accounts.getByRole('button', { name: 'Copy key', exact: true }).waitFor({ timeout: 15_000 })
      await accounts.getByRole('button', { name: 'Reveal key', exact: true }).click()
      if (!(await keyShown())) {
        runtime.fail('The confirmed private key export did not show the harness key')
      }
      await runtime.screenshot(tray, '09c-private-key-export-revealed.png')
      runtime.evidence('privateKeyExportRefusedWithoutConfirmation', true)
      runtime.evidence('privateKeyExportRefusedWrongPassword', true)
      runtime.evidence('privateKeyExportRevealedAfterPassword', true)
    } finally {
      const back = accounts.getByRole('button', { name: 'Back to accounts', exact: true })
      if (await back.isVisible()) {
        await back.click()
      }
      const close = accounts.getByRole('button', { name: 'Close accounts', exact: true })
      if (await close.isVisible()) {
        await close.click()
        await accounts.waitFor({ state: 'hidden' })
      }
      await driver.clearPanelAndOverlays()
    }
  }
}
