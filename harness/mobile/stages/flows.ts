// The flows a person runs first with accounts moved from the desktop: what Main holds, their own other account seeing
// what Main paid it (pay-held and pay-conversion) under Main's name, and the desktop too.
import { parseUnits } from 'ethers'

import { anvilRpcUrl, contractsDir } from '../../newframe/core/config.ts'
import { desktopBalance, importKey, receiveOnlyAccounts } from '../desktop.ts'
import { EURC, USDC, accounts, fundPayer, people, savings, watched } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { balances, expect, home, line } from './helpers.ts'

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
    context.moved = [
      ...Object.keys(accounts).map((name) => ({ name, type: 'hot' as const })),
      ...(await receiveOnlyAccounts(context, watched.address))
    ]
    // Token balances on the desktop come from Flash's (here the stand-in's) balances, as the phone's do; a copied
    // profile may have discovery off or on another provider.
    await driver.executeCommand(driver.tray, {
      type: 'settings.update',
      setting: 'auto-discover-tokens',
      provider: 'flash',
      value: true
    })
    await driver.executeCommand(driver.tray, {
      type: 'address-book.import',
      entries: Object.entries(people).map(([name, person]) => ({ address: person.address, name }))
    })
    await services.start(bridge)
    await services.start(phone)
    // Uninstall and install: every run starts from an empty app.
    await phone.reinstall(target.appPath)
    return { accounts: context.moved, people: Object.keys(people) }
  }
}

/**
 * Opens the Accounts sheet and picks an account by name, then checks the pick: the chosen row is the one marked
 * selected. A tap that lands while the sheet still slides picks the row beside it, so the pick is tried again.
 */
async function chooseAccount({ phone, launchArguments }: MobileContext, name: string) {
  const chosen = new RegExp(`"${name}, (Can send|Receive only)[^"]*" \\[selected\\]`)
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await phone.tap('Accounts')
    if (chosen.test(await phone.waitForText(/Import from Newframe/))) {
      // The sheet has no Close button: the app starts again, on the account kept as chosen.
      await phone.launch(launchArguments)
      await phone.waitForText(/Balance/)
      return
    }
    await phone.tapRow(name)
    await phone.waitForText(/Balance/)
  }
  throw new Error(`${name} could not be chosen in Accounts`)
}

/** Home shows Main's real total, not a dash: 1,962.10 USDC and 10 ether at the stand-in's $2,400 an ether. */
export const homeTotalStage: MobileStage = {
  name: 'home total',
  async run(context) {
    const { phone } = context
    await home(context)
    const screen = await phone.waitForText(/"\$25,962\.10"/, 30_000)
    await phone.step('home-main')
    expect(!/"—"/.test(screen), 'Home for Main shows a dash')
    return {}
  }
}

const owners = { savingsUsdc: [USDC, savings.address, 6], savingsEurc: [EURC, savings.address, 6] } as const

/**
 * Each account its own activity, under names: Main's Recent names Savings for what it paid (pay-held, pay-conversion);
 * Savings, chosen, shows the dollars and the converted euros from Main (not from the order contract) and none of
 * Main's payments.
 */
export const receivingAccountStage: MobileStage = {
  name: 'receiving account sees it',
  async run(context) {
    const { phone } = context
    await home(context)
    const mainHome = await phone.waitForText(/Recent/, 30_000)
    await phone.step('home-main-recent')
    expect(
      line(mainHome, 'Savings', '$20.00') !== undefined,
      "Main's Recent does not name Savings for the $20.00"
    )
    await chooseAccount(context, 'Savings')
    await phone.step('home-savings')
    await phone.tap('Activity')
    const activity = await phone.waitForText(/[+]€20[.]\d\d/, 30_000)
    await phone.step('activity-savings')
    expect(line(activity, 'Main', '+$20.00') !== undefined, 'Savings does not show +$20.00 from Main')
    expect(
      line(activity, 'Main', '+€20.') !== undefined,
      'Savings does not show the converted euros from Main'
    )
    expect(!activity.includes('0x0000…5e77'), 'Savings shows the order contract as a sender')
    const outgoing = activity.split('\n').filter((row) => /"[^"]*, [$€]\d/.test(row))
    expect(outgoing.length === 0, `Savings lists payments it did not make: ${outgoing.join(' | ')}`)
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
    const usdc = await desktopBalance(context, savings.address, USDC, parseUnits(onChain.savingsUsdc, 6))
    const eurc = await desktopBalance(context, savings.address, EURC, parseUnits(onChain.savingsEurc, 6))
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
