// The flows a person runs first with accounts moved from the desktop: what they hold, People and back, a new person,
// paying their own other account (same currency and a conversion), that account seeing it, and the desktop too.
import { formatUnits, parseUnits } from 'ethers'

import { anvilRpcUrl, contractsDir } from '../../newframe/core/config.ts'
import { desktopBalance, importKey } from '../desktop.ts'
import { EURC, USDC, accounts, fundPayer, main, people, savings, wallet } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { MOVED, balances, expect, home, line, pay, sendIn } from './helpers.ts'

/** The dollar totals the stand-in's prices give the funded accounts: $2,400 an ether. */
const TOTALS = { Main: '$25,962.10', Savings: '$2,900.00' }

/**
 * The desktop and the phone made ready: the moved accounts funded on Anvil and added to the desktop with their keys,
 * the people in its address book, the camera bridge on, and the phone app installed fresh.
 */
export const prepareStage: MobileStage = {
  name: 'prepare desktop and phone',
  async run(context) {
    const { driver, phone, services, bridge, target } = context
    await fundPayer(anvilRpcUrl, contractsDir)
    for (const [name, account] of Object.entries(accounts)) {
      await importKey(context, name, account)
    }
    await driver.executeCommand(driver.tray, {
      type: 'address-book.import',
      entries: Object.entries(people).map(([name, person]) => ({ address: person.address, name }))
    })
    await services.start(bridge)
    await services.start(phone)
    // Uninstall and install: every run starts from an empty app.
    await phone.reinstall(target.appPath)
    return { accounts: MOVED, people: Object.keys(people) }
  }
}

/** Opens the Accounts sheet and picks an account by name. */
async function chooseAccount({ phone }: MobileContext, name: string) {
  await phone.tap('Accounts')
  await phone.waitForText(/Import from Newframe/)
  await phone.tap(`id=account-${name}`).catch(() => phone.command('press', `label="${name}"`, '--settle'))
  await phone.waitForText(/Balance/)
}

/** Home shows the selected account's real total and what it holds, not a dash. */
export const homeTotalStage: MobileStage = {
  name: 'home total and holdings',
  knownFailure: 'Home shows "—" for the balance and no holdings (owner, 2026-12-03)',
  async run(context) {
    const { phone } = context
    await home(context)
    const screen = await phone.waitForText(/Balance/)
    await phone.step('home')
    const total = await phone.waitForText(/\$25,962\.10|\$2,900\.00/, 20_000).catch(async () => {
      await phone.step('home-no-total')
      throw new Error(`Home shows no account total (${Object.values(TOTALS).join(' or ')}):\n${screen}`)
    })
    expect(line(total, 'Ether') !== undefined || /Ether|ETH/.test(total), 'Home lists no ether holding')
    expect(/US dollar|USDC/.test(total), 'Home lists no dollar holding')
    return { total: /\$[\d,]+\.\d\d/.exec(total)?.[0] }
  }
}

/** Balance: what each currency can pay. */
export const balanceStage: MobileStage = {
  name: 'balance screen',
  knownFailure: 'Balance has no amount to open while Home shows "—" (owner, 2026-12-03)',
  async run(context) {
    const { phone } = context
    await home(context)
    await phone.tap('id=balance')
    const screen = await phone.waitForText(/You can pay in/)
    await phone.step('balance')
    expect(/US dollar/.test(screen) && /Ether/.test(screen), 'Balance does not list dollars and ether')
    return {}
  }
}

/** People and back: the import is still there, on Home and after the app starts again. */
export const peopleAndBackStage: MobileStage = {
  name: 'people and back',
  knownFailure: 'Visiting People appears to wipe the import (owner, 2026-12-03)',
  async run(context) {
    const { phone, launchArguments } = context
    await home(context)
    await phone.step('home-before-people')
    await phone.tap('id=tab-people')
    const list = await phone.waitForText(/Maya|New person/)
    await phone.step('people')
    for (const name of Object.keys(people)) {
      expect(list.includes(name), `People does not list ${name}, from the desktop's address book`)
    }
    await phone.tap('id=tab-home')
    const back = await phone.waitForText(/Balance|Send money/)
    await phone.step('home-after-people')
    expect(!/Send money/.test(back), 'Home after People is the welcome screen: the import is gone')
    await phone.tap('Accounts')
    const sheet = await phone.waitForText(/Import from Newframe/)
    await phone.step('accounts-after-people')
    for (const name of MOVED) {
      expect(sheet.includes(name), `Accounts after People does not list ${name}`)
    }
    await phone.launch(launchArguments)
    const relaunched = await phone.waitForText(/Balance|Send money/)
    await phone.step('relaunched-after-people')
    expect(!/Send money/.test(relaunched), 'The app started again on Welcome: the import is gone')
    return {}
  }
}

/** New person: named and saved, then in People. */
export const addPersonStage: MobileStage = {
  name: 'add a person',
  async run(context) {
    const { phone } = context
    const rae = wallet(26)
    await home(context)
    await phone.tap('id=tab-people')
    await phone.tap('New person')
    await phone.waitForText(/New person/)
    await phone.fill('id=person-name', 'Rae')
    await phone.fill('id=person-address', rae.address)
    await phone.command('keyboard', 'dismiss').catch(() => undefined)
    await phone.step('new-person-filled')
    await phone.tap('id=save-person')
    await phone.tap('id=tab-people')
    await phone.waitForText(/Rae/)
    await phone.step('people-with-rae')
    return { address: rae.address }
  }
}

/** Opens Send and picks the payee by address, as a person pastes their other account's address. */
async function sendToAddress(context: MobileContext, address: string) {
  const { phone } = context
  await phone.tap('Send')
  await phone.waitForText(/Name or address/)
  await phone.fill('id=who-input', address)
  await phone.tap('id=pay-address')
  await phone.waitForText(/Add a note/)
}

const owners = {
  mainUsdc: [USDC, main.address, 6],
  savingsUsdc: [USDC, savings.address, 6],
  savingsEurc: [EURC, savings.address, 6]
} as const

/** Main pays Savings $5 from held dollars: exactly 5 USDC moves on Anvil. */
export const payOwnAccountStage: MobileStage = {
  name: 'pay own account in dollars',
  async run(context) {
    const { phone } = context
    const before = await balances(context, owners)
    await home(context)
    await sendToAddress(context, savings.address)
    await sendIn(context, 'USD')
    await phone.keypad('5')
    await phone.waitForText(/[Yy]ou h(ave|old)/)
    await phone.tap('Review')
    await phone.waitForText(/receives/)
    await phone.step('review-to-savings')
    await pay(context)
    await phone.waitForText(/received/, 60_000)
    await phone.step('sent-to-savings')
    const after = await balances(context, owners)
    expect(
      parseUnits(after.savingsUsdc, 6) - parseUnits(before.savingsUsdc, 6) === 5_000_000n,
      `Savings received ${after.savingsUsdc} - ${before.savingsUsdc} USDC, not 5`
    )
    expect(
      parseUnits(before.mainUsdc, 6) - parseUnits(after.mainUsdc, 6) === 5_000_000n,
      `Main paid ${before.mainUsdc} - ${after.mainUsdc} USDC, not 5`
    )
    await phone.tap('id=done')
    return { before, after }
  }
}

/** Main pays Savings €3 with dollars, converted by the local Flash stand-in: at least 3 EURC arrive. */
export const convertToOwnAccountStage: MobileStage = {
  name: 'pay own account in euros, converted',
  async run(context) {
    const { phone } = context
    const before = await balances(context, owners)
    await home(context)
    await sendToAddress(context, savings.address)
    await sendIn(context, 'EUR')
    await phone.keypad('3')
    await phone.tap('Next: pay with')
    await phone.waitForText(/\$3\./, 30_000)
    await phone.tap('id=pay-with-USDC')
    await phone.waitForText(/receives at least/)
    await phone.step('review-convert-to-savings')
    await pay(context)
    await phone.waitForText(/received/, 90_000)
    await phone.step('converted-to-savings')
    const after = await balances(context, owners)
    const delivered = parseUnits(after.savingsEurc, 6) - parseUnits(before.savingsEurc, 6)
    expect(delivered >= 3_000_000n, `Savings received ${formatUnits(delivered, 6)} EURC, under the typed 3`)
    expect(after.mainUsdc !== before.mainUsdc, 'Main paid no dollars for the euros')
    await phone.tap('id=done')
    return { before, after }
  }
}

/** Savings, chosen on the phone, shows what Main sent it: the dollars and the euros, on Home and in Activity. */
export const receivingAccountStage: MobileStage = {
  name: 'receiving account sees it',
  async run(context) {
    const { phone } = context
    await home(context)
    await chooseAccount(context, 'Savings')
    await phone.step('home-savings')
    await phone.tap('Activity')
    const activity = await phone.waitForText(/\+\$5\.00/, 30_000)
    await phone.step('activity-savings')
    expect(/€3\.\d\d/.test(activity), 'Savings Activity does not show the euros received')
    await home(context)
    await chooseAccount(context, 'Main')
    return {}
  }
}

/** The desktop dev app, refreshed, holds the same Savings balances Anvil does. */
export const desktopSeesFundsStage: MobileStage = {
  name: 'desktop shows the moved funds',
  async run(context) {
    const { driver, runtime, tray } = context
    const onChain = await balances(context, owners)
    const usdc = await desktopBalance(context, savings.address, USDC)
    const eurc = await desktopBalance(context, savings.address, EURC)
    await driver.selectAccount(
      { id: savings.address.toLowerCase(), address: savings.address.toLowerCase() },
      'Savings'
    )
    await tray.getByRole('tab', { name: 'Positions' }).click()
    await runtime.screenshot(tray, 'desktop-savings-positions.png')
    expect(
      usdc === parseUnits(onChain.savingsUsdc, 6),
      `The desktop shows Savings with ${usdc} USDC units; Anvil has ${onChain.savingsUsdc}`
    )
    expect(
      eurc === parseUnits(onChain.savingsEurc, 6),
      `The desktop shows Savings with ${eurc} EURC units; Anvil has ${onChain.savingsEurc}`
    )
    return { onChain, desktop: { usdc: String(usdc), eurc: String(eurc) } }
  }
}
