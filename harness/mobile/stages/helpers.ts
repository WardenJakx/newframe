import { createFlashApi } from '@newframe/flash/api'
import { formatUnits } from 'ethers'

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

export async function mainOrders(context: MobileContext) {
  return (await standIn(context.flashUrl).listOrders(main.address, {})).orders
}

/** Starts the app again on Home, with no screen left open from the stage before. */
export async function home({ driver, launchArguments }: MobileContext, extra: Record<string, string> = {}) {
  await driver.launch({ ...launchArguments, ...extra })
  await driver.waitForText(/Balance/)
}

/** Opens Send, picks a person and types an amount. */
export async function sendTo(context: MobileContext, person: string, amount: string) {
  await context.driver.tap('Send')
  await context.driver.waitForText(/Name or address/)
  await context.driver.tap(`id=person-${person}`)
  await context.driver.waitForText(/Add a note/)
  await context.driver.keypad(amount)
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
