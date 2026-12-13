// The flows a person runs first with accounts moved from the desktop: what they hold (an account with ether alone
// too), People and back, a new person, paying their own other account (same currency and a conversion), that account
// seeing it under the payer's name, and the desktop too.
import { formatUnits, parseUnits } from 'ethers'

import { anvilRpcUrl, contractsDir } from '../../newframe/core/config.ts'
import { desktopBalance, importKey, receiveOnlyAccounts } from '../desktop.ts'
import { EURC, USDC, accounts, fundPayer, main, people, savings, wallet, watched } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import {
  balances,
  expect,
  field,
  home,
  latestOrder,
  line,
  movedNames,
  orderTypedData,
  pay,
  sendIn
} from './helpers.ts'

/** Dollar totals at the stand-in's prices ($2,400 an ether): Main 1,962.10 USDC and 10 ether; Spending 2 ether alone. */
const TOTALS = { Main: '$25,962.10', Spending: '$4,800.00' }
const shown = (amount: string) => new RegExp(`"${amount.replace(/[$.]/g, '\\$&')}"`)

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

/**
 * Home shows each account's real total, not a dash: Main with dollars and ether, and Spending with ether alone (no
 * stablecoin to price against: the owner's "—").
 */
export const homeTotalStage: MobileStage = {
  name: 'home total',
  async run(context) {
    const { phone } = context
    await home(context)
    for (const name of ['Main', 'Spending'] as const) {
      await chooseAccount(context, name)
      const screen = await phone.waitForText(shown(TOTALS[name]), 30_000).catch(async (error: unknown) => {
        await phone.step(`home-${name.toLowerCase()}-no-total`)
        throw new Error(`Home for ${name} shows no ${TOTALS[name]}: ${String(error)}`)
      })
      await phone.step(`home-${name.toLowerCase()}`)
      expect(!/"—"/.test(screen), `Home for ${name} shows a dash`)
    }
    await chooseAccount(context, 'Main')
    return { totals: TOTALS }
  }
}

/** Balance: what the account holds, each currency it can pay in. */
export const balanceStage: MobileStage = {
  name: 'balance screen',
  async run(context) {
    const { phone } = context
    await home(context)
    await phone.tap('id=balance')
    const screen = await phone.waitForText(/Assets/)
    await phone.step('balance')
    expect(/US dollar/.test(screen) && /Ether/.test(screen), 'Balance does not list dollars and ether')
    return {}
  }
}

/**
 * People and back (the owner's "import wiped"): the back gesture on People stays in the app's tabs, never on an emptied
 * import screen; Home, Accounts and a relaunch still hold the import.
 */
export const peopleAndBackStage: MobileStage = {
  name: 'people and back',
  async run(context) {
    const { phone, launchArguments } = context
    const gone = /Send money|Ready to import|Enter your|Hold steady/
    await home(context)
    await phone.step('home-before-people')
    await phone.tap('id=tab-people')
    const list = await phone.waitForText(/\[button\] "New person"/)
    await phone.step('people')
    for (const name of Object.keys(people)) {
      expect(list.includes(name), `People does not list ${name}, from the desktop's address book`)
    }
    // Back, as a person swipes it: nothing behind the tabs (it changes nothing), and never an emptied import.
    const moved = await phone.back()
    const behind = await phone.waitForText(/People|Balance/)
    await phone.step('people-back')
    expect(!gone.test(behind), `Back from People ${moved ? 'left' : 'stayed outside'} the tabs:\n${behind}`)
    await phone.tap('id=tab-home')
    const back = await phone.waitForText(/Balance|Send money/)
    await phone.step('home-after-people')
    expect(!gone.test(back), 'Home after People is not Home: the import is gone')
    await phone.tap('Accounts')
    const sheet = await phone.waitForText(/Import from Newframe/)
    await phone.step('accounts-after-people')
    for (const name of movedNames(context)) {
      expect(sheet.includes(name), `Accounts after People does not list ${name}`)
    }
    await phone.launch(launchArguments)
    const relaunched = await phone.waitForText(/Balance|Send money/)
    await phone.step('relaunched-after-people')
    expect(!gone.test(relaunched), 'The app started again on Welcome: the import is gone')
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
    // Save sits under the keyboard.
    await phone.endEditing()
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
    const review = await phone.waitForText(/"receives at least"/)
    await phone.step('review-convert-to-savings')
    const youPay = field(review, 'You pay')
    await pay(context)
    await phone.waitForText(/received/, 90_000)
    await phone.step('converted-to-savings')
    const after = await balances(context, owners)
    const order = (await latestOrder(context)) as { quote: { inputAmount: string } } | undefined
    expect(order !== undefined, 'No Flash order for the conversion')
    const paid = parseUnits(before.mainUsdc, 6) - parseUnits(after.mainUsdc, 6)
    const delivered = parseUnits(after.savingsEurc, 6) - parseUnits(before.savingsEurc, 6)
    const trimmed = (amount: string) => amount.replace(/0+$/, '').replace(/[.]$/, '')
    // Main's debit is exactly what review said and what the order spends; Savings gets the typed 3, and not over 3.10.
    expect(
      paid === parseUnits(order.quote.inputAmount, 6),
      `Main paid ${paid}; the order spends ${order.quote.inputAmount}`
    )
    expect(
      trimmed(`$${formatUnits(paid, 6)}`) === trimmed(youPay),
      `Main paid ${formatUnits(paid, 6)}; review showed ${youPay}`
    )
    expect(
      delivered >= 3_000_000n && delivered <= 3_100_000n,
      `Savings received ${formatUnits(delivered, 6)} EURC for a typed 3`
    )
    expect(
      orderTypedData(order).message.recipient.toLowerCase() === savings.address.toLowerCase(),
      'The signed order does not pay Savings'
    )
    await phone.tap('id=done')
    return { before, after, youPay, paidUnits: String(paid), deliveredUnits: String(delivered) }
  }
}

/**
 * Each account its own activity, under names: Main's Recent names Savings for what it paid; Savings, chosen, shows the
 * dollars and the converted euros from Main (not from the order contract) and none of Main's payments.
 */
export const receivingAccountStage: MobileStage = {
  name: 'receiving account sees it',
  async run(context) {
    const { phone } = context
    await home(context)
    const mainHome = await phone.waitForText(/Recent/, 30_000)
    await phone.step('home-main-recent')
    expect(
      line(mainHome, 'Savings', '$5.00') !== undefined,
      "Main's Recent does not name Savings for the $5.00"
    )
    await chooseAccount(context, 'Savings')
    await phone.step('home-savings')
    await phone.tap('Activity')
    const activity = await phone.waitForText(/[+]€3[.]\d\d/, 30_000)
    await phone.step('activity-savings')
    expect(line(activity, 'Main', '+$5.00') !== undefined, 'Savings does not show +$5.00 from Main')
    expect(
      line(activity, 'Main', '+€3.') !== undefined,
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
