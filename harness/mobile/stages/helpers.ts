import { createFlashApi } from '@newframe/flash/api'
import { TypedDataEncoder, formatUnits } from 'ethers'

import { readHarnessPassword } from '../../newframe/core/config.ts'
import { closeMoveToPhone, showMoveToPhone } from '../desktop.ts'
import { main, tokenBalance } from '../fixtures.ts'
import type { MobileContext } from '../types.ts'

/** The stand-in read through the client the app uses, so its answers are checked against the real wire schema. */
export const standIn = (flashUrl: string) => createFlashApi({ baseUrl: flashUrl, runtime: { isDev: true } })

export async function balances(
  context: MobileContext,
  entries: Record<string, readonly [token: string, owner: string, decimals: number]>
) {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(entries).map(async ([name, [token, owner, decimals]]) => [
        name,
        formatUnits(await tokenBalance(context.anvilRpcUrl, token, owner), decimals)
      ])
    )
  ) as Record<string, string>
}

/** The payer's orders on the stand-in, most recent first, as Flash lists them. */
export async function mainOrders(context: MobileContext) {
  return (await standIn(context.flashUrl).listOrders(main.address, {})).orders
}

/** The payer's newest order. */
export const latestOrder = async (context: MobileContext) => (await mainOrders(context)).at(0)

/** A harness-only control on the stand-in, such as a short fill or a delay. */
export const control = (context: MobileContext, name: string, body: Record<string, unknown> = {}) =>
  fetch(`${context.flashUrl.replace(/\/v1$/, '')}/local/${name}`, {
    method: 'POST',
    body: JSON.stringify(body)
  })

/** The accounts the desktop moves to the phone, by their names there. */
export const movedNames = (context: MobileContext) => context.moved.map((account) => account.name)

/** Answers the camera permission when one can be up: only the phone's own camera asks, never the camera bridge's feed. */
export async function allowCamera({ phone, target }: MobileContext) {
  if (!target.feedOnPhone) {
    await phone.acceptAlert()
  }
}

/**
 * Scans the desktop's moving code with the phone: Import from Newframe (on Welcome, or from Accounts) reads it through
 * the camera bridge, from the desktop window's pixels. Waits for the password screen.
 */
export async function scanDesktopCode(context: MobileContext) {
  const { phone, target, bridge } = context
  bridge.putDown()
  await phone.tap('Import from Newframe')
  // The camera permission, asked the first time when the phone's own camera reads the code.
  await allowCamera(context)
  if (!target.feedOnPhone) {
    phone.tell('Hold the phone up to this Mac’s screen so its camera reads the moving code')
  }
  await phone.waitForText(/Enter your/, target.feedOnPhone ? 90_000 : 180_000)
}

/** The accounts moved from the desktop without the import stage's checks, so any stage can run on a fresh install. */
export async function importFromDesktop(context: MobileContext) {
  const { phone } = context
  await showMoveToPhone(context, movedNames(context), 'move-to-phone-again')
  try {
    await scanDesktopCode(context)
    await phone.fill('id=import-password', readHarnessPassword())
    await phone.tap('Unlock')
    await phone.waitForText(/Ready to import/)
    await phone.tap(`Import ${context.moved.length} accounts`)
    await phone.waitForText(/Pay with Face ID/, 60_000)
    phone.tell('Look at the phone to turn on Face ID')
    await phone.tap('Turn on Face ID')
    await phone.waitForText(/Balance/, phone.isPhone ? 120_000 : 20_000)
  } finally {
    await closeMoveToPhone(context)
  }
}

/** Starts the app again on Home, with no screen left open from the stage before; imports first on a fresh install. */
export async function home(context: MobileContext) {
  const { phone, launchArguments } = context
  await phone.launch(launchArguments)
  const screen = await phone.waitForText(/Balance|Send money/)
  if (/Send money/.test(screen) && !/Balance/.test(screen)) {
    await importFromDesktop(context)
    await phone.launch(launchArguments)
    await phone.waitForText(/Balance/)
  }
}

/** Holds a code up to the phone's camera while `scan` runs, as a printed code or another phone would be. */
export async function holdingUp<T>({ bridge }: MobileContext, code: string, scan: () => Promise<T>) {
  bridge.show([code])
  try {
    return await scan()
  } finally {
    bridge.putDown()
  }
}

/** Opens Send, picks a person by name or pastes an address, and types an amount. */
export async function sendTo(
  context: MobileContext,
  payee: string,
  amount: string,
  currency?: Parameters<typeof sendIn>[1]
) {
  await context.phone.tap('Send')
  await context.phone.waitForText(/Name or address/)
  // Search first, so the person is on screen however long Recent and People are.
  await context.phone.fill('id=who-input', payee)
  await context.phone.tap(payee.startsWith('0x') ? 'id=pay-address' : `id=person-${payee}`)
  await context.phone.waitForText(/Add a note/)
  if (currency) {
    await sendIn(context, currency)
  }
  await context.phone.keypad(amount)
  // The next step depends on what is held, so wait for the balances.
  await context.phone.waitForText(/[Yy]ou h(ave|old)/)
}

/** A value from a snapshot line `label: value`, as review and Details expose them. */
export function field(snapshot: string, label: string) {
  const match = new RegExp(`"${label}: ([^"]+)"`).exec(snapshot)
  if (!match) {
    throw new Error(`No ${label} on screen:\n${snapshot}`)
  }
  return match[1]
}

export function expect(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message)
  }
}

/** Picks the currency the payment is sent in on How much, by its sheet. */
export async function sendIn(context: MobileContext, currency: 'USD' | 'EUR' | 'BTC' | 'ETH' | 'GOLD') {
  await context.phone.tap('id=send-currency')
  await context.phone.waitForText(/receive/)
  await context.phone.tap(`id=receives-${currency}`)
  await context.phone.waitForText(/Add a note/)
}

/** The snapshot line that holds all of the given texts, as one row's label does. */
export function line(snapshot: string, ...texts: string[]) {
  return snapshot.split('\n').find((row) => texts.every((text) => row.includes(text)))
}

/** The typed data the payer signed for an order, as Flash holds it. */
export function orderTypedData(order: unknown) {
  return JSON.parse(
    String((order as { quote: { raw: { evm: { orderTypedData: string } } } }).quote.raw.evm.orderTypedData)
  ) as {
    domain: Record<string, unknown>
    types: Record<string, Array<{ name: string; type: string }>>
    message: Record<string, string>
  }
}

/** The order hash a person sees on Details, computed from the order Flash holds. */
export function orderHashOf(order: unknown) {
  const raw = orderTypedData(order)
  const { EIP712Domain: _domain, ...types } = raw.types
  return TypedDataEncoder.hash(raw.domain, types, raw.message)
}

/** Every `label: value` line in a part of a snapshot, by label. */
export function rows(snapshot: string) {
  return Object.fromEntries(
    [...snapshot.matchAll(/"([A-Z][A-Za-z ]+): ([^"]*)"/g)].map((match) => [match[1], match[2]])
  )
}

/** Presses Pay. On an iPhone, Face ID asks for the owner's face first: the terminal says so. */
export async function pay({ phone }: MobileContext) {
  phone.tell('Look at the phone to pay')
  await phone.tap('id=pay')
}
