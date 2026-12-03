import { createFlashApi } from '@newframe/flash/api'
import { TypedDataEncoder, formatUnits } from 'ethers'

import { exportFrames, exportPayload, main, password, tokenBalance } from '../fixtures.ts'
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

/** The accounts imported without the import stage's checks, so any stage can run on a fresh install. */
async function importAccounts({ driver, injectScan, launchArguments }: MobileContext) {
  if (!injectScan) {
    throw new Error(
      'On an iPhone, run the import stage first or pass --inject-scan: the camera reads the code'
    )
  }
  await driver.launch({ ...launchArguments, scan: (await exportFrames()).join(' ') })
  await driver.waitForText(/Send money/)
  await driver.tap('Import from Newframe')
  await driver.acceptAlert()
  await driver.waitForText(/Enter your/, 60_000)
  await driver.fill('id=import-password', password)
  await driver.tap('Unlock')
  await driver.waitForText(/Ready to import/)
  await driver.tap(`Import ${exportPayload.accounts.length} accounts`)
  await driver.waitForText(/Pay with Face ID/)
  driver.tell('Look at the phone to turn on Face ID')
  await driver.tap('Turn on Face ID')
  await driver.waitForText(/Balance/, driver.isPhone ? 120_000 : 20_000)
}

/** Starts the app again on Home, with no screen left open from the stage before; imports first on a fresh install. */
export async function home(context: MobileContext, extra: Record<string, string> = {}) {
  const { driver, launchArguments } = context
  await driver.launch({ ...launchArguments, ...extra })
  const screen = await driver.waitForText(/Balance|Send money/)
  if (/Send money/.test(screen) && !/Balance/.test(screen)) {
    await importAccounts(context)
    await driver.launch({ ...launchArguments, ...extra })
    await driver.waitForText(/Balance/)
  }
}

/** Opens Send, picks a person and types an amount. */
export async function sendTo(
  context: MobileContext,
  person: string,
  amount: string,
  currency?: Parameters<typeof sendIn>[1]
) {
  await context.driver.tap('Send')
  await context.driver.waitForText(/Name or address/)
  // Search first, so the person is on screen however long Recent and People are.
  await context.driver.fill('id=who-input', person)
  await context.driver.tap(`id=person-${person}`)
  await context.driver.waitForText(/Add a note/)
  if (currency) {
    await sendIn(context, currency)
  }
  await context.driver.keypad(amount)
  // The next step depends on what is held, so wait for the balances.
  await context.driver.waitForText(/[Yy]ou h(ave|old)/)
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
  await context.driver.tap('id=send-currency')
  await context.driver.waitForText(/receive/)
  await context.driver.tap(`id=receives-${currency}`)
  await context.driver.waitForText(/Add a note/)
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
export async function pay({ driver }: MobileContext) {
  driver.tell('Look at the phone to pay')
  await driver.tap('id=pay')
}
