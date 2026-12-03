import { describe, expect, it } from 'bun:test'

import {
  FLASH_ANVIL_CHAIN_ID,
  FLASH_ANVIL_SETTLEMENT_ADDRESS,
  FLASH_WETH_ADDRESS
} from '@newframe/flash/constants'
import type { FlashQuote } from '@newframe/flash/schemas'
import { Interface, formatUnits, getAddress, parseUnits } from 'ethers'

import { tokenFor, type Token } from '../currencies.ts'
import type { ActivityRow } from '../db.ts'
import { groupedAddress } from '../format.ts'
import { PayloadMismatch, checkConversion, checkTransfer, transferTransaction } from './check.ts'
import { afterMargin, marginFor, marginPercent } from './margins.ts'
import { STALE_MS } from './renew.ts'
import { detailRows, transferReview, type Review } from './review.ts'
import {
  REASONS,
  REBROADCAST_MS,
  REPLACED_AFTER_MS,
  UNCONFIRMED,
  reconcile,
  runPayment,
  type PaymentPorts,
  type PlacedOrder
} from './run.ts'
import { typedDataHash } from './typedData.ts'

const NOW = 1_800_000_000_000
/** The margin every same-network pair is ordered with. */
const MARGIN = marginFor('USDC', 'EURC', false)
const payer = '0x1111111111111111111111111111111111111111'
const maya = '0x4c1e000000000000000000000000000000009a07'
const stranger = '0x2222222222222222222222222222222222222222'
const flashContract = FLASH_ANVIL_SETTLEMENT_ADDRESS
const usdc = tokenFor('USD', FLASH_ANVIL_CHAIN_ID)
const eurc = tokenFor('EUR', FLASH_ANVIL_CHAIN_ID)
const ether = tokenFor('ETH', FLASH_ANVIL_CHAIN_ID)
const erc20 = new Interface(['function approve(address,uint256)', 'function transfer(address,uint256)'])
const weth = new Interface(['function deposit() payable'])

const FIELDS = [
  ['swapper', 'address'],
  ['vault', 'address'],
  ['recipient', 'address'],
  ['fromToken', 'address'],
  ['toToken', 'address'],
  ['fromAmount', 'uint256'],
  ['salt', 'uint256'],
  ['deadline', 'uint256']
].map(([name, type]) => ({ name, type }))

/** Real Flash's order shape, as seen in a live Base quote and as the local stand-in now also emits it. */
function order(message: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) {
  return {
    domain: {
      name: 'DefinitiveFlashAllowance',
      version: '1',
      chainId: FLASH_ANVIL_CHAIN_ID,
      verifyingContract: flashContract
    },
    primaryType: 'FlashOrder',
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' }
      ],
      FlashOrder: FIELDS
    },
    message: {
      swapper: payer,
      vault: flashContract,
      recipient: maya,
      fromToken: usdc.address,
      toToken: eurc.address,
      fromAmount: parseUnits('22.017615', 6).toString(),
      salt: '42',
      deadline: String(NOW / 1000 + 300),
      ...message
    },
    ...overrides
  }
}

const approve = (
  spender = flashContract,
  amount = parseUnits('22.017615', 6),
  to = usdc.address,
  data?: string
) => ({
  id: 'approval',
  kind: 'approve' as const,
  label: 'Approve',
  asset: {
    id: '1',
    symbol: 'USDC',
    name: 'USDC',
    decimals: 6,
    chainId: FLASH_ANVIL_CHAIN_ID,
    isNative: false,
    address: usdc.address
  },
  amount: '22.017615',
  amountRaw: amount.toString(),
  tx: {
    chainId: FLASH_ANVIL_CHAIN_ID,
    to,
    data: data ?? erc20.encodeFunctionData('approve', [spender, amount]),
    value: '0x0'
  }
})

function conversion({
  typed = order(),
  outputAmount = '20.003',
  spend = usdc,
  spendAmount = '22.017615',
  actions = {},
  flash = {},
  crossNetwork = false
}: {
  typed?: unknown
  outputAmount?: string
  spend?: Token
  spendAmount?: string
  actions?: Record<string, unknown>
  flash?: unknown
  crossNetwork?: boolean
} = {}): Review {
  return {
    payer: { address: payer, name: 'Main' },
    recipient: { address: maya, name: 'Maya', known: true },
    currency: 'EUR',
    receive: eurc,
    amount: '20.00',
    spend,
    spendAmount,
    crossNetwork,
    floorMargin: MARGIN,
    note: '',
    conversion: {
      quote: {
        inputAmount: spendAmount,
        outputAmount,
        actions,
        steps: [],
        side: 'sell',
        targetAsset: { ...spend, id: spend.address, name: spend.symbol },
        contraAsset: { ...eurc, id: eurc.address, name: eurc.symbol }
      } as unknown as FlashQuote,
      flash,
      request: {} as never,
      orderTypedData: typed,
      orderHash: typedDataHash(typed),
      quotedAt: NOW
    }
  }
}

const refuses = (review: Review) => expect(() => checkConversion(review, NOW)).toThrow(PayloadMismatch)

describe('the order signed is the one reviewed', () => {
  it('accepts real Flash order whose every field matches, and Details shows those fields', () => {
    const review = conversion({ actions: { approval: approve() } })
    expect(() => checkConversion(review, NOW)).not.toThrow()
    const rows = Object.fromEntries(detailRows(review))
    const { message } = order()
    expect(rows.To).toBe(`Maya\n${groupedAddress(message.recipient)}`)
    expect(rows.To).toContain(getAddress(message.recipient).slice(0, 6))
    expect(rows.Rate).toBe('€1 = $1.1009')
    expect(rows['Price tolerance']).toBe(`${marginPercent(MARGIN)}% sent\nFlash states none`)
    expect(rows['Price tolerance']).toBe('0.0000000000000001% sent\nFlash states none')
    expect(rows.Pays).toBe(`USDC ${formatUnits(message.fromAmount, 6)}`)
    expect(rows.Receives).toBe('EURC 20.00 or more')
    expect(rows.Network).toBe('Anvil')
    expect(rows['Order hash']).toBe(typedDataHash(order()))
    expect(rows.Approval).toBe('Lets Flash spend your USDC')
  })

  it.each([
    ['recipient', { recipient: stranger }],
    ['token paid with', { fromToken: FLASH_WETH_ADDRESS }],
    ['token delivered', { toToken: usdc.address }],
    ['amount', { fromAmount: parseUnits('22.02', 6).toString() }],
    ['payer', { swapper: stranger }],
    ['deadline, 20 minutes ahead', { deadline: String(NOW / 1000 + 1200) }],
    ['deadline, past', { deadline: String(NOW / 1000 - 1) }],
    ['extra field', { extra: '1' }]
  ])('refuses an order with a changed %s before signing', (_field, change) => {
    refuses(conversion({ typed: order(change) }))
  })

  it('refuses a token permit dressed with the fields the check reads (the reviewer’s probe)', () => {
    const transferWithAuthorization = order(
      { validAfter: '0' },
      {
        domain: {
          name: 'USD Coin',
          version: '2',
          chainId: FLASH_ANVIL_CHAIN_ID,
          verifyingContract: usdc.address
        },
        primaryType: 'TransferWithAuthorization',
        types: {
          TransferWithAuthorization: [...FIELDS, { name: 'validAfter', type: 'uint256' }]
        }
      }
    )
    refuses(conversion({ typed: transferWithAuthorization }))
  })

  it('refuses another contract, another network, another domain name, or reordered fields', () => {
    refuses(
      conversion({
        typed: order({}, { domain: { ...order().domain, verifyingContract: stranger } })
      })
    )
    refuses(
      conversion({
        typed: order({}, { domain: { ...order().domain, chainId: 8453 } })
      })
    )
    refuses(
      conversion({
        typed: order({}, { domain: { ...order().domain, name: 'Definitive Flash Local' } })
      })
    )
    refuses(
      conversion({
        typed: order({}, { types: { FlashOrder: [...FIELDS].reverse() } })
      })
    )
  })

  it('refuses a quote that delivers less than the typed amount after the margin', () => {
    refuses(conversion({ outputAmount: '19.999999' }))
  })

  it('refuses an approval to another spender, of too little, that is really a transfer, or on another token', () => {
    refuses(conversion({ actions: { approval: approve(stranger) } }))
    refuses(
      conversion({
        actions: { approval: approve(flashContract, parseUnits('1', 6)) }
      })
    )
    refuses(
      conversion({
        actions: {
          approval: approve(
            flashContract,
            undefined,
            usdc.address,
            erc20.encodeFunctionData('transfer', [flashContract, parseUnits('22.017615', 6)])
          )
        }
      })
    )
    refuses(
      conversion({
        actions: { approval: approve(flashContract, undefined, eurc.address) }
      })
    )
  })

  it('accepts a wrap of exactly the ether spent into wrapped ether, and nothing else', () => {
    const amount = parseUnits('0.0092', 18)
    const wrap = (to = FLASH_WETH_ADDRESS, value = amount, data = weth.encodeFunctionData('deposit')) => ({
      ...approve(),
      id: 'wrap',
      kind: 'wrap',
      tx: {
        chainId: FLASH_ANVIL_CHAIN_ID,
        to,
        data,
        value: `0x${value.toString(16)}`
      }
    })
    const paying = (action: unknown) =>
      conversion({
        spend: ether,
        spendAmount: '0.0092',
        typed: order({
          fromToken: FLASH_WETH_ADDRESS,
          fromAmount: amount.toString()
        }),
        actions: { wrap: action }
      })
    expect(() => checkConversion(paying(wrap()), NOW)).not.toThrow()
    refuses(paying(wrap(stranger)))
    refuses(paying(wrap(FLASH_WETH_ADDRESS, amount + 1n)))
    refuses(conversion({ actions: { wrap: wrap() } }))
  })

  it('refuses a quote that states a price tolerance other than the one sent, or a bound below the amount', () => {
    expect(() => checkConversion(conversion({ flash: { maxSlippage: MARGIN } }), NOW)).not.toThrow()
    expect(() => checkConversion(conversion({ flash: { maxSlippage: `${MARGIN}0` } }), NOW)).not.toThrow()
    refuses(conversion({ flash: { maxSlippage: '0' } }))
    expect(() => checkConversion(conversion({ flash: { minToAmount: '20.00' } }), NOW)).not.toThrow()
    refuses(conversion({ flash: { maxSlippage: '0.005' } }))
    refuses(conversion({ flash: { quote: { minToAmount: '19.9' } } }))
    for (const malformed of ['', null, false, {}, [0.5], 'abc', '-0.01']) {
      refuses(conversion({ flash: { maxSlippage: malformed } }))
    }
    refuses(conversion({ flash: { maxSlippage: MARGIN, quote: { maxSlippage: '0.01' } } }))
    refuses(conversion({ flash: { evm: { deep: { minToAmount: null } } } }))
  })

  it('catches each loosening of the checks', () => {
    const amount = parseUnits('0.0092', 18)
    const wrapAction = (overrides: Record<string, unknown> = {}) => ({
      ...approve(),
      id: 'wrap',
      kind: 'wrap',
      tx: {
        chainId: FLASH_ANVIL_CHAIN_ID,
        to: FLASH_WETH_ADDRESS,
        data: weth.encodeFunctionData('deposit'),
        value: `0x${amount.toString(16)}`,
        ...overrides
      }
    })
    const withEther = (actions: Record<string, unknown>) =>
      conversion({
        spend: ether,
        spendAmount: '0.0092',
        typed: order({ fromToken: FLASH_WETH_ADDRESS, fromAmount: amount.toString() }),
        actions
      })
    // The margin is taken off before the floor: a quote of exactly the typed amount is short by its margin.
    refuses(conversion({ outputAmount: '20.00' }))
    // Rounded against the payee: one base unit under any margin loses that unit.
    expect(afterMargin(1n, MARGIN)).toBe(0n)
    // Wrap calldata other than deposit().
    refuses(withEther({ wrap: wrapAction({ data: '0xd0e30db1' }) }))
    // An approval that sends value.
    const valued = approve()
    refuses(conversion({ actions: { approval: { ...valued, tx: { ...valued.tx, value: '0x1' } } } }))
    // A wrap on a spend that is not ether.
    refuses(conversion({ actions: { wrap: wrapAction() } }))
    // An action on another chain, or from another sender.
    refuses(conversion({ actions: { approval: { ...valued, tx: { ...valued.tx, chainId: 8453 } } } }))
    refuses(conversion({ actions: { approval: { ...valued, tx: { ...valued.tx, from: stranger } } } }))
    // An answer nested past the search's depth: refused rather than read as stating nothing.
    let deep: Record<string, unknown> = { maxSlippage: MARGIN }
    for (let level = 0; level < 12; level += 1) {
      deep = { nested: deep }
    }
    refuses(conversion({ flash: deep }))
  })

  it('refuses a quote that carries a permit, or any other action', () => {
    refuses(conversion({ flash: { evm: { permitTypedData: order() } } }))
    refuses(conversion({ actions: { bridge: approve() } }))
  })

  it('across networks, leaves Flash’s intermediate recipient and placeholder output unchecked, and nothing else', () => {
    const crossing = order({
      recipient: flashContract,
      toToken: '0x000000000000000000000000000000000000dEaD'
    })
    expect(() => checkConversion(conversion({ typed: crossing, crossNetwork: true }), NOW)).not.toThrow()
    refuses(conversion({ typed: crossing, crossNetwork: false }))
    refuses(
      conversion({
        typed: {
          ...crossing,
          message: { ...crossing.message, fromAmount: '1' }
        },
        crossNetwork: true
      })
    )
  })
})

describe('a plain transfer', () => {
  const review = transferReview(
    {
      payer: { address: payer },
      recipient: { address: maya, known: true },
      currency: 'USD',
      amount: '20',
      note: ''
    },
    { chainId: FLASH_ANVIL_CHAIN_ID }
  )

  it('takes its token and decimals from the app, not from Flash', () => {
    expect(review.receive).toEqual(usdc)
    expect(transferTransaction(review).data).toBe(erc20.encodeFunctionData('transfer', [maya, 20_000_000n]))
  })

  it('refuses a transfer whose recipient, token or amount differ from the review', () => {
    const transaction = transferTransaction(review)
    expect(() => checkTransfer(review, transaction)).not.toThrow()
    for (const changed of [
      {
        ...transaction,
        data: erc20.encodeFunctionData('transfer', [stranger, 20_000_000n])
      },
      {
        ...transaction,
        data: erc20.encodeFunctionData('transfer', [maya, 21_000_000n])
      },
      { ...transaction, to: eurc.address }
    ]) {
      expect(() => checkTransfer(review, changed)).toThrow(PayloadMismatch)
    }
  })
})

describe('running a payment', () => {
  /** A node and Flash in memory, each doing what the real ones can: lose answers, drop or replace transactions. */
  function world({
    broadcast = 'takes',
    mined = 1,
    submit = 'takes',
    fill = { status: 'ORDER_STATUS_FILLED', filledOutputAmount: '20.003' },
    stepStatus = 1,
    listFails = false,
    taken = [],
    searching = []
  }: {
    searching?: PlacedOrder[]
    listFails?: boolean
    taken?: string[]
    broadcast?: 'takes' | 'takes-then-throws' | 'refuses'
    mined?: 1 | 0 | 'never'
    submit?: 'takes' | 'takes-then-times-out' | 'unreachable' | 'refuses'
    fill?: Record<string, unknown> | null
    stepStatus?: 1 | 0 | 'never'
  } = {}) {
    let clock = NOW
    let nonce = 0
    const mempool = new Map<string, { nonce: number; step: boolean }>()
    const receipts = new Map<string, number>()
    const orders: Array<Record<string, unknown>> = []
    const rows: ActivityRow[] = []
    const claims: Record<string, string> = {}
    const broadcasted = new Set<string>()
    const calls = { readKey: 0, broadcasts: [] as string[], submits: 0 }
    const take = (raw: string) => {
      const entry = mempool.get(raw)
      if (!entry) {
        return
      }
      const status = entry.step ? stepStatus : mined
      if (status !== 'never') {
        receipts.set(raw, status)
        nonce = Math.max(nonce, entry.nonce + 1)
      }
    }
    const ports: PaymentPorts = {
      readKey: async () => {
        calls.readKey += 1
        return `0x${'1'.repeat(64)}`
      },
      signTransaction: async (_key, _chainId, tx) => {
        const hash = `0x${String(mempool.size + 1).padStart(64, '0')}`
        // The hash stands for the raw transaction here.
        mempool.set(hash, {
          nonce: nonce + mempool.size,
          step:
            tx.to.toLowerCase() !== usdc.address.toLowerCase() ||
            tx.data.startsWith(erc20.getFunction('approve')!.selector)
        })
        return {
          hash,
          raw: hash,
          nonce: mempool.get(hash)!.nonce,
          from: payer
        }
      },
      broadcast: async (raw) => {
        calls.broadcasts.push(raw)
        // A node reads the nonce from the raw transaction; here the first payment's is 0.
        if (!mempool.has(raw)) {
          mempool.set(raw, { nonce: 0, step: false })
        }
        if (broadcast !== 'refuses') {
          broadcasted.add(raw)
          take(raw)
        }
        if (broadcast !== 'takes') {
          throw new Error('socket hang up')
        }
      },
      receipt: async (hash) => (receipts.has(hash) ? { status: receipts.get(hash)! } : null),
      minedNonce: async () => nonce,
      signTypedData: async () => '0xsigned',
      submitOrder: async () => {
        calls.submits += 1
        if (submit === 'refuses') {
          throw Object.assign(new Error('Flash API 400'), { status: 400 })
        }
        if (submit === 'unreachable') {
          throw new Error('Network request failed')
        }
        const orderId = `order-${calls.submits}`
        orders.unshift({
          orderId,
          funderAddress: payer,
          targetAsset: { address: usdc.address },
          contraAsset: { address: eurc.address },
          qty: '22.017615',
          placedAt: new Date(clock).toISOString(),
          status: 'ORDER_STATUS_ACCEPTED'
        })
        if (submit === 'takes-then-times-out') {
          throw Object.assign(new Error('Flash API 504'), { status: 504 })
        }
        return { orderId }
      },
      orders: async () => {
        if (listFails) {
          throw new Error('Network request failed')
        }
        return { orders }
      },
      takenOrderIds: () => [...taken, ...Object.values(claims)],
      searchingOrders: () => searching,
      claimOrder: (row, id) => {
        claims[row] = id
      },
      transaction: async (hash) => {
        if (receipts.has(hash)) {
          return { blockNumber: 1 }
        }
        return broadcasted.has(hash) ? { blockNumber: null } : null
      },
      order: async (_payer, id) => {
        const order = orders.find((candidate) => candidate.orderId === id)
        return order && fill ? { ...order, ...fill } : (order ?? null)
      },
      orderChanged: async () => {
        clock += 5_000
      },
      record: (row) => rows.push({ ...row }),
      sleep: async (ms) => {
        clock += ms
      },
      now: () => clock
    }
    const last = () => rows.at(-1)!
    const detail = (row = last()) =>
      JSON.parse(row.detail) as {
        tx?: { hash: string; raw: string }
        order?: { hash: string }
        orderId?: string
        reason?: string
        unconfirmed?: string
        delivered?: string
        short?: boolean
      }
    return {
      ports,
      calls,
      rows,
      orders,
      last,
      detail,
      advance: (ms: number) => (clock += ms),
      forget: () => orders.splice(0)
    }
  }
  const transfer = () =>
    transferReview(
      {
        payer: { address: payer },
        recipient: { address: maya, known: true },
        currency: 'USD',
        amount: '20',
        note: ''
      },
      { chainId: FLASH_ANVIL_CHAIN_ID }
    )

  it('checks before the key is read: a payload that differs never reaches Face ID', async () => {
    const { ports, calls } = world()
    const outcome = await runPayment(conversion({ typed: order({ recipient: stranger }) }), ports, 'p1')
    expect(outcome.state).toBe('failed')
    expect(calls.readKey).toBe(0)
    expect(calls.broadcasts.length + calls.submits).toBe(0)
  })

  it('ends in a final state, without throwing, for a recipient with a bad checksum', async () => {
    const { ports, calls } = world()
    const review = transfer()
    review.recipient.address = '0x4C1e000000000000000000000000000000009A07'
    expect((await runPayment(review, ports, 'p0')).state).toBe('failed')
    expect(calls.readKey).toBe(0)
  })

  it('saves the hash before broadcasting; a node that takes it and then errors does not make it “not sent”', async () => {
    const { ports, calls, rows, last, detail } = world({
      broadcast: 'takes-then-throws'
    })
    const outcome = await runPayment(transfer(), ports, 'p2')
    expect(outcome).toEqual({ state: 'sent', delivered: '20' })
    const saved = rows.find((row) => detail(row).tx)!
    expect(rows.indexOf(saved)).toBeLessThan(rows.length - 1)
    expect(detail(saved).tx?.hash).toBe(calls.broadcasts[0])
    expect(last()).toMatchObject({ status: 'sent', amount: '20' })
  })

  it('stays Sending while nothing says otherwise, and a timer alone never calls it not sent', async () => {
    const { ports, last, advance, detail } = world({ mined: 'never' })
    expect((await runPayment(transfer(), ports, 'p3', 10_000)).state).toBe('sending')
    advance(24 * 60 * 60_000)
    const day = await reconcile(last(), ports)
    expect(day).toMatchObject({ status: 'sending' })
    expect(detail(day!)).toMatchObject({ unconfirmed: 'transfer' })
    expect(detail(day!).tx?.raw).toBeUndefined()
    // Nothing changes on the next look: still Sending, no new row written.
    expect(await reconcile(day!, ports)).toBeNull()
  })

  it('killed after saving the hash but before broadcasting: the next look broadcasts it again', async () => {
    const { ports, calls, rows, detail } = world({ broadcast: 'refuses' })
    expect((await runPayment(transfer(), ports, 'p4', 5_000)).state).toBe('sending')
    const killed = rows.find((row) => detail(row).tx)!
    const healthy = world()
    const { tx } = detail(killed)
    expect(await reconcile(killed, healthy.ports)).toBeNull()
    expect(healthy.calls.broadcasts).toEqual([tx?.raw ?? ''])
    expect(await reconcile(killed, healthy.ports)).toMatchObject({
      status: 'sent'
    })
    expect(calls.broadcasts.length).toBe(1)
  })

  it('a transaction whose nonce another one used is not sent, and says why', async () => {
    const { ports, last, detail, advance } = world({ broadcast: 'refuses' })
    expect((await runPayment(transfer(), ports, 'p5', 5_000)).state).toBe('sending')
    const used = { ...ports, minedNonce: async () => 1 }
    // A used nonce without a receipt is not yet proof: a node can answer the two from different moments.
    const seen = await reconcile(last(), used)
    expect(seen).toMatchObject({ status: 'sending' })
    expect(await reconcile(seen!, used)).toBeNull()
    advance(REPLACED_AFTER_MS)
    const replaced = await reconcile(seen!, used)
    expect(replaced).toMatchObject({ status: 'failed' })
    expect(detail(replaced!).reason).toBe('replaced')
    expect(REASONS[detail(replaced!).reason as keyof typeof REASONS]).toMatch(/took its place/)
  })

  it('a receipt that lags the nonce for a moment is not a replacement', async () => {
    const { ports } = world()
    let looks = 0
    // The node reports the nonce used before it serves the receipt, for a few looks.
    const lagging = {
      ...ports,
      minedNonce: async () => 1,
      receipt: async (hash: string, chainId: number) => (++looks < 6 ? null : ports.receipt(hash, chainId))
    }
    expect(await runPayment(transfer(), lagging, 'p24')).toMatchObject({ state: 'sent' })
  })

  it('a reverted payment is the network refusing it', async () => {
    const outcome = await runPayment(transfer(), world({ mined: 0 }).ports, 'p6')
    expect(outcome.state === 'failed' && /refused/.test(outcome.message)).toBe(true)
  })

  it('a submit whose answer was lost is found in the payer’s orders and followed, placed once', async () => {
    const { ports, calls, last, detail } = world({
      submit: 'takes-then-times-out'
    })
    expect(await runPayment(conversion(), ports, 'p7')).toMatchObject({
      state: 'sent',
      delivered: '20.003'
    })
    expect(calls.submits).toBe(1)
    expect(detail().orderId).toBe('order-1')
    expect(last().amount).toBe('20.00')
  })

  it('only Flash refusing the order is a failure before its deadline', async () => {
    const refused = await runPayment(conversion(), world({ submit: 'refuses' }).ports, 'p8')
    expect(refused.state === 'failed' && /Flash refused/.test(refused.message)).toBe(true)

    const { ports, last, advance, detail } = world({ submit: 'unreachable' })
    expect((await runPayment(conversion(), ports, 'p9', 10_000)).state).toBe('sending')
    expect(detail().order?.hash).toBe(typedDataHash(order()))
    expect(await reconcile(last(), ports)).toBeNull()
    advance(17 * 60_000)
    const gone = await reconcile(last(), ports)
    expect(gone).toMatchObject({ status: 'failed' })
    expect(detail(gone!).reason).toBe('noRecord')
  })

  it('a known order Flash later answers 404 for stays Sending and says it could not be confirmed', async () => {
    const { ports, last, forget, advance, detail } = world({ fill: { status: 'ORDER_STATUS_ACCEPTED' } })
    expect((await runPayment(conversion(), ports, 'p10', 10_000)).state).toBe('sending')
    forget()
    expect(await reconcile(last(), ports)).toBeNull()
    advance(17 * 60_000)
    const unconfirmed = await reconcile(last(), ports)
    expect(unconfirmed).toMatchObject({ status: 'sending' })
    expect(detail(unconfirmed!)).toMatchObject({ orderId: 'order-1', unconfirmed: 'order' })
    expect(UNCONFIRMED.order).toMatch(/could not be confirmed/)
  })

  it('a lost answer and a Flash that never answers the list is not “not sent”, even past the deadline', async () => {
    const { ports, last } = world({ submit: 'unreachable', listFails: true })
    // A quote four minutes old: its deadline passes while the screen is still waiting.
    const old = conversion({ typed: order({ deadline: String(NOW / 1000 + 60) }) })
    const outcome = await runPayment(old, ports, 'p15', 5 * 60_000)
    expect(outcome.state).toBe('sending')
    expect(last().status).toBe('sending')
    expect(await reconcile(last(), ports)).toBeNull()
  })

  it('never takes an order another row holds for this one', async () => {
    // Alice was paid with order-1; Bob's submit never reached Flash, with the same tokens and amount.
    const alice = world({ taken: ['order-1'] })
    await alice.ports.submitOrder({} as never)
    const { orders } = alice
    const bob = world({ submit: 'unreachable', taken: ['order-1'] })
    bob.orders.push(...orders)
    expect((await runPayment(conversion(), bob.ports, 'bob', 10_000)).state).toBe('sending')
    expect(bob.detail().orderId).toBeUndefined()
  })

  it('a phone clock minutes ahead of Flash’s neither misses the order nor calls it gone early', async () => {
    // Flash's clock: the order is placed at NOW with a deadline five minutes on. The phone reads four minutes later.
    const { ports, orders, last, advance } = world({ submit: 'unreachable' })
    const ahead = { ...ports, now: () => ports.now() + 4 * 60_000 }
    const typed = order({ deadline: String(NOW / 1000 + 300) })
    const review = conversion({ typed })
    // Quoted just now, by the phone's own clock.
    review.conversion!.quotedAt = ahead.now()
    expect((await runPayment(review, ahead, 'p16', 5_000)).state).toBe('sending')
    // By the phone's clock the deadline and its grace have passed; Flash's list does not hold the order yet.
    advance(3 * 60_000)
    expect(await reconcile(last(), ahead)).toBeNull()
    orders.push({
      orderId: 'late',
      targetAsset: { address: usdc.address },
      contraAsset: { address: eurc.address },
      qty: '22.017615',
      placedAt: new Date(NOW).toISOString(),
      status: 'ORDER_STATUS_FILLED',
      filledOutputAmount: '20.003'
    })
    expect(await reconcile(last(), ahead)).toMatchObject({ status: 'sent' })
  })

  it('a reverted or unconfirmed approval never says the step went through', async () => {
    for (const stepStatus of [0, 'never'] as const) {
      const outcome = await runPayment(
        conversion({ actions: { approval: approve() } }),
        world({ stepStatus }).ports,
        'p11',
        10_000
      )
      expect(outcome.state).toBe('failed')
      if (outcome.state === 'failed') {
        expect(outcome.message).not.toMatch(/went through|may now use/)
        expect(outcome.message).toMatch(stepStatus === 0 ? /refused the step/ : /has not gone through/)
      }
    }
  })

  it('after a mined approval, an unfilled order says the approval’s fee was paid', async () => {
    const outcome = await runPayment(
      conversion({ actions: { approval: approve() } }),
      world({ fill: { status: 'ORDER_STATUS_REJECTED' } }).ports,
      'p12'
    )
    expect(outcome.state === 'failed' && /network fee was paid/.test(outcome.message)).toBe(true)
  })

  it('a cancelled order with a partial fill is a short payment, not “nothing left your balance”', async () => {
    const { ports, last, detail } = world({
      fill: {
        status: 'ORDER_STATUS_CANCELLED',
        filled: { contraAmount: '8.5' }
      }
    })
    const outcome = await runPayment(conversion(), ports, 'p13')
    expect(outcome).toMatchObject({
      state: 'short',
      delivered: '8.5',
      partial: true
    })
    expect(last()).toMatchObject({ status: 'sent', amount: '20.00' })
    expect(detail()).toMatchObject({ delivered: '8.5', short: true })
  })

  it('catching up later keeps the typed amount and the short fill', async () => {
    const { ports, last } = world({
      fill: { status: 'ORDER_STATUS_ACCEPTED' }
    })
    await runPayment(conversion(), ports, 'p14', 10_000)
    const later = await reconcile(last(), {
      ...ports,
      order: async () => ({
        status: 'ORDER_STATUS_FILLED',
        filled: { contraAmount: '19.8' }
      })
    })
    expect(later).toMatchObject({ status: 'sent', amount: '20.00' })
    expect(JSON.parse(later!.detail)).toMatchObject({
      delivered: '19.8',
      short: true
    })
  })

  it('a transfer the network never took is handed over again for ten minutes only, then settled by its nonce', async () => {
    const { ports, last, advance, detail, calls } = world({ broadcast: 'refuses' })
    expect((await runPayment(transfer(), ports, 'p17', 5_000)).state).toBe('sending')
    const signed = last()
    expect(await reconcile(signed, ports)).toBeNull()
    expect(calls.broadcasts.length).toBe(2)
    advance(REBROADCAST_MS)
    const aged = await reconcile(signed, ports)
    expect(calls.broadcasts.length).toBe(2)
    expect(aged).toMatchObject({ status: 'sending' })
    expect(detail(aged!).tx?.raw).toBeUndefined()
    expect(detail(aged!)).toMatchObject({ unconfirmed: 'transfer' })
    // Never broadcast again; another transaction using the nonce settles it as not sent.
    expect(await reconcile(aged!, ports)).toBeNull()
    expect(calls.broadcasts.length).toBe(2)
    const used = { ...ports, minedNonce: async () => 1 }
    const seen = await reconcile(aged!, used)
    advance(REPLACED_AFTER_MS)
    expect(await reconcile(seen!, used)).toMatchObject({ status: 'failed' })
  })

  it('refuses a stale quote, the zero address and a zero amount in the runner itself', async () => {
    const { ports, calls } = world()
    const stale = conversion()
    stale.conversion!.quotedAt = NOW - STALE_MS - 1
    expect(await runPayment(stale, ports, 'p18')).toMatchObject({ state: 'failed' })
    const zero = transfer()
    zero.recipient.address = '0x0000000000000000000000000000000000000000'
    expect((await runPayment(zero, ports, 'p19')).state).toBe('failed')
    const nothing = transferReview(
      {
        payer: { address: payer },
        recipient: { address: maya, known: true },
        currency: 'USD',
        amount: '0',
        note: ''
      },
      { chainId: FLASH_ANVIL_CHAIN_ID }
    )
    expect((await runPayment(nothing, ports, 'p20')).state).toBe('failed')
    expect(calls.readKey).toBe(0)
  })

  it('after money moved, says so: a wrap and its fee, a fee shortfall, a reverted transfer’s fee', async () => {
    const amount = parseUnits('0.0092', 18)
    const paying = conversion({
      spend: ether,
      spendAmount: '0.0092',
      typed: order({ fromToken: FLASH_WETH_ADDRESS, fromAmount: amount.toString() }),
      actions: {
        wrap: {
          ...approve(),
          id: 'wrap',
          kind: 'wrap',
          tx: {
            chainId: FLASH_ANVIL_CHAIN_ID,
            to: FLASH_WETH_ADDRESS,
            data: weth.encodeFunctionData('deposit'),
            value: `0x${amount.toString(16)}`
          }
        }
      }
    })
    const wrapped = await runPayment(paying, world({ submit: 'refuses' }).ports, 'p21')
    expect(wrapped.state === 'failed' && !/Nothing left your balance/.test(wrapped.message)).toBe(true)
    expect(wrapped.state === 'failed' && /wrapped ether/.test(wrapped.message)).toBe(true)

    const broke = world()
    const fee = await runPayment(
      transfer(),
      {
        ...broke.ports,
        signTransaction: async () =>
          Promise.reject(Object.assign(new Error('x'), { code: 'INSUFFICIENT_FUNDS' }))
      },
      'p22'
    )
    expect(fee.state === 'failed' && /network fee/.test(fee.message)).toBe(true)
    expect(broke.detail()).toMatchObject({ reason: 'fee' })

    const reverted = await runPayment(transfer(), world({ mined: 0 }).ports, 'p23')
    expect(reverted.state === 'failed' && /network fee was paid/.test(reverted.message)).toBe(true)
  })

  describe('a transfer after the node prunes its receipt', () => {
    const sentRow = (detail: Record<string, unknown>): ActivityRow => ({
      id: 'old',
      kind: 'sent',
      account: payer,
      counterparty: maya,
      amount: '20',
      currency: 'USD',
      chainId: FLASH_ANVIL_CHAIN_ID,
      note: '',
      status: 'sending',
      detail: JSON.stringify({ payer, ...detail }),
      createdAt: NOW
    })
    const tx = (signedAt: number) => ({
      tx: { hash: '0xabc', nonce: 0, from: payer, chainId: FLASH_ANVIL_CHAIN_ID, signedAt }
    })

    it('could not be confirmed when the node knows the hash in a block with no receipt: it may have reverted', async () => {
      const { ports } = world()
      const known = {
        ...ports,
        receipt: async () => null,
        transaction: async () => ({ blockNumber: 19_000_000 }),
        minedNonce: async () => 5
      }
      const looked = await reconcile(sentRow(tx(NOW - 8 * 24 * 60 * 60_000)), known)
      expect(looked).toMatchObject({ status: 'sending' })
      expect(JSON.parse(looked!.detail)).toMatchObject({ unconfirmed: 'noReceipt' })
    })

    it('is sent only on a successful receipt, and not sent on a reverted one', async () => {
      const { ports } = world()
      const row = sentRow(tx(NOW - 8 * 24 * 60 * 60_000))
      expect(await reconcile(row, { ...ports, receipt: async () => ({ status: 1 }) })).toMatchObject({
        status: 'sent'
      })
      expect(await reconcile(row, { ...ports, receipt: async () => ({ status: 0 }) })).toMatchObject({
        status: 'failed'
      })
    })

    it('is not sent when a recent row’s hash is unknown and its nonce used, after a minute', async () => {
      const { ports, advance } = world()
      const unknown = {
        ...ports,
        receipt: async () => null,
        transaction: async () => null,
        minedNonce: async () => 5
      }
      const seen = await reconcile(sentRow(tx(NOW)), unknown)
      expect(seen).toMatchObject({ status: 'sending' })
      advance(REPLACED_AFTER_MS)
      expect(await reconcile(seen!, unknown)).toMatchObject({ status: 'failed' })
    })

    it('could not be confirmed when an old row’s hash is unknown: no evidence either way', async () => {
      const { ports, advance } = world()
      const unknown = {
        ...ports,
        receipt: async () => null,
        transaction: async () => null,
        minedNonce: async () => 5
      }
      const row = sentRow(tx(NOW))
      advance(8 * 24 * 60 * 60_000)
      const old = await reconcile(row, unknown)
      expect(old).toMatchObject({ status: 'sending' })
      expect(JSON.parse(old!.detail)).toMatchObject({ unconfirmed: 'forgotten' })
      advance(REPLACED_AFTER_MS)
      expect(await reconcile(old!, unknown)).toBeNull()
    })

    it('a pending look after a used-nonce look clears the mark', async () => {
      const { ports } = world()
      const used = {
        ...ports,
        receipt: async () => null,
        transaction: async () => null,
        minedNonce: async () => 5
      }
      const marked = await reconcile(sentRow(tx(NOW)), used)
      expect(JSON.parse(marked!.detail)).toHaveProperty('nonceUsedAt')
      const queued = { ...ports, receipt: async () => null, transaction: async () => ({ blockNumber: null }) }
      const cleared = await reconcile(marked!, queued)
      expect(JSON.parse(cleared!.detail)).not.toHaveProperty('nonceUsedAt')
    })
  })

  it('pays “20.” as 20', async () => {
    const { ports } = world()
    const review = transferReview(
      {
        payer: { address: payer },
        recipient: { address: maya, known: true },
        currency: 'USD',
        amount: '20.',
        note: ''
      },
      { chainId: FLASH_ANVIL_CHAIN_ID }
    )
    expect(await runPayment(review, ports, 'p25')).toEqual({ state: 'sent', delivered: '20' })
  })

  describe('identical payments and their orders', () => {
    const listed = (orderId: string, extra: Record<string, unknown> = {}) => ({
      orderId,
      funderAddress: payer,
      targetAsset: { address: usdc.address },
      contraAsset: { address: eurc.address },
      qty: '22.017615',
      placedAt: new Date(NOW).toISOString(),
      status: 'ORDER_STATUS_FILLED',
      filledOutputAmount: '20.003',
      ...extra
    })

    it('two listed orders that both fit: no guess, the row could not be confirmed', async () => {
      const { ports, orders, detail } = world({ submit: 'unreachable' })
      orders.push(listed('a'), listed('b'))
      expect((await runPayment(conversion(), ports, 'p26', 10_000)).state).toBe('sending')
      expect(detail()).toMatchObject({ unconfirmed: 'ambiguous' })
      expect(detail().orderId).toBeUndefined()
    })

    it('one order that fits this row and another still looking: no guess', async () => {
      const typed = order()
      const placed: PlacedOrder = {
        deadline: Number(typed.message.deadline) * 1000,
        fromTokens: [usdc.address],
        toToken: eurc.address,
        qty: '22.017615',
        submittedAt: NOW
      }
      const { ports, orders, detail } = world({ submit: 'unreachable', searching: [placed] })
      orders.push(listed('a'))
      expect((await runPayment(conversion({ typed }), ports, 'p27', 10_000)).state).toBe('sending')
      expect(detail()).toMatchObject({ unconfirmed: 'ambiguous' })
    })

    it.each([
      ['60 seconds later', (deadline: number): number | string => deadline + 60],
      ['zero', (): number | string => 0],
      ['"0"', (): number | string => '0']
    ])(
      'a listed expiry %s than the signed deadline never makes a filled order “gone”',
      async (_case, expiry) => {
        const typed = order()
        const { ports, orders, last, advance } = world({ submit: 'unreachable' })
        orders.push(listed('filled', { deadline: expiry(Number(typed.message.deadline)) }))
        expect((await runPayment(conversion({ typed }), ports, 'p40', 10_000)).state).toBe('sending')
        advance(17 * 60_000)
        const later = await reconcile(last(), ports)
        expect(later?.status ?? last().status).toBe('sending')
        expect(JSON.parse((later ?? last()).detail)).toMatchObject({ unconfirmed: 'ambiguous' })
      }
    )

    it('one order listed twice is still one order', async () => {
      const { ports, orders, detail } = world({ submit: 'unreachable' })
      orders.push(listed('same'), listed('same'))
      expect((await runPayment(conversion(), ports, 'p41')).state).toBe('sent')
      expect(detail().orderId).toBe('same')
    })

    it('a listed deadline picks this order out of identical ones', async () => {
      const typed = order()
      const deadline = Number(typed.message.deadline)
      const { ports, orders, detail } = world({ submit: 'unreachable' })
      orders.push(listed('other', { deadline: deadline + 30 }), listed('mine', { deadline }))
      expect((await runPayment(conversion({ typed }), ports, 'p28')).state).toBe('sent')
      expect(detail().orderId).toBe('mine')
    })

    it('the claim is saved before Flash is asked about the order', async () => {
      const { ports, orders, rows } = world({ submit: 'unreachable' })
      orders.push(listed('a'))
      let claimedFirst = false
      const watched = {
        ...ports,
        order: async (who: string, id: string) => {
          claimedFirst = (JSON.parse(rows.at(-1)?.detail ?? '{}') as { orderId?: string }).orderId === id
          return ports.order(who, id)
        }
      }
      await runPayment(conversion(), watched, 'p29')
      expect(claimedFirst).toBe(true)
    })
  })

  describe('reading the order list page by page', () => {
    const newer = (index: number) => ({
      orderId: `desk-${index}`,
      targetAsset: { address: FLASH_WETH_ADDRESS },
      contraAsset: { address: usdc.address },
      qty: '1',
      placedAt: new Date(NOW + 60_000).toISOString(),
      status: 'ORDER_STATUS_FILLED'
    })
    it('finds the order behind twenty newer ones from the desktop', async () => {
      const { ports, orders, detail } = world({ submit: 'takes-then-times-out' })
      const paged = {
        ...ports,
        orders: async (_payer: string, token?: string) =>
          token ? { orders } : { orders: Array.from({ length: 20 }, (_, index) => newer(index)), next: 'p2' }
      }
      expect((await runPayment(conversion(), paged, 'p30')).state).toBe('sent')
      expect(detail().orderId).toBe('order-1')
    })

    it('when every page Flash gives is newer and the page bound is hit, the order is unknown, not gone', async () => {
      const { ports, last, advance, orders } = world({ submit: 'unreachable' })
      expect((await runPayment(conversion(), ports, 'p31', 5_000)).state).toBe('sending')
      advance(17 * 60_000)
      const endless = { ...ports, orders: async () => ({ orders: [newer(0)], next: 'more' }) }
      const unread = await reconcile(last(), endless)
      expect(unread).toMatchObject({ status: 'sending' })
      expect(JSON.parse(unread!.detail)).toMatchObject({ unconfirmed: 'pages' })
      // Found later on a short list: the note goes.
      orders.push({
        orderId: 'found',
        targetAsset: { address: usdc.address },
        contraAsset: { address: eurc.address },
        qty: '22.017615',
        placedAt: new Date(NOW).toISOString(),
        status: 'ORDER_STATUS_FILLED',
        filledOutputAmount: '20.003'
      })
      const found = await reconcile(unread!, ports)
      expect(found).toMatchObject({ status: 'sent' })
      expect(JSON.parse(found!.detail)).not.toHaveProperty('unconfirmed')
    })
  })

  it('checks the quote’s age and the deadline again after Face ID', async () => {
    const { ports, calls } = world()
    const slow = {
      ...ports,
      readKey: async (address: string) => {
        const key = await ports.readKey(address)
        await ports.sleep(STALE_MS + 1)
        return key
      }
    }
    const outcome = await runPayment(conversion(), slow, 'p32')
    expect(outcome.state === 'failed' && /out of date/.test(outcome.message)).toBe(true)
    expect(calls.submits).toBe(0)
  })

  it('small cases: an unreadable row, bytes on final rows, wrapped ether named, a node that did not answer', async () => {
    const { ports } = world()
    expect(
      await reconcile(
        {
          id: 'bad',
          kind: 'sent',
          account: payer,
          counterparty: maya,
          amount: '1',
          currency: 'USD',
          chainId: 1,
          note: '',
          status: 'sending',
          detail: '{not json',
          createdAt: NOW
        },
        ports
      )
    ).toBeNull()

    const sent = world()
    await runPayment(transfer(), sent.ports, 'p33')
    expect(sent.detail().tx?.raw).toBeUndefined()

    const amount = parseUnits('0.0092', 18)
    const withEther = conversion({
      spend: ether,
      spendAmount: '0.0092',
      typed: order({ fromToken: FLASH_WETH_ADDRESS, fromAmount: amount.toString() }),
      actions: { approval: approve(flashContract, amount, FLASH_WETH_ADDRESS) }
    })
    const refused = await runPayment(withEther, world({ stepStatus: 0 }).ports, 'p34')
    expect(refused.state === 'failed' && /wrapped ether/.test(refused.message)).toBe(true)

    const quiet = world()
    const timeout = await runPayment(
      transfer(),
      {
        ...quiet.ports,
        signTransaction: async () => Promise.reject(Object.assign(new Error('timeout'), { stage: 'prepare' }))
      },
      'p35'
    )
    expect(
      timeout.state === 'failed' &&
        /did not answer/.test(timeout.message) &&
        !/signed on this phone/.test(timeout.message)
    ).toBe(true)
  })

  it('an order in a state the app does not know stays Sending, with a note', async () => {
    const { ports, detail } = world({ fill: { status: 'ORDER_STATUS_SOMETHING_NEW' } })
    expect((await runPayment(conversion(), ports, 'p36', 10_000)).state).toBe('sending')
    expect(detail()).toMatchObject({ unconfirmed: 'status' })
  })

  it('a row that never got as far as signing is not sent, at once', async () => {
    const { ports } = world()
    const row: ActivityRow = {
      id: 'r',
      kind: 'sent',
      account: payer,
      counterparty: maya,
      amount: '20',
      currency: 'USD',
      chainId: FLASH_ANVIL_CHAIN_ID,
      note: '',
      status: 'sending',
      detail: JSON.stringify({ payer }),
      createdAt: NOW
    }
    expect(JSON.parse((await reconcile(row, ports))!.detail)).toMatchObject({ reason: 'closed' })
  })
})
