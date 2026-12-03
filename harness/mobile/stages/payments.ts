import { formatRequestCode } from '@newframe/schema/requestCode'
import { formatUnits, getAddress, parseUnits } from 'ethers'

import { marginFor } from '../../../apps/newframe-mobile/src/pay/margins.ts'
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
import {
  balances,
  control,
  expect,
  field,
  home,
  latestOrder,
  line,
  mainOrders,
  orderHashOf,
  orderTypedData,
  rows,
  sendIn,
  sendTo
} from './helpers.ts'

/** The tolerance the app orders a same-network conversion with, read from its own config. */
const SAME_NETWORK_MARGIN = marginFor('USDC', 'EURC', false)

type ListedOrder = {
  orderId: string
  rawError?: string
  status: string
  qty: string
  contraAsset: { ticker: string; chain: { name: string } }
  quote: { inputAmount: string; actions?: { approval?: unknown }; raw: { local: { maxSlippage?: string } } }
}
const newest = async (context: MobileContext) => (await latestOrder(context)) as ListedOrder | undefined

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
    await driver.tap('id=tab-people')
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
    // Review holds exactly who, how much, what is paid with and the fee; nothing more.
    expect(
      JSON.stringify(Object.keys(rows(reviewSheet)).sort()) ===
        JSON.stringify(['Fee', 'Paid with', 'You pay']),
      `Review rows: ${JSON.stringify(rows(reviewSheet))}`
    )
    const youPay = field(review, 'You pay')
    await driver.open('Details', /Order hash/)
    await driver.step('details')
    await driver.tap('id=details-done')
    await driver.tap('id=pay')
    await driver.waitForText(/Sending to Theo/, 10_000)
    await driver.step('sending')
    await driver.waitForText(/Theo received/, 60_000)
    await driver.step('sent')
    // The receipt is Details for what was paid: compare it with the order Flash holds.
    const details = await driver.open('Receipt', /Order hash/)
    await driver.step('receipt')
    await driver.tap('id=details-done')

    const after = await balances(context, owners)
    const paid = parseUnits(before.payerUsdc, 6) - parseUnits(after.payerUsdc, 6)
    const delivered = parseUnits(after.theoEurc, 6) - parseUnits(before.theoEurc, 6)
    const order = await newest(context)
    expect(order !== undefined, 'No Flash order')
    const qty = order.quote.inputAmount
    const signed = orderTypedData(order).message
    expect(
      `$${formatUnits(paid, 6)}`.replace(/0+$/, '').replace(/\.$/, '') ===
        youPay.replace(/0+$/, '').replace(/\.$/, ''),
      `Payer paid ${paid} units; review showed ${youPay}`
    )
    expect(paid === parseUnits(qty, 6), `Payer paid ${paid}; the order spends ${qty}`)
    expect(delivered >= 20_000_000n, `Theo received ${delivered} EURC units, under the typed 20`)
    // The recipient the payer signed, read from the order's typed data.
    expect(
      signed.recipient.toLowerCase() === people.Theo.address.toLowerCase(),
      `The signed order pays ${signed.recipient}, not Theo`
    )
    // Every Details row is the order Flash holds.
    expect(
      field(details, 'Pays') === `USDC ${qty}`,
      `Details Pays ${field(details, 'Pays')}; order spends ${qty}`
    )
    // The sheet's own rows (the screen under it is in the snapshot too): the order's, plus its approval step if any.
    const detailRows = rows(details.slice(details.lastIndexOf('"Details"')))
    expect(
      JSON.stringify(Object.keys(detailRows).sort()) ===
        JSON.stringify(
          [
            'Converted by',
            'From',
            'Network',
            'Order hash',
            'Pays',
            'Price tolerance',
            'Rate',
            'Receives',
            'To',
            ...(order.quote.actions?.approval ? ['Approval'] : [])
          ].sort()
        ),
      `Details rows: ${JSON.stringify(Object.keys(detailRows))}`
    )
    expect(
      field(details, 'Receives') === `${order.contraAsset.ticker} 20.00 or more`,
      `Details Receives ${field(details, 'Receives')}; the order delivers ${order.contraAsset.ticker}`
    )
    expect(
      field(details, 'Network') === order.contraAsset.chain.name,
      `Details Network ${field(details, 'Network')}; the order is on ${order.contraAsset.chain.name}`
    )
    expect(
      field(details, 'Order hash') === orderHashOf(order),
      'Details Order hash is not the order Flash holds'
    )
    expect(
      details.replace(/\s/g, '').includes(getAddress(signed.recipient)),
      'Details To is not the signed recipient, checksummed'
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

/**
 * A submit whose answer is lost: the stand-in places the order and answers 504, as a gateway can. The app finds the
 * order in the payer's list and follows it to the end; it is placed once and Theo is paid.
 */
export const submitAnswerLostStage: MobileStage = {
  name: 'submit-answer-lost',
  async run(context) {
    const { driver } = context
    const owners = { theoEurc: [EURC, people.Theo.address, 6] } as const
    const before = await balances(context, owners)
    const ordersBefore = (await mainOrders(context)).length
    await home(context)
    await sendTo(context, 'Theo', '2', 'EUR')
    await driver.tap('Next: pay with')
    await driver.waitForText(/\$2\./, 30_000)
    await driver.tap('id=pay-with-USDC')
    await driver.waitForText(/receives at least/)
    await control(context, 'lose-submit-answer')
    await driver.tap('id=pay')
    await driver.waitForText(/Theo received/, 90_000)
    await driver.step('sent-after-lost-answer')
    const after = await balances(context, owners)
    expect((await mainOrders(context)).length === ordersBefore + 1, 'The order was not placed exactly once')
    expect(
      parseUnits(after.theoEurc, 6) - parseUnits(before.theoEurc, 6) >= 2_000_000n,
      `Theo received ${after.theoEurc} - ${before.theoEurc} EURC`
    )
    return { before, after }
  }
}

/** AS6: pay a pasted address, name it from Sent; it is in People and gets the green mark next time. */
export const payNewAddressStage: MobileStage = {
  name: 'pay-new-address',
  async run(context) {
    const { driver } = context
    const owners = { stranger: [USDC, stranger.address, 6] } as const
    const before = await balances(context, owners)
    await home(context)
    // The address is copied elsewhere; Send offers it without reading it, and reads it on the tap.
    await driver.command('clipboard', 'write', stranger.address)
    await driver.tap('Send')
    await driver.waitForText(/Use copied address/)
    await driver.step('who')
    await driver.tap('id=use-copied')
    // iOS asks before the app reads what another app copied: proof it is read only now, on the tap.
    await driver.waitForText(/would like to paste/)
    await driver.step('paste-prompt')
    await driver.tap('Allow Paste')
    await driver.waitForText(/Add a note/)
    await sendIn(context, 'USD')
    await driver.keypad('5')
    await driver.tap('Review')
    await driver.waitForText(/New address/)
    await driver.step('review-new-address')
    await driver.tap('id=pay')
    await driver.waitForText(/received/, 60_000)
    await driver.step('sent-new-address')
    const after = await balances(context, owners)
    expect(
      parseUnits(after.stranger, 6) - parseUnits(before.stranger, 6) === 5_000_000n,
      `The stranger received ${after.stranger} - ${before.stranger} USDC, not 5.000000`
    )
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
    await driver.tap('id=tab-people')
    await driver.waitForText(/Noor/)
    await driver.step('people-named')
    await driver.tap('id=tab-home')
    await sendTo(context, 'Noor', '1')
    await driver.tap('Review')
    await driver.waitForText(/In your address book/)
    await driver.step('review-named')
    return { address: stranger.address, before, after }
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
    await driver.tap('id=tab-people')
    await driver.tap('New person')
    const fresh = await driver.waitForText(/New person/)
    expect(/Euro · Your currency/.test(fresh), 'A new person does not start in euros')

    await home(context)
    await driver.tap('id=tab-people')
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
 * MN3: the stand-in fills 0.3% below the quote. The order carries exactly the configured margin (one part in 10^18
 * on one network), so a fill short by more reverts and no money moves; were the app to send no tolerance, the
 * stand-in's own default would let it fill.
 * Once with the approval already in place, once on a first use (paying with ether: wrap and approval first).
 */
export const belowFloorStage: MobileStage = {
  name: 'below-floor',
  async run(context: MobileContext) {
    const { driver } = context
    const shortfall = (fraction: number) => control(context, 'fill-shortfall', { fraction })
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
      // Try again lands on the amount for the same person.
      await driver.tap('Try again')
      const again = await driver.waitForText(/To Sam/)
      expect(
        /Add a note/.test(again) && !/did not go through/.test(again),
        'Try again did not land on the amount'
      )
      await driver.step('try-again')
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
      const order = await newest(context)
      expect(
        order?.status === 'ORDER_STATUS_REJECTED',
        `The order was not rejected: ${JSON.stringify(order?.status)}`
      )
      expect(
        order.quote.raw.local.maxSlippage === SAME_NETWORK_MARGIN,
        `The order carried tolerance ${order.quote.raw.local.maxSlippage}, not the configured ${SAME_NETWORK_MARGIN}`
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
      expect(firstAfter.payerUsdc === firstBefore.payerUsdc, 'The payer’s dollars moved on a first use')
      const firstOrder = await newest(context)
      expect(
        firstOrder !== undefined && firstOrder.orderId !== order.orderId,
        'The first use placed no order'
      )
      expect(
        firstOrder.status === 'ORDER_STATUS_REJECTED',
        `The first-use order was not rejected: ${firstOrder.status}`
      )
      expect(
        firstOrder.quote.raw.local.maxSlippage === SAME_NETWORK_MARGIN,
        `The first-use order carried tolerance ${firstOrder.quote.raw.local.maxSlippage}, not the configured ${SAME_NETWORK_MARGIN}`
      )
      const wrapped = parseUnits(firstAfter.payerWeth, 18) - parseUnits(firstBefore.payerWeth, 18)
      // The wrapped ether stays with the payer: exactly what the order would have spent.
      expect(
        wrapped === parseUnits(firstOrder.quote.inputAmount, 18),
        `The payer kept ${wrapped} wei of wrapped ether; the order spends ${firstOrder.quote.inputAmount}`
      )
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
          etherOutWei: etherOut.toString(),
          order: { status: firstOrder.status, maxSlippage: firstOrder.quote.raw.local.maxSlippage }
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
    await driver.fill('id=request-note', 'Dinner')
    await driver.tap('Show code')
    await driver.waitForText(/Share/)
    await driver.step('request')

    // A conversion held unfilled for a while: Recent shows it as Sending.
    const delay = (ms: number) => control(context, 'fill-delay', { ms })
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
    // The tap waits for the amount itself, which is there only once balances load.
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
