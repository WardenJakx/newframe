import { formatRequestCode } from '@newframe/schema/requestCode'
import { formatUnits, getAddress, parseUnits } from 'ethers'

import { marginFor } from '../../../apps/newframe-mobile/src/pay/margins.ts'
import {
  EURC,
  USDC,
  allowance,
  approveSettlement,
  main,
  payMain,
  payerState,
  people,
  savings,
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

/**
 * AS2: Main pays its own Savings $20 from held dollars, its address pasted: exactly 20.000000 USDC arrives, the payer
 * pays exactly that in one transfer.
 */
export const payHeldStage: MobileStage = {
  name: 'pay-held',
  async run(context) {
    const { phone } = context
    const owners = { savings: [USDC, savings.address, 6], payer: [USDC, main.address, 6] } as const
    const before = await balances(context, owners)
    const stateBefore = await payerState(context.anvilRpcUrl)
    const ordersBefore = (await mainOrders(context)).length
    await home(context)
    await sendTo(context, savings.address, '20', 'USD')
    await phone.step('how-much')
    await phone.tap('Review')
    await phone.waitForText(/receives/)
    await phone.step('review-held')
    await pay(context)
    await phone.waitForText(/received/, 60_000)
    await phone.step('sent')
    const after = await balances(context, owners)
    const stateAfter = await payerState(context.anvilRpcUrl)
    expect(
      parseUnits(after.savings, 6) - parseUnits(before.savings, 6) === 20_000_000n,
      `Savings received ${after.savings} - ${before.savings}`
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
    return { before, after, transactions: stateAfter.nonce - stateBefore.nonce }
  }
}

/**
 * AS3, AS4: Main pays Savings €20 with dollars, converted by the stand-in. The order names Savings; 20 EURC arrive, and
 * not 3% more; Details is the order.
 */
export const payConversionStage: MobileStage = {
  name: 'pay-conversion',
  async run(context) {
    const { phone } = context
    const owners = { payerUsdc: [USDC, main.address, 6], savingsEurc: [EURC, savings.address, 6] } as const
    const before = await balances(context, owners)
    await home(context)
    await sendTo(context, savings.address, '')
    await phone.tap('id=send-currency')
    await phone.waitForText(/receive/)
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
    // Details, before paying, is compared below with the order Flash then holds: Sent to an address not in the address
    // book offers no Receipt.
    const details = await phone.open('Details', /Order hash/)
    await phone.step('details')
    await phone.tap('id=details-done')
    await pay(context)
    // Sending can be over before a busy computer reads the screen.
    await phone.waitForText(/Sending to|received/, 60_000)
    await phone.step('sending')
    await phone.waitForText(/received/, 90_000)
    await phone.step('sent')

    const after = await balances(context, owners)
    const paid = parseUnits(before.payerUsdc, 6) - parseUnits(after.payerUsdc, 6)
    const delivered = parseUnits(after.savingsEurc, 6) - parseUnits(before.savingsEurc, 6)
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
    expect(
      delivered >= 20_000_000n && delivered <= 20_600_000n,
      `Savings received ${delivered} EURC units for a typed 20`
    )
    // The recipient the payer signed, read from the order's typed data.
    expect(
      signed.recipient.toLowerCase() === savings.address.toLowerCase(),
      `The signed order pays ${signed.recipient}, not Savings`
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
 * AS6: pay a pasted address, name it from Sent; it is in People beside everyone from the desktop's address book, with
 * the payment in its history, and gets the green mark next time. Back on People stays in the tabs and the app, started
 * again, still holds the import (the owner's "import wiped").
 */
export const payNewAddressStage: MobileStage = {
  name: 'pay-new-address',
  async run(context) {
    const { phone, launchArguments } = context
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
    const list = await phone.waitForText(/Noor/)
    await phone.step('people-named')
    for (const name of Object.keys(people)) {
      expect(list.includes(name), `People does not list ${name}, from the desktop's address book`)
    }
    const wiped = /Send money|Ready to import|Enter your|Hold steady/
    await phone.back()
    expect(!wiped.test(await phone.waitForText(/People|Balance/)), 'Back from People left the tabs')
    await phone.tap('id=person-Noor')
    await phone.waitForText(/\$5\.00/)
    await phone.step('person-history')
    await phone.launch(launchArguments)
    expect(
      !wiped.test(await phone.waitForText(/Balance|Send money/)),
      'The app started again on Welcome: the import is gone'
    )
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
 */
export const belowFloorStage: MobileStage = {
  name: 'below-floor',
  async run(context: MobileContext) {
    const { phone } = context
    const shortfall = (fraction: number) => control(context, 'fill-shortfall', { fraction })
    const owners = { payerUsdc: [USDC, main.address, 6], samEurc: [EURC, people.Sam.address, 6] } as const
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

      return {
        before,
        after,
        order: {
          status: order.status,
          rawError: order.rawError,
          maxSlippage: order.quote.raw.local.maxSlippage
        }
      }
    } finally {
      await shortfall(0)
    }
  }
}

/** Faces only the agreed screens no other stage reaches: Balance, another held currency, nothing covers, Scan. */
export const screensStage: MobileStage = {
  name: 'screens',
  async run(context) {
    const { phone } = context
    await home(context)
    // The tap waits for the amount itself, which is there only once balances load.
    await phone.tap('id=balance')
    const balance = await phone.waitForText(/Assets/)
    await phone.step('balance')
    expect(/US dollar/.test(balance) && /Ether/.test(balance), 'Balance does not list dollars and ether')

    await home(context)
    await sendTo(context, 'Lena', '0.0084', 'ETH')
    await phone.waitForText(/you have Ξ/)
    await phone.step('how-much-held-other-currency')

    await home(context)
    await sendTo(context, 'Lena', '50000', 'EUR')
    await phone.tap('Next: pay with')
    await phone.waitForText(/No single balance covers/, 30_000)
    await phone.step('pay-with-nothing-covers')

    await home(context)
    await phone.tap('Scan')
    await allowCamera(context)
    await phone.waitForText(/Point at a Newframe or wallet code/)
    await phone.step('scan')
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
