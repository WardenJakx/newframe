import { formatRequestCode } from '@newframe/schema/requestCode'
import { formatUnits, parseUnits } from 'ethers'

import {
  EURC,
  USDC,
  WETH,
  allowance,
  approveSettlement,
  exportFrames,
  main,
  payMain,
  payerState,
  people,
  stranger,
  unknownShop
} from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { balances, expect, field, home, line, mainOrders, orderHashOf, sendTo, standIn } from './helpers.ts'

const lastOrder = async (context: MobileContext) =>
  (await standIn(context.flashUrl).listOrders(main.address, {})).orders.at(-1)

/** AS2: $20 to Maya from held dollars: exactly 20.000000 USDC arrives, the payer pays exactly that in one transfer. */
export const payHeldStage: MobileStage = {
  name: 'pay-held',
  async run(context) {
    const { driver } = context
    const owners = { maya: [USDC, people.Maya.address, 6], payer: [USDC, main.address, 6] } as const
    const before = await balances(context, owners)
    const stateBefore = await payerState(context.anvilRpcUrl)
    const ordersBefore = (await mainOrders(context)).length
    await home(context)
    await sendTo(context, 'Maya', '20', 'USD')
    await driver.step('how-much')
    await driver.tap('Review')
    await driver.waitForText(/receives/)
    await driver.step('review-held')
    await driver.tap('id=pay')
    await driver.waitForText(/Maya received/, 60_000)
    await driver.step('sent')
    const after = await balances(context, owners)
    const stateAfter = await payerState(context.anvilRpcUrl)
    expect(
      parseUnits(after.maya, 6) - parseUnits(before.maya, 6) === 20_000_000n,
      `Maya received ${after.maya} - ${before.maya}`
    )
    expect(
      parseUnits(before.payer, 6) - parseUnits(after.payer, 6) === 20_000_000n,
      `The payer paid ${before.payer} - ${after.payer}`
    )
    expect(
      stateAfter.nonce === stateBefore.nonce + 1,
      `The payer sent ${stateAfter.nonce - stateBefore.nonce} transactions`
    )
    expect((await mainOrders(context)).length === ordersBefore, 'A held payment placed a Flash order')
    await driver.tap('id=done')
    await driver.tap('People')
    await driver.tap('id=person-Maya')
    await driver.waitForText(/\$20\.00/)
    await driver.step('person-history')
    return { before, after, transactions: stateAfter.nonce - stateBefore.nonce }
  }
}

/** AS3, AS4: €20 to Theo paid with dollars. The order names Theo; at least 20 EURC arrive; Details is the order. */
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
    // Review shows who and how much; the order's fields are only behind Details.
    const reviewSheet = review.slice(review.indexOf('review-name') > 0 ? review.indexOf('review-name') : 0)
    for (const hidden of ['Order hash', 'EURC', 'Converted by']) {
      expect(!reviewSheet.includes(hidden), `Review shows ${hidden}`)
    }
    const youPay = field(review, 'You pay')
    await driver.tap('Details')
    await driver.waitForText(/Order hash/)
    await driver.step('details')
    await driver.tap('id=details-done')
    await driver.tap('id=pay')
    await driver.waitForText(/Sending to Theo/, 10_000)
    await driver.step('sending')
    await driver.waitForText(/Theo received/, 60_000)
    await driver.step('sent')
    // The receipt is Details for what was paid: compare it with the order Flash holds.
    await driver.tap('Receipt')
    const details = await driver.waitForText(/Order hash/)
    await driver.step('receipt')
    await driver.tap('id=details-done')

    const after = await balances(context, owners)
    const paid = parseUnits(before.payerUsdc, 6) - parseUnits(after.payerUsdc, 6)
    const delivered = parseUnits(after.theoEurc, 6) - parseUnits(before.theoEurc, 6)
    const order = await lastOrder(context)
    expect(order !== undefined, 'No Flash order')
    const qty = String((order as { quote: { inputAmount: string } }).quote.inputAmount)
    expect(
      `$${formatUnits(paid, 6)}`.replace(/0+$/, '').replace(/\.$/, '') ===
        youPay.replace(/0+$/, '').replace(/\.$/, ''),
      `Payer paid ${paid} units; review showed ${youPay}`
    )
    expect(paid === parseUnits(qty, 6), `Payer paid ${paid}; the order spends ${qty}`)
    expect(delivered >= 20_000_000n, `Theo received ${delivered} EURC units, under the typed 20`)
    expect(
      String(order.recipientAddress).toLowerCase() === people.Theo.address.toLowerCase(),
      'The Flash order did not name Theo'
    )
    // Every Details row is the order Flash holds.
    expect(
      field(details, 'Pays') === `USDC ${qty}`,
      `Details Pays ${field(details, 'Pays')}; order spends ${qty}`
    )
    expect(field(details, 'Receives') === 'EURC 20 or more', `Details Receives ${field(details, 'Receives')}`)
    expect(field(details, 'Network') === 'Anvil', 'Details Network')
    expect(
      field(details, 'Order hash') === orderHashOf(order),
      'Details Order hash is not the order Flash holds'
    )
    expect(
      details.toLowerCase().includes(people.Theo.address.toLowerCase()),
      'Details To is not the order recipient'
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
    await driver.command('keyboard', 'dismiss').catch(() => undefined)
    await driver.step('new-person')
    await driver.tap('id=new-person-currency')
    await driver.waitForText(/Your currency/)
    await driver.step('new-person-currency-open')
    await driver.tap('id=receives-yours')
    await driver.waitForText(/Your currency/)
    await driver.command('keyboard', 'dismiss').catch(() => undefined)
    await driver.tap('id=save-person')
    await driver.waitForText(/received/)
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

/** AS5: a request code from someone in the address book under another name, then one from a stranger. */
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
      name: 'Coffee Promo'
    })
    await home(context, { scan: known })
    await driver.tap('Scan')
    const review = await driver.waitForText(/receives/)
    expect(
      review.includes('Corner Coffee') && !review.includes('Coffee Promo'),
      'A known request did not show the address-book name over the code’s'
    )
    expect(review.includes('In your address book'), 'A known request did not say it is in the address book')
    expect(
      field(review, 'You pay') === '$4.50' && /"\$4\.50"/.test(review),
      'The request’s amount and currency are not on review'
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
    await driver.step('scanned-unknown')
    expect(strange.includes('Not in your address book'), 'An unknown request did not show the yellow mark')
    expect(
      field(strange, 'You pay') === '$4.50',
      'The unknown request’s amount and currency are not on review'
    )
    return { known, unknown }
  }
}

/** AS7: Your currency to Euro; new payments and new people start in euros; a person set to US dollar starts in dollars. */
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
    const euros = await driver.waitForText(/"€[\d,]+\.\d\d"/)
    expect(!/"\$[\d,]+\.\d\d"/.test(euros), 'A side value on Home is still in dollars')
    await driver.step('home-euro')
    await sendTo(context, 'Lena', '10')
    const amount = await driver.waitForText(/Euro/)
    expect(
      line(amount, 'Euro') !== undefined && !/US dollar/.test(amount),
      'A new payment did not start in euros'
    )
    await driver.step('new-payment-euro')

    await home(context)
    await driver.tap('People')
    await driver.tap('New person')
    const fresh = await driver.waitForText(/New person/)
    expect(/Euro · Your currency/.test(fresh), 'A new person does not start in euros')

    await home(context)
    await driver.tap('People')
    await driver.tap('id=person-Priya')
    await driver.waitForText(/Receives Euro/)
    await driver.step('person')
    await driver.tap('id=person-receives')
    await driver.waitForText(/Priya receives/)
    await driver.step('person-change-currency')
    await driver.tap('id=receives-USD')
    await driver.waitForText(/Receives US dollar/)
    await driver.tap('Send')
    const dollars = await driver.waitForText(/Add a note/)
    expect(
      dollars.includes('US dollar') && line(dollars, '"Euro"') === undefined,
      'Paying Priya did not start in dollars'
    )
    await driver.step('person-pays-dollars')
    return { yourCurrency: 'EUR', priya: 'USD' }
  }
}

/** AS8: Maya pays the imported account on Anvil; Activity shows that received row within 15 seconds, under her name. */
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
    expect(
      line(activity, 'Maya', '+$25.00') !== undefined,
      'The received row does not show the sender’s address-book name'
    )
    await driver.step('activity-received')
    return { seconds }
  }
}

/**
 * MN3: the stand-in fills 0.3% below the quote. At margin 0 the order carries a tolerance of exactly zero, so it
 * reverts and no money moves; were the app to stop sending zero, the stand-in's own default would let it fill.
 * Once with the approval already in place, once on a first use (paying with ether: wrap and approval first).
 */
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
      payerWeth: [WETH, main.address, 18],
      samEurc: [EURC, people.Sam.address, 6]
    } as const
    await approveSettlement(context.anvilRpcUrl, USDC)
    await shortfall(0.003)
    try {
      const before = await balances(context, owners)
      const stateBefore = await payerState(context.anvilRpcUrl)
      const allowanceBefore = await allowance(context.anvilRpcUrl, USDC)
      await home(context)
      await sendTo(context, 'Sam', '10', 'EUR')
      await driver.tap('Next: pay with')
      await driver.waitForText(/\$11\./, 30_000)
      await driver.tap('id=pay-with-USDC')
      await driver.waitForText(/receives at least/)
      await driver.tap('id=pay')
      await driver.waitForText(/did not go through/, 90_000)
      await driver.step('could-not-send')
      const after = await balances(context, owners)
      const stateAfter = await payerState(context.anvilRpcUrl)
      expect(
        JSON.stringify(before) === JSON.stringify(after),
        `Money moved: ${JSON.stringify({ before, after })}`
      )
      expect(
        stateAfter.ether === stateBefore.ether && stateAfter.nonce === stateBefore.nonce,
        'Ether moved or a transaction was sent'
      )
      expect((await allowance(context.anvilRpcUrl, USDC)) === allowanceBefore, 'The allowance moved')
      const order = (await lastOrder(context)) as
        | { status: string; rawError?: string; quote: { raw: { local: { maxSlippage?: string } } } }
        | undefined
      expect(
        order?.status === 'ORDER_STATUS_REJECTED',
        `The order was not rejected: ${JSON.stringify(order?.status)}`
      )
      expect(
        order.quote.raw.local.maxSlippage === '0',
        `The order carried tolerance ${order.quote.raw.local.maxSlippage}, not zero`
      )

      // First use: ether is wrapped and approved, then the order reverts. Sam gets nothing; only network fees left.
      const firstBefore = await balances(context, owners)
      const firstState = await payerState(context.anvilRpcUrl)
      await home(context)
      await sendTo(context, 'Sam', '10', 'EUR')
      await driver.tap('Next: pay with')
      await driver.waitForText(/Ξ0\./, 30_000)
      await driver.tap('id=pay-with-ETH')
      await driver.waitForText(/receives at least/)
      await driver.tap('id=pay')
      // Wrap and approval run first: leave the Sending screen, and Recent shows the payment as Sending.
      await driver.waitForText(/Sending to Sam/, 10_000)
      await driver.tap('Close')
      await driver.waitForText(/Balance/)
      await driver.step('home-sending-row')
      const ended = await driver.waitForText(/Not sent/, 90_000)
      await driver.step('home-not-sent-row')
      const firstAfter = await balances(context, owners)
      const firstStateAfter = await payerState(context.anvilRpcUrl)
      expect(firstAfter.samEurc === firstBefore.samEurc, 'Sam received euros from a reverted order')
      const wrapped = parseUnits(firstAfter.payerWeth, 18) - parseUnits(firstBefore.payerWeth, 18)
      const etherOut = firstState.ether - firstStateAfter.ether
      expect(etherOut - wrapped < parseUnits('0.01', 18), 'More than network fees left the payer')
      expect(line(ended, 'Sam', 'Not sent') !== undefined, 'Recent does not show the payment as not sent')
      return {
        approved: {
          before,
          after,
          order: {
            status: order.status,
            rawError: order.rawError,
            maxSlippage: order.quote.raw.local.maxSlippage
          }
        },
        firstUse: {
          before: firstBefore,
          after: firstAfter,
          wrappedWei: wrapped.toString(),
          etherOutWei: etherOut.toString()
        }
      }
    } finally {
      await shortfall(0)
    }
  }
}

/** Faces only the agreed screens no other stage reaches: Receive, Request, Balance, nothing covers, Scan, import. */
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

    // A conversion held unfilled for a while: Recent shows it as Sending.
    const delay = (ms: number) =>
      fetch(`${context.flashUrl.replace(/\/v1$/, '')}/local/fill-delay`, {
        method: 'POST',
        body: JSON.stringify({ ms })
      })
    await delay(20_000)
    try {
      await home(context)
      await sendTo(context, 'Theo', '1', 'EUR')
      await driver.tap('Next: pay with')
      await driver.waitForText(/\$1\./, 30_000)
      await driver.tap('id=pay-with-USDC')
      await driver.waitForText(/receives at least/)
      await driver.tap('id=pay')
      await driver.waitForText(/Sending to Theo/, 10_000)
      await driver.tap('Close')
      const sending = await driver.waitForText(/"Theo, Sending/, 10_000)
      expect(line(sending, 'Theo', 'Sending') !== undefined, 'Recent does not show the payment as Sending')
      await driver.step('home-sending-row')
    } finally {
      await delay(1_000)
    }

    await home(context)
    await driver.tap('id=balance')
    await driver.waitForText(/You can pay in/)
    await driver.step('balance')

    await home(context)
    await sendTo(context, 'Lena', '0.0084', 'ETH')
    await driver.waitForText(/you have Ξ/)
    await driver.step('how-much-held-other-currency')

    await home(context)
    await sendTo(context, 'Lena', '50000', 'EUR')
    await driver.tap('Next: pay with')
    await driver.waitForText(/No single balance covers/, 30_000)
    await driver.step('pay-with-nothing-covers')

    await home(context)
    await driver.tap('Scan')
    await driver.acceptAlert()
    await driver.waitForText(/Point at a Newframe or wallet code/)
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
    await sendTo(context, 'Maya', '1', 'USD')
    await driver.tap('Review')
    await driver.waitForText(/receives/)
    console.log(
      '[mobile-harness] owner: at the Face ID sheet, refuse it (Cancel or look away until it fails)'
    )
    await driver.tap('id=pay')
    const message = await driver.waitForText(/Face ID did not unlock this account/, 600_000)
    await driver.step('face-id-refused')
    const after = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    expect(before.maya === after.maya, 'Money moved without Face ID')
    return { before, after, message: /Not sent[^"]*/.exec(message)?.[0] }
  }
}
