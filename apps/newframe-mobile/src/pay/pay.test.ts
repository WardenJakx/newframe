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
import { detailRows, transferReview, type Review } from './review.ts'
import { REASONS, reconcile, runPayment, type PaymentPorts } from './run.ts'
import { typedDataHash } from './typedData.ts'

const NOW = 1_800_000_000_000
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
    floorMargin: 0,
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
      orderHash: typedDataHash(typed)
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
    expect(rows['Price tolerance']).toBe('0% sent\nFlash states none')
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
    expect(() => checkConversion(conversion({ flash: { maxSlippage: '0' } }), NOW)).not.toThrow()
    expect(() => checkConversion(conversion({ flash: { minToAmount: '20.00' } }), NOW)).not.toThrow()
    refuses(conversion({ flash: { maxSlippage: '0.005' } }))
    refuses(conversion({ flash: { quote: { minToAmount: '19.9' } } }))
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
    stepStatus = 1
  }: {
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
      orders: async () => orders,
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
    const { ports, last, advance } = world({ mined: 'never' })
    expect((await runPayment(transfer(), ports, 'p3', 10_000)).state).toBe('sending')
    advance(24 * 60 * 60_000)
    expect(await reconcile(last(), ports)).toBeNull()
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
    const { ports, last, detail } = world({ broadcast: 'refuses' })
    expect((await runPayment(transfer(), ports, 'p5', 5_000)).state).toBe('sending')
    const replaced = await reconcile(last(), {
      ...ports,
      minedNonce: async () => 1
    })
    expect(replaced).toMatchObject({ status: 'failed' })
    expect(detail(replaced!).reason).toBe('replaced')
    expect(REASONS[detail(replaced!).reason as keyof typeof REASONS]).toMatch(/took its place/)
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
    advance(10 * 60_000)
    const gone = await reconcile(last(), ports)
    expect(gone).toMatchObject({ status: 'failed' })
    expect(detail(gone!).reason).toBe('noRecord')
  })

  it('an order Flash no longer knows is not sent once its deadline has passed', async () => {
    const { ports, last, forget, advance } = world({
      fill: { status: 'ORDER_STATUS_ACCEPTED' }
    })
    expect((await runPayment(conversion(), ports, 'p10', 10_000)).state).toBe('sending')
    forget()
    expect(await reconcile(last(), ports)).toBeNull()
    advance(10 * 60_000)
    expect(await reconcile(last(), ports)).toMatchObject({ status: 'failed' })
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
