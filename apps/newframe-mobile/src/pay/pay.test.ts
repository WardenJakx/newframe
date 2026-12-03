import { describe, expect, it } from 'bun:test'

import { FLASH_ANVIL_CHAIN_ID, FLASH_WETH_ADDRESS } from '@newframe/flash/constants'
import type { FlashQuote } from '@newframe/flash/schemas'
import { Interface, formatUnits, parseUnits } from 'ethers'

import { tokenFor, type Token } from '../currencies.ts'
import type { ActivityRow } from '../db.ts'
import { PayloadMismatch, checkConversion, checkTransfer, transferTransaction } from './check.ts'
import { detailRows, transferReview, type Review } from './review.ts'
import { reconcile, runPayment, type PaymentPorts } from './run.ts'
import { typedDataHash } from './typedData.ts'

const NOW = 1_800_000_000_000
const payer = '0x1111111111111111111111111111111111111111'
const maya = '0x4c1e000000000000000000000000000000009a07'
const stranger = '0x2222222222222222222222222222222222222222'
const flashContract = '0x0000000000000000000000000000000000005e77'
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
    expect(rows.To).toBe(`Maya\n${message.recipient}`)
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
        types: { TransferWithAuthorization: [...FIELDS, { name: 'validAfter', type: 'uint256' }] }
      }
    )
    refuses(conversion({ typed: transferWithAuthorization }))
  })

  it('refuses another contract, another network, another domain name, or reordered fields', () => {
    refuses(conversion({ typed: order({}, { domain: { ...order().domain, verifyingContract: stranger } }) }))
    refuses(conversion({ typed: order({}, { domain: { ...order().domain, chainId: 8453 } }) }))
    refuses(
      conversion({ typed: order({}, { domain: { ...order().domain, name: 'Definitive Flash Local' } }) })
    )
    refuses(conversion({ typed: order({}, { types: { FlashOrder: [...FIELDS].reverse() } }) }))
  })

  it('refuses a quote that delivers less than the typed amount after the margin', () => {
    refuses(conversion({ outputAmount: '19.999999' }))
  })

  it('refuses an approval to another spender, of too little, that is really a transfer, or on another token', () => {
    refuses(conversion({ actions: { approval: approve(stranger) } }))
    refuses(conversion({ actions: { approval: approve(flashContract, parseUnits('1', 6)) } }))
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
    refuses(conversion({ actions: { approval: approve(flashContract, undefined, eurc.address) } }))
  })

  it('accepts a wrap of exactly the ether spent into wrapped ether, and nothing else', () => {
    const amount = parseUnits('0.0092', 18)
    const wrap = (to = FLASH_WETH_ADDRESS, value = amount, data = weth.encodeFunctionData('deposit')) => ({
      ...approve(),
      id: 'wrap',
      kind: 'wrap',
      tx: { chainId: FLASH_ANVIL_CHAIN_ID, to, data, value: `0x${value.toString(16)}` }
    })
    const paying = (action: unknown) =>
      conversion({
        spend: ether,
        spendAmount: '0.0092',
        typed: order({ fromToken: FLASH_WETH_ADDRESS, fromAmount: amount.toString() }),
        actions: { wrap: action }
      })
    expect(() => checkConversion(paying(wrap()), NOW)).not.toThrow()
    refuses(paying(wrap(stranger)))
    refuses(paying(wrap(FLASH_WETH_ADDRESS, amount + 1n)))
    refuses(conversion({ actions: { wrap: wrap() } }))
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
        typed: { ...crossing, message: { ...crossing.message, fromAmount: '1' } },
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
      { ...transaction, data: erc20.encodeFunctionData('transfer', [stranger, 20_000_000n]) },
      { ...transaction, data: erc20.encodeFunctionData('transfer', [maya, 21_000_000n]) },
      { ...transaction, to: eurc.address }
    ]) {
      expect(() => checkTransfer(review, changed)).toThrow(PayloadMismatch)
    }
  })
})

describe('running a payment', () => {
  type Calls = { readKey: number; sent: number; submitted: number; rows: ActivityRow[] }
  function ports(overrides: Partial<PaymentPorts> = {}): { ports: PaymentPorts; calls: Calls } {
    const calls: Calls = { readKey: 0, sent: 0, submitted: 0, rows: [] }
    let clock = NOW
    return {
      calls,
      ports: {
        readKey: async () => {
          calls.readKey += 1
          return `0x${'1'.repeat(64)}`
        },
        sendTransaction: async () => {
          calls.sent += 1
          return `0x${'a'.repeat(64)}`
        },
        receipt: async () => ({ status: 1 }),
        signTypedData: async () => '0xsigned',
        submitOrder: async () => {
          calls.submitted += 1
          return { orderId: 'order-1' }
        },
        order: async () => ({ status: 'ORDER_STATUS_FILLED', filledOutputAmount: '20.003' }),
        orderChanged: async () => {
          clock += 5_000
        },
        record: (row) => calls.rows.push(row),
        sleep: async (ms) => {
          clock += ms
        },
        now: () => clock,
        ...overrides
      }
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
    const { ports: live, calls } = ports()
    const outcome = await runPayment(conversion({ typed: order({ recipient: stranger }) }), live, 'p1')
    expect(outcome.state).toBe('failed')
    expect(calls.readKey).toBe(0)
    expect(calls.sent + calls.submitted).toBe(0)
  })

  it('pays, then records the order it followed and what was delivered', async () => {
    const { ports: live, calls } = ports()
    expect(await runPayment(conversion(), live, 'p2')).toEqual({ state: 'sent', delivered: '20.003' })
    expect(calls.rows.at(-1)).toMatchObject({ status: 'sent', amount: '20.003' })
    expect(calls.rows[0]).toMatchObject({ status: 'sending' })
    expect(JSON.parse(calls.rows.at(-1)?.detail ?? '{}')).toMatchObject({ orderId: 'order-1' })
  })

  it('stays Sending when the node cannot say after a broadcast, instead of saying nothing was sent', async () => {
    const { ports: live, calls } = ports({
      receipt: async () => {
        throw new Error('rpc down')
      }
    })
    expect((await runPayment(transfer(), live, 'p3', 10_000)).state).toBe('sending')
    expect(calls.rows.at(-1)).toMatchObject({ status: 'sending' })
    expect(JSON.parse(calls.rows.at(-1)?.detail ?? '{}')).toHaveProperty('hash')
  })

  it('stays Sending when Flash cannot say after the order is in, or says something unknown', async () => {
    for (const order of [
      async () => {
        throw new Error('poll failed')
      },
      async () => ({ status: 'ORDER_STATUS_SOMETHING_NEW' })
    ]) {
      const { ports: live, calls } = ports({ order })
      expect((await runPayment(conversion(), live, 'p4', 10_000)).state).toBe('sending')
      expect(calls.rows.at(-1)).toMatchObject({ status: 'sending' })
    }
  })

  it('fails only on a reverted transaction or an order Flash ended unfilled, and reports a short fill', async () => {
    expect(
      (await runPayment(transfer(), ports({ receipt: async () => ({ status: 0 }) }).ports, 'p5')).state
    ).toBe('failed')
    expect(
      (
        await runPayment(
          conversion(),
          ports({ order: async () => ({ status: 'ORDER_STATUS_REJECTED' }) }).ports,
          'p6'
        )
      ).state
    ).toBe('failed')
    const short = await runPayment(
      conversion(),
      ports({ order: async () => ({ status: 'ORDER_STATUS_FILLED', filledOutputAmount: '19.8' }) }).ports,
      'p7'
    )
    expect(short).toEqual({ state: 'short', delivered: '19.8' })
  })

  it('after a mined approval, a failed order does not say nothing left the balance', async () => {
    const outcome = await runPayment(
      conversion({ actions: { approval: approve() } }),
      ports({ order: async () => ({ status: 'ORDER_STATUS_REJECTED' }) }).ports,
      'p8'
    )
    expect(outcome.state === 'failed' && /network fee was paid/.test(outcome.message)).toBe(true)
  })

  it('follows a Sending row to its end when the app opens again', async () => {
    const row: ActivityRow = {
      id: 'r',
      kind: 'sent',
      account: payer,
      counterparty: maya,
      amount: '20',
      currency: 'EUR',
      chainId: FLASH_ANVIL_CHAIN_ID,
      note: '',
      status: 'sending',
      detail: JSON.stringify({ orderId: 'order-1', payer }),
      createdAt: NOW
    }
    const filled = await reconcile(row, {
      receipt: async () => null,
      order: async () => ({ status: 'ORDER_STATUS_FILLED', filled: { contraAmount: '20.01' } })
    })
    expect(filled).toMatchObject({ status: 'sent', amount: '20.01' })
    const pending = await reconcile(
      { ...row, detail: JSON.stringify({ hash: '0xabc', chainId: FLASH_ANVIL_CHAIN_ID }) },
      { receipt: async () => null, order: async () => ({}) }
    )
    expect(pending).toBeNull()
  })
})
