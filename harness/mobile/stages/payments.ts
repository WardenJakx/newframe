import { formatRequestCode } from '@newframe/schema/requestCode'
import { parseUnits } from 'ethers'

import { EURC, USDC, exportFrames, main, payMain, people, stranger, unknownShop } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { balances, expect, field, home, mainOrders, sendTo, standIn } from './helpers.ts'

/** AS2: $20 to Maya from held dollars: exactly 20.000000 USDC arrives, one plain transfer, no Flash order. */
export const payHeldStage: MobileStage = {
  name: 'pay-held',
  async run(context) {
    const { driver } = context
    const before = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    const ordersBefore = (await mainOrders(context)).length
    await home(context)
    await sendTo(context, 'Maya', '20')
    await driver.step('how-much')
    await driver.tap('Review')
    await driver.waitForText(/receives/)
    await driver.step('review-held')
    await driver.tap('id=pay')
    await driver.waitForText(/Maya received/, 60_000)
    await driver.step('sent')
    const after = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    const received = parseUnits(after.maya, 6) - parseUnits(before.maya, 6)
    expect(received === 20_000_000n, `Maya received ${received} USDC units, expected 20000000`)
    expect((await mainOrders(context)).length === ordersBefore, 'A held payment placed a Flash order')
    return { before, after, received: '20.000000' }
  }
}

/** AS3, AS4: €20 to Theo paid with dollars. The order names Theo; at least 20 EURC arrive; the payer pays the review's cost. */
export const payConversionStage: MobileStage = {
  name: 'pay-conversion',
  async run(context) {
    const { driver } = context
    const owners = { payerUsdc: [USDC, main.address, 6], theoEurc: [EURC, people.Theo.address, 6] } as const
    const before = await balances(context, owners)
    await home(context)
    await sendTo(context, 'Theo', '')
    await driver.tap('id=send-currency')
    await driver.waitForText(/Theo receives/)
    await driver.step('switch-currency')
    await driver.tap('id=receives-EUR')
    await driver.keypad('20')
    await driver.waitForText(/you hold no euros/)
    await driver.step('how-much-unheld')
    await driver.tap('Next: pay with')
    await driver.waitForText(/at least/)
    await driver.waitForText(/\$22\./, 30_000)
    await driver.step('pay-with')
    await driver.tap('id=pay-with-USDC')
    const review = await driver.waitForText(/receives at least/)
    await driver.step('review-converting')
    const youPay = field(review, 'You pay')
    await driver.tap('Details')
    const details = await driver.waitForText(/Order hash/)
    await driver.step('details')
    await driver.tap('Done')
    await driver.tap('id=pay')
    // Approval on first use, then the order and its fill: the Sending screen shows meanwhile.
    await driver.waitForText(/Sending to Theo/, 10_000)
    await driver.step('sending')
    await driver.waitForText(/Theo received/, 90_000)
    await driver.step('sent-converted')

    const after = await balances(context, owners)
    const paid = parseUnits(before.payerUsdc, 6) - parseUnits(after.payerUsdc, 6)
    const delivered = parseUnits(after.theoEurc, 6) - parseUnits(before.theoEurc, 6)
    expect(
      `$${(Number(paid) / 1e6).toFixed(2)}` === youPay,
      `Payer paid ${paid} units; review showed ${youPay}`
    )
    expect(delivered >= 20_000_000n, `Theo received ${delivered} EURC units, under the typed 20`)
    const order = (await standIn(context.flashUrl).listOrders(main.address, {})).orders.at(-1)
    expect(
      order !== undefined &&
        String(order.recipientAddress).toLowerCase() === people.Theo.address.toLowerCase(),
      'The Flash order did not name Theo'
    )
    expect(
      details.toLowerCase().includes(people.Theo.address.toLowerCase()),
      'Details does not show the recipient the order names'
    )
    return {
      before,
      after,
      youPay,
      paidUnits: paid.toString(),
      deliveredUnits: delivered.toString(),
      order: order.orderId
    }
  }
}

/** AS6: pay a pasted address, name it from Sent; it is in People and gets the green mark next time. */
export const payNewAddressStage: MobileStage = {
  name: 'pay-new-address',
  async run(context) {
    const { driver } = context
    await home(context)
    await driver.tap('Send')
    await driver.waitForText(/Name or address/)
    await driver.step('who')
    await driver.fill('id=who-input', stranger.address)
    await driver.tap('id=pay-address')
    await driver.keypad('5')
    await driver.tap('Review')
    await driver.waitForText(/New address/)
    await driver.step('review-new-address')
    await driver.tap('id=pay')
    await driver.waitForText(/received/, 60_000)
    await driver.step('sent-new-address')
    await driver.tap('Name this address')
    await driver.waitForText(/New person/)
    await driver.fill('id=person-name', 'Noor')
    await driver.step('new-person')
    await driver.tap('id=save-person')
    await driver.tap('id=done')
    await driver.tap('People')
    await driver.waitForText(/Noor/)
    await driver.step('people-named')
    await driver.tap('Home')
    await sendTo(context, 'Noor', '1')
    await driver.tap('Review')
    await driver.waitForText(/In your address book/)
    await driver.step('review-named')
    return { address: stranger.address }
  }
}

/** AS5: a request code from someone in the address book, then one from a stranger whose name is unchecked. */
export const scanRequestStage: MobileStage = {
  name: 'scan-request',
  async run(context) {
    const { driver } = context
    const known = formatRequestCode({
      v: 1,
      recipient: people['Corner Coffee'].address,
      currency: 'USD',
      amount: '4.50',
      note: 'Coffee',
      name: 'Corner Coffee'
    })
    await home(context, { scan: known })
    await driver.tap('Scan')
    const review = await driver.waitForText(/receives/)
    expect(
      review.includes('Corner Coffee') && review.includes('In your address book'),
      'A known request did not show the address-book name and green mark'
    )
    await driver.step('scanned-known')

    const unknown = formatRequestCode({
      v: 1,
      recipient: unknownShop.address,
      currency: 'USD',
      amount: '4.50',
      name: 'Corner Coffee'
    })
    await home(context, { scan: unknown })
    await driver.tap('Scan')
    const strange = await driver.waitForText(/Name set by this code, not checked/)
    expect(strange.includes('Not in your address book'), 'An unknown request did not show the yellow mark')
    await driver.step('scanned-unknown')
    return { known, unknown }
  }
}

/** AS7: Your currency to Euro; a person set to US dollar starts in dollars. */
export const yourCurrencyStage: MobileStage = {
  name: 'your-currency',
  async run(context) {
    const { driver } = context
    await home(context)
    await driver.step('home')
    await driver.tap('id=your-currency')
    await driver.waitForText(/Your currency/)
    await driver.step('your-currency')
    await driver.tap('id=currency-EUR')
    const euros = await driver.waitForText(/€[\d,]+\.\d\d/)
    expect(!/"\$[\d,]+\.\d\d"/.test(euros.split('Send')[0]), 'The balance still shows dollars')
    await driver.step('home-euro')
    await sendTo(context, 'Lena', '')
    await driver.waitForText(/Euro/)
    await driver.step('new-payment-euro')

    await home(context)
    await driver.tap('People')
    await driver.waitForText(/Priya/)
    await driver.tap('id=person-Priya')
    await driver.waitForText(/Receives Euro/)
    await driver.step('person')
    await driver.tap('id=person-receives')
    await driver.waitForText(/Priya receives/)
    await driver.step('person-change-currency')
    await driver.tap('id=receives-USD')
    await driver.waitForText(/Receives US dollar/)
    await driver.tap('Send')
    await driver.waitForText(/US dollar/)
    await driver.step('person-pays-dollars')
    return { yourCurrency: 'EUR', priya: 'USD' }
  }
}

/** AS8: Maya pays the imported account on Anvil; Activity shows it within 15 seconds under her name. */
export const receiveStage: MobileStage = {
  name: 'receive',
  async run(context) {
    const { driver } = context
    await home(context)
    await driver.tap('Activity')
    await driver.waitForText(/Activity/)
    const sent = Date.now()
    await payMain(context.anvilRpcUrl, people.Maya, '25')
    const activity = await driver.waitForText(/\+\$25\.00/, 15_000)
    const seconds = (Date.now() - sent) / 1000
    expect(/Maya/.test(activity), 'The received row does not show the sender’s address-book name')
    await driver.step('activity-received')
    return { seconds }
  }
}

/** MN3: the stand-in fills 1% below the quote; at margin 0 the conversion reverts and no money moves. */
export const belowFloorStage: MobileStage = {
  name: 'below-floor',
  async run(context: MobileContext) {
    const { driver } = context
    const shortfall = (fraction: number) =>
      fetch(`${context.flashUrl.replace(/\/v1$/, '')}/local/fill-shortfall`, {
        method: 'POST',
        body: JSON.stringify({ fraction })
      })
    const owners = {
      payerUsdc: [USDC, main.address, 6],
      payerEurc: [EURC, main.address, 6],
      samEurc: [EURC, people.Sam.address, 6]
    } as const
    await shortfall(0.01)
    try {
      const before = await balances(context, owners)
      await home(context)
      await sendTo(context, 'Sam', '10')
      await driver.tap('Next: pay with')
      await driver.waitForText(/\$11\./, 30_000)
      await driver.tap('id=pay-with-USDC')
      await driver.waitForText(/receives at least/)
      await driver.tap('id=pay')
      await driver.waitForText(/did not go through/, 90_000)
      await driver.step('could-not-send')
      const after = await balances(context, owners)
      expect(
        JSON.stringify(before) === JSON.stringify(after),
        `Money moved: ${JSON.stringify({ before, after })}`
      )
      const order = (await standIn(context.flashUrl).listOrders(main.address, {})).orders.at(-1)
      expect(
        String(order?.status) === 'ORDER_STATUS_REJECTED',
        `The below-floor order was not rejected: ${JSON.stringify(order)}`
      )
      return {
        before,
        after,
        order: { id: order?.orderId, status: order?.status, rawError: order?.rawError }
      }
    } finally {
      await shortfall(0)
    }
  }
}

/** The agreed screens no other stage reaches: Receive, Request, Balance, nothing covers, Scan, import progress. */
export const screensStage: MobileStage = {
  name: 'screens',
  async run(context) {
    const { driver } = context
    await home(context)
    await driver.tap('Receive')
    await driver.waitForText(/Set amount/)
    await driver.step('receive')
    await driver.tap('Set amount')
    await driver.keypad('20')
    await driver.fill('Add a note', 'Dinner')
    await driver.tap('Show code')
    await driver.waitForText(/Share/)
    await driver.step('request')

    await home(context)
    await driver.tap('id=balance')
    await driver.waitForText(/You can pay in/)
    await driver.step('balance')

    await home(context)
    await sendTo(context, 'Lena', '50000')
    await driver.tap('Next: pay with')
    await driver.waitForText(/No single balance covers/, 30_000)
    await driver.step('pay-with-nothing-covers')

    await home(context, { scan: 'not-a-code' })
    await driver.tap('Scan')
    await driver.waitForText(/cannot be paid from here/)
    await driver.step('scan')

    const frames = await exportFrames()
    await home(context, { scan: frames.slice(0, Math.ceil(frames.length / 3)).join(' ') })
    await driver.tap('Accounts')
    await driver.tap('Import from Newframe')
    await driver.waitForText(/Hold steady/)
    await driver.waitForText(/[1-9]\d*%/)
    await driver.step('import-scan-progress')
    return {}
  }
}

/** MN4, MN7 on a real iPhone only: the owner refuses the Face ID sheet; nothing is sent and one message shows. */
export const faceIdRefusedStage: MobileStage = {
  name: 'face-id-refused',
  async run(context) {
    if (context.isSimulator) {
      return {
        skipped: 'The Simulator does not enforce Face ID; this stage runs on the phone with its owner.'
      }
    }
    const { driver } = context
    const before = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    await home(context)
    await sendTo(context, 'Maya', '1')
    await driver.tap('Review')
    await driver.waitForText(/receives/)
    console.log(
      '[mobile-harness] owner: at the Face ID sheet, refuse it (Cancel or look away until it fails)'
    )
    await driver.tap('id=pay')
    await driver.waitForText(/did not go through/, 600_000)
    const message = await driver.waitForText(/Face ID did not unlock this account/)
    await driver.step('face-id-refused')
    const after = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    expect(before.maya === after.maya, 'Money moved without Face ID')
    return { before, after, message: /Not sent[^"]*/.exec(message)?.[0] }
  }
}
