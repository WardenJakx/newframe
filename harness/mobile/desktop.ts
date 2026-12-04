// The desktop dev app's side of the phone suite, driven as a person drives it: through its tray's roles and labels.
import type { HDNodeWallet } from 'ethers'

import { accountDisplayType } from '../../apps/newframe/src/features/accounts/domain/accountDisplayType.ts'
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

/** An account the phone takes, and what the phone makes of it. */
export type MovedAccount = { name: string; type: 'hot' | 'airgap' | 'ledger' | 'safe' | 'watch' }

/** The desktop's own word for each account kind the phone keeps as receive-only. */
const RECEIVE_ONLY = { airgap: 'airgap', ledger: 'ledger', safe: 'safe', address: 'watch' } as const

/** Waits for an operation the desktop runs, and fails with its own message. */
async function operation({ driver }: MobileContext, operationId: string, what: string) {
  const state = await driver.waitForState(
    (candidate) =>
      ['succeeded', 'failed'].includes(candidate.operations?.[operationId]?.operation?.status ?? ''),
    30_000,
    `${what} did not finish on the desktop`
  )
  const result = state.operations?.[operationId]?.operation
  if (result?.status === 'failed') {
    driver.fail(result.error?.message ?? `${what} failed on the desktop`)
  }
}

/**
 * One account of every kind the phone takes as receive-only, from the desktop's active profile: AirGap and Ledger as
 * the developer's profile has them (a device made them; the desktop suite needs them too), a watched address and the
 * local Safe added here when the profile has none.
 */
export async function receiveOnlyAccounts(context: MobileContext, watched: string): Promise<MovedAccount[]> {
  const { driver, safeSeed } = context
  const ofType = async (type: MovedAccount['type']) => {
    const state = await driver.getAppState()
    const account = Object.values(state.main?.accounts ?? {}).find(
      (candidate) =>
        candidate.profileId === state.main?.currentProfile &&
        RECEIVE_ONLY[accountDisplayType(candidate).toLowerCase() as keyof typeof RECEIVE_ONLY] === type
    )
    return account?.name
  }
  if (!(await ofType('watch'))) {
    const operationId = crypto.randomUUID()
    await driver.executeCommand(driver.tray, {
      type: 'account.create',
      operationId,
      source: 'watch',
      addressOrName: watched,
      name: 'Watched'
    })
    await operation(context, operationId, 'Adding the watched address')
  }
  if (!(await ofType('safe'))) {
    const operationId = crypto.randomUUID()
    await driver.executeCommand(driver.tray, {
      type: 'account.create',
      operationId,
      source: 'safe',
      address: safeSeed.safe,
      chainId: safeSeed.chainId
    })
    await operation(context, operationId, 'Adding the local Safe')
  }
  const moved: MovedAccount[] = []
  for (const type of ['airgap', 'ledger', 'safe', 'watch'] as const) {
    const name =
      (await ofType(type)) ??
      driver.fail(
        `The desktop profile has no ${type} account to move; the developer's Newframe dev profile needs one`
      )
    moved.push({ name, type })
  }
  return moved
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
