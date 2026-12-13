import { formatRequestCode } from '@newframe/schema/requestCode'
import { formatUnits, getAddress, parseUnits } from 'ethers'

import { marginFor } from '../../../apps/newframe-mobile/src/pay/margins.ts'
import { closeMoveToPhone, showMoveToPhone } from '../desktop.ts'
import {
  EURC,
  USDC,
  WETH,
  allowance,
  approveSettlement,
  main,
  payMain,
  payerState,
  people,
  stranger,
  unknownShop
} from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import {
  allowCamera,
  balances,
  control,
  expect,
  field,
  holdingUp,
  home,
  latestOrder,
  line,
  mainOrders,
  movedNames,
  orderHashOf,
  orderTypedData,
  pay,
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
    const { phone } = context
    const owners = { maya: [USDC, people.Maya.address, 6], payer: [USDC, main.address, 6] } as const
    const before = await balances(context, owners)
    const stateBefore = await payerState(context.anvilRpcUrl)
    const ordersBefore = (await mainOrders(context)).length
    await home(context)
    await sendTo(context, 'Maya', '20', 'USD')
    await phone.step('how-much')
    await phone.tap('Review')
    await phone.waitForText(/receives/)
    await phone.step('review-held')
    await pay(context)
    await phone.waitForText(/Maya received/, 60_000)
    await phone.step('sent')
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
    await phone.tap('id=done')
    await phone.tap('id=tab-people')
    await phone.tap('id=person-Maya')
    await phone.waitForText(/\$20\.00/)
    await phone.step('person-history')
    return { before, after, transactions: stateAfter.nonce - stateBefore.nonce }
  }
}

/** AS3, AS4: €20 to Theo paid with dollars. The order names Theo; at least 20 EURC arrive; Details is the order. */
export const payConversionStage: MobileStage = {
  name: 'pay-conversion',
  async run(context) {
    const { phone } = context
    const owners = { payerUsdc: [USDC, main.address, 6], theoEurc: [EURC, people.Theo.address, 6] } as const
    const before = await balances(context, owners)
    await home(context)
    await sendTo(context, 'Theo', '')
    await phone.tap('id=send-currency')
    await phone.waitForText(/Theo receives/)
    await phone.step('switch-currency')
    await phone.tap('id=receives-EUR')
    await phone.keypad('20')
    await phone.waitForText(/you hold no euros/)
    await phone.step('how-much-unheld')
    await phone.tap('Next: pay with')
    await phone.waitForText(/at least/)
    await phone.waitForText(/\$22\./, 30_000)
    await phone.step('pay-with')
    await phone.tap('id=pay-with-USDC')
    const review = await phone.waitForText(/"receives at least"/)
    await phone.step('review-converting')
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
    await phone.open('Details', /Order hash/)
    await phone.step('details')
    await phone.tap('id=details-done')
    await pay(context)
    // Sending can be over before a busy computer reads the screen.
    await phone.waitForText(/Sending to Theo|Theo received/, 60_000)
    await phone.step('sending')
    await phone.waitForText(/Theo received/, 60_000)
    await phone.step('sent')
    // The receipt is Details for what was paid: compare it with the order Flash holds.
    const details = await phone.open('Receipt', /Order hash/)
    await phone.step('receipt')
    await phone.tap('id=details-done')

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
    const { phone } = context
    const owners = { theoEurc: [EURC, people.Theo.address, 6] } as const
    const before = await balances(context, owners)
    const ordersBefore = (await mainOrders(context)).length
    await home(context)
    await sendTo(context, 'Theo', '2', 'EUR')
    await phone.tap('Next: pay with')
    await phone.waitForText(/\$2\./, 30_000)
    await phone.tap('id=pay-with-USDC')
    await phone.waitForText(/"receives at least"/)
    await control(context, 'lose-submit-answer')
    await pay(context)
    await phone.waitForText(/Theo received/, 90_000)
    await phone.step('sent-after-lost-answer')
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
    const { phone } = context
    const owners = { stranger: [USDC, stranger.address, 6] } as const
    const before = await balances(context, owners)
    await home(context)
    // The address is copied elsewhere; Send offers it without reading it, and reads it on the tap.
    await phone.command('clipboard', 'write', stranger.address)
    await phone.tap('Send')
    await phone.waitForText(/Use copied address/)
    await phone.step('who')
    await phone.tap('id=use-copied')
    // iOS asks before the app reads what another app copied: proof it is read only now, on the tap.
    await phone.waitForText(/would like to paste/)
    await phone.step('paste-prompt')
    await phone.answer('Allow Paste')
    await phone.waitForText(/Add a note/)
    await sendIn(context, 'USD')
    await phone.keypad('5')
    await phone.tap('Review')
    await phone.waitForText(/New address/)
    await phone.step('review-new-address')
    await pay(context)
    await phone.waitForText(/received/, 60_000)
    await phone.step('sent-new-address')
    const after = await balances(context, owners)
    expect(
      parseUnits(after.stranger, 6) - parseUnits(before.stranger, 6) === 5_000_000n,
      `The stranger received ${after.stranger} - ${before.stranger} USDC, not 5.000000`
    )
    await phone.tap('Name this address')
    await phone.waitForText(/New person/)
    await phone.fill('id=person-name', 'Noor')
    await phone.endEditing()
    await phone.step('new-person')
    await phone.tap('id=new-person-currency')
    await phone.waitForText(/Your currency/)
    await phone.step('new-person-currency-open')
    await phone.tap('id=receives-yours')
    await phone.waitForText(/Your currency/)
    await phone.endEditing()
    await phone.tap('id=save-person')
    await phone.waitForText(/received/)
    await phone.tap('id=done')
    await phone.tap('id=tab-people')
    await phone.waitForText(/Noor/)
    await phone.step('people-named')
    await phone.tap('id=tab-home')
    await sendTo(context, 'Noor', '1')
    await phone.tap('Review')
    await phone.waitForText(/In your address book/)
    await phone.step('review-named')
    return { address: stranger.address, before, after }
  }
}

/** AS5: a request code from someone in the address book under another name, then one from a stranger. */
export const scanRequestStage: MobileStage = {
  name: 'scan-request',
  async run(context) {
    const { phone } = context
    const known = formatRequestCode({
      v: 1,
      recipient: people['Corner Coffee'].address,
      currency: 'USD',
      amount: '4.50',
      note: 'Coffee',
      name: 'Coffee Promo'
    })
    await home(context)
    const review = await holdingUp(context, known, async () => {
      await phone.tap('Scan')
      return phone.waitForText(/receives/)
    })
    expect(
      review.includes('Corner Coffee') && !review.includes('Coffee Promo'),
      'A known request did not show the address-book name over the code’s'
    )
    expect(review.includes('In your address book'), 'A known request did not say it is in the address book')
    expect(
      field(review, 'You pay') === '$4.50' && /"\$4\.50"/.test(review),
      'The request’s amount and currency are not on review'
    )
    await phone.step('scanned-known')

    const unknown = formatRequestCode({
      v: 1,
      recipient: unknownShop.address,
      currency: 'USD',
      amount: '4.50',
      name: 'Corner Coffee'
    })
    await home(context)
    const strange = await holdingUp(context, unknown, async () => {
      await phone.tap('Scan')
      return phone.waitForText(/Name set by this code, not checked/)
    })
    await phone.step('scanned-unknown')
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
    const { phone } = context
    await home(context)
    await phone.step('home')
    await phone.tap('id=your-currency')
    await phone.waitForText(/Your currency/)
    await phone.step('your-currency')
    await phone.tap('id=currency-EUR')
    const euros = await phone.waitForText(/"€[\d,]+\.\d\d"/)
    expect(!/"\$[\d,]+\.\d\d"/.test(euros), 'A side value on Home is still in dollars')
    await phone.step('home-euro')
    await sendTo(context, 'Lena', '10')
    const amount = await phone.waitForText(/Euro/)
    expect(
      line(amount, 'Euro') !== undefined && !/US dollar/.test(amount),
      'A new payment did not start in euros'
    )
    await phone.step('new-payment-euro')

    await home(context)
    await phone.tap('id=tab-people')
    await phone.tap('New person')
    const fresh = await phone.waitForText(/New person/)
    expect(/Euro · Your currency/.test(fresh), 'A new person does not start in euros')

    await home(context)
    await phone.tap('id=tab-people')
    await phone.tap('id=person-Priya')
    await phone.waitForText(/Receives Euro/)
    await phone.step('person')
    await phone.tap('id=person-receives')
    await phone.waitForText(/Priya receives/)
    await phone.step('person-change-currency')
    await phone.tap('id=receives-USD')
    await phone.waitForText(/Receives US dollar/)
    await phone.tap('Send')
    const dollars = await phone.waitForText(/Add a note/)
    expect(
      dollars.includes('US dollar') && line(dollars, '"Euro"') === undefined,
      'Paying Priya did not start in dollars'
    )
    await phone.step('person-pays-dollars')
    return { yourCurrency: 'EUR', priya: 'USD' }
  }
}

/** AS8: Maya pays the imported account on Anvil; Activity shows that received row within 15 seconds, under her name. */
export const receiveStage: MobileStage = {
  name: 'receive',
  async run(context) {
    const { phone } = context
    await home(context)
    await phone.tap('Activity')
    await phone.waitForText(/\[text\] "Activity"/)
    const sent = Date.now()
    await payMain(context.anvilRpcUrl, people.Maya, '25')
    const activity = await phone.waitForText(/\+\$25\.00/, 15_000)
    const seconds = (Date.now() - sent) / 1000
    expect(
      line(activity, 'Maya', '+$25.00') !== undefined,
      'The received row does not show the sender’s address-book name'
    )
    await phone.step('activity-received')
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
    const { phone } = context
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
      await phone.tap('Next: pay with')
      await phone.waitForText(/\$11\./, 30_000)
      await phone.tap('id=pay-with-USDC')
      await phone.waitForText(/"receives at least"/)
      await pay(context)
      await phone.waitForText(/did not go through/, 90_000)
      await phone.step('could-not-send')
      // Try again lands on the amount for the same person.
      await phone.tap('Try again')
      const again = await phone.waitForText(/To Sam/)
      expect(
        /Add a note/.test(again) && !/did not go through/.test(again),
        'Try again did not land on the amount'
      )
      await phone.step('try-again')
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
      await phone.tap('Next: pay with')
      await phone.waitForText(/Ξ0\./, 30_000)
      await phone.tap('id=pay-with-ETH')
      await phone.waitForText(/"receives at least"/)
      await pay(context)
      // Wrap and approval run first: leave the Sending screen, and Recent shows the payment as Sending.
      await phone.waitForText(/Sending to Sam/, 10_000)
      await phone.tap('Close')
      // Recent already holds the first payment as Not sent: this one has ended once it is the second.
      const notSent = (snapshot: string) => snapshot.split('"Sam, Not sent').length - 1
      await phone.waitForText((snapshot) => /"Sam, Sending/.test(snapshot) || notSent(snapshot) === 2)
      await phone.step('home-sending-row')
      const ended = await phone.waitForText((snapshot) => notSent(snapshot) === 2, 90_000)
      await phone.step('home-not-sent-row')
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
      expect(!/"Sam, Sending/.test(ended), 'Recent still shows the payment as Sending')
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
    const { phone } = context
    await home(context)
    await phone.tap('Receive')
    await phone.waitForText(/Set amount/)
    await phone.step('receive')
    await phone.tap('Set amount')
    await phone.keypad('20')
    await phone.step('request-editing')
    await phone.fill('id=request-note', 'Dinner')
    // Typing the note shows only the note: no amount, keypad or Show code behind the keyboard.
    await phone.waitForText((snapshot) => !/Show code|"Delete"/.test(snapshot))
    await phone.step('request-note')
    await phone.endEditing()
    await phone.tap('Show code')
    await phone.waitForText(/Share/)
    await phone.step('request')

    // A conversion held unfilled for a while: Recent shows it as Sending.
    const delay = (ms: number) => control(context, 'fill-delay', { ms })
    await delay(20_000)
    try {
      await home(context)
      await sendTo(context, 'Theo', '1', 'EUR')
      await phone.tap('Next: pay with')
      await phone.waitForText(/\$1\./, 30_000)
      await phone.tap('id=pay-with-USDC')
      await phone.waitForText(/"receives at least"/)
      await pay(context)
      await phone.waitForText(/Sending to Theo/, 10_000)
      await phone.tap('Close')
      const sending = await phone.waitForText(/"Theo, Sending/, 10_000)
      expect(line(sending, 'Theo', 'Sending') !== undefined, 'Recent does not show the payment as Sending')
      await phone.step('home-sending-row')
    } finally {
      await delay(1_000)
    }

    // The desktop shows its moving code beside screens that read no code, and the bridge keeps one frame of it.
    const desktopFrame = (async () => {
      await showMoveToPhone(context, movedNames(context), 'move-to-phone-one-frame')
      const read = await context.bridge.waitForDesktop()
      await closeMoveToPhone(context)
      return read
    })()
    desktopFrame.catch(() => undefined)
    await home(context)
    // The tap waits for the amount itself, which is there only once balances load.
    await phone.tap('id=balance')
    await phone.waitForText(/Assets/)
    await phone.step('balance')

    await home(context)
    await sendTo(context, 'Lena', '0.0084', 'ETH')
    await phone.waitForText(/you have Ξ/)
    await phone.step('how-much-held-other-currency')

    await home(context)
    await sendTo(context, 'Lena', '50000', 'EUR')
    await phone.tap('Next: pay with')
    await phone.waitForText(/No single balance covers/, 30_000)
    await phone.step('pay-with-nothing-covers')

    // One frame of the desktop's moving code, read before the phone scans: no code reaches the Scan screen.
    const frame = await desktopFrame
    expect(frame !== undefined, 'The camera bridge read no code from the desktop')

    await home(context)
    await phone.tap('Scan')
    await allowCamera(context)
    await phone.waitForText(/Point at a Newframe or wallet code/)
    await phone.step('scan')

    // The frame held still: the import starts and cannot finish.
    await home(context)
    await holdingUp(context, frame, async () => {
      await phone.tap('Accounts')
      await phone.tap('Import from Newframe')
      await phone.waitForText(/Hold steady/)
      await phone.waitForText(/[1-9]\d*%/)
      await phone.step('import-scan-progress')
    })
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
    const { phone } = context
    const before = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    await home(context)
    await sendTo(context, 'Maya', '1', 'USD')
    await phone.tap('Review')
    await phone.waitForText(/receives/)
    phone.tell('Refuse Face ID now: press Cancel, or look away until it fails')
    await phone.tap('id=pay')
    const message = await phone.waitForText(/Face ID did not unlock this account/, 600_000)
    await phone.step('face-id-refused')
    const after = await balances(context, { maya: [USDC, people.Maya.address, 6] })
    expect(before.maya === after.maya, 'Money moved without Face ID')
    return { before, after, message: /Not sent[^"]*/.exec(message)?.[0] }
  }
}
