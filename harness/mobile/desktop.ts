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
 * The receive-only accounts the phone takes: the harness's own watched address and the local Safe, added here when
 * missing, and an AirGap and a Ledger account when the developer's profile has them (a device made them); a missing
 * kind is said and left out.
 */
export async function receiveOnlyAccounts(context: MobileContext, watched: string): Promise<MovedAccount[]> {
  const { driver, runtime, safeSeed } = context
  const named = async (address: string) =>
    (await driver.getAppState()).main?.accounts?.[address.toLowerCase()]?.name
  const ofType = async (type: 'airgap' | 'ledger') => {
    const state = await driver.getAppState()
    return Object.values(state.main?.accounts ?? {}).find(
      (candidate) =>
        candidate.profileId === state.main?.currentProfile &&
        RECEIVE_ONLY[accountDisplayType(candidate).toLowerCase() as keyof typeof RECEIVE_ONLY] === type
    )?.name
  }
  if (!(await named(watched))) {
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
  if (!(await named(safeSeed.safe))) {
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
  // Its own name: Move to phone chooses by name, and the developer's profile may name another Safe the same.
  if ((await named(safeSeed.safe)) !== 'Local Safe') {
    await driver.executeCommand(driver.tray, {
      type: 'account.update',
      accountId: safeSeed.safe.toLowerCase(),
      name: 'Local Safe'
    })
    await driver.waitForState(
      (state) => state.main?.accounts?.[safeSeed.safe.toLowerCase()]?.name === 'Local Safe',
      10_000,
      'The local Safe was not renamed on the desktop'
    )
  }
  const moved: MovedAccount[] = []
  for (const type of ['airgap', 'ledger'] as const) {
    const name = await ofType(type)
    if (name) {
      moved.push({ name, type })
    } else {
      runtime.log(`the desktop profile has no ${type} account: none moves to the phone this run`)
    }
  }
  for (const [address, type] of [
    [safeSeed.safe, 'safe'],
    [watched, 'watch']
  ] as const) {
    moved.push({
      name: (await named(address)) ?? driver.fail(`The desktop has no ${type} account at ${address}`),
      type
    })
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
  const listed = await toggles.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('aria-label'))
  )
  const missing = names.filter((name) => !listed.includes(`Move ${name}`))
  if (missing.length > 0) {
    runtime.fail(`Move to phone does not list ${missing.join(', ')}`)
  }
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

/**
 * The desktop's own balance of a token on Anvil for an account, in base units, once it shows `expected` (the desktop
 * refreshes the account it shows, so the account is chosen first), or what it last showed after 30 s.
 */
export async function desktopBalance(
  context: MobileContext,
  address: string,
  token: string,
  expected: bigint
) {
  const { driver } = context
  const id = address.toLowerCase()
  await driver.setSelectedAccount({ id, address: id })
  const read = async () => {
    const entry = ((await driver.getAppState()).main?.balances?.[id] ?? []).find(
      (balance) =>
        Number(balance.chainId) === anvilChainId &&
        String(balance.address ?? '').toLowerCase() === token.toLowerCase()
    )
    // No row is none held.
    return entry ? BigInt(String(entry.balance)) : 0n
  }
  const deadline = Date.now() + 30_000
  let shown = await read()
  while (shown !== expected && Date.now() < deadline) {
    await driver.refreshBalances()
    shown = await read()
  }
  return shown
}
