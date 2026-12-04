// The desktop dev app's side of the phone suite, driven as a person drives it: through its tray's roles and labels.
import type { HDNodeWallet } from 'ethers'

import { anvilChainId, readHarnessPassword } from '../newframe/core/config.ts'
import { waitForAnimations } from '../newframe/visual/stages/helpers.ts'
import type { MobileContext } from './types.ts'

/** Adds an account with its key to the desktop app, as Add account, Private key does; nothing when it is there. */
export async function importKey({ driver }: MobileContext, name: string, wallet: HDNodeWallet) {
  const id = wallet.address.toLowerCase()
  const has = (state: Awaited<ReturnType<typeof driver.getAppState>>) => {
    const signer = state.main?.accounts?.[id]?.signer
    return Boolean(signer && state.main?.signers?.[signer])
  }
  if (has(await driver.getAppState())) {
    return
  }
  const operationId = crypto.randomUUID()
  await driver.executeCommand(driver.tray, {
    type: 'signer.import',
    operationId,
    source: 'private-key',
    privateKey: wallet.privateKey,
    framePassword: readHarnessPassword(),
    accountName: name
  })
  const state = await driver.waitForState(
    (candidate) => {
      const status = candidate.operations?.[operationId]?.operation?.status
      return status === 'failed' || (status === 'succeeded' && has(candidate))
    },
    15_000,
    `${name} did not import on the desktop`
  )
  const operation = state.operations?.[operationId]?.operation
  if (operation?.status === 'failed') {
    driver.fail(operation.error?.message ?? `${name} did not import on the desktop`)
  }
}

/** Settings, Move to phone, with only the named accounts chosen; returns the screen once its moving code shows. */
export async function showMoveToPhone(
  { driver, runtime, tray }: MobileContext,
  names: string[],
  shot: string
) {
  await driver.clearPanelAndOverlays()
  await tray.getByRole('button', { name: 'Main menu' }).click()
  await tray.getByRole('dialog', { name: 'Main menu' }).getByRole('button', { name: 'Settings' }).click()
  await tray
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: 'Move to phone', exact: true })
    .click()
  const screen = tray.getByRole('dialog', { name: 'Move to phone' })
  const toggles = screen.locator('[aria-label^="Move "]')
  await toggles.first().waitFor()
  for (const toggle of await toggles.all()) {
    const label = (await toggle.getAttribute('aria-label')) ?? ''
    const wanted = names.includes(label.replace(/^Move /, ''))
    const on = (await toggle.getAttribute('aria-checked')) ?? (await toggle.getAttribute('aria-pressed'))
    if (on !== String(wanted)) {
      await toggle.click()
    }
  }
  await screen.getByText(`${names.length} accounts, `, { exact: false }).waitFor()
  // The password, where the desktop asks for it here.
  const password = screen.getByLabel('Newframe password', { exact: true })
  if (await password.isVisible().catch(() => false)) {
    await password.fill(readHarnessPassword())
  }
  await waitForAnimations(tray)
  await runtime.screenshot(tray, `${shot}-chosen.png`)
  await screen.getByRole('button', { name: 'Show QR code', exact: true }).click()
  await screen.getByLabel('Move to phone code', { exact: true }).waitFor({ timeout: 30_000 })
  await runtime.screenshot(tray, `${shot}-code.png`)
  return screen
}

/** Done on the moving code, then back out of Settings to the tray. */
export async function closeMoveToPhone({ driver, tray }: MobileContext) {
  const screen = tray.getByRole('dialog', { name: 'Move to phone' })
  if (await screen.isVisible().catch(() => false)) {
    await screen
      .getByRole('button', { name: /^(Done|Back)$/ })
      .first()
      .click()
    await screen.waitFor({ state: 'hidden' })
  }
  const settings = tray.getByRole('dialog', { name: 'Settings' })
  if (await settings.isVisible().catch(() => false)) {
    await settings.getByRole('button', { name: 'Back' }).click()
  }
  const menu = tray.getByRole('dialog', { name: 'Main menu' })
  if (await menu.isVisible().catch(() => false)) {
    await menu.getByRole('button', { name: 'Close menu' }).click()
    await menu.waitFor({ state: 'hidden' })
  }
  await driver.clearPanelAndOverlays()
}

/** The desktop's own balance of a token on Anvil for an account, after a refresh, in base units. */
export async function desktopBalance({ driver }: MobileContext, address: string, token: string) {
  await driver.refreshBalances()
  const balances = (await driver.getAppState()).main?.balances?.[address.toLowerCase()] ?? []
  const entry = balances.find(
    (balance) =>
      Number(balance.chainId) === anvilChainId &&
      String(balance.address ?? '').toLowerCase() === token.toLowerCase()
  )
  return entry ? BigInt(String(entry.balance)) : undefined
}
