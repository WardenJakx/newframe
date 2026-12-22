import { afterAll, expect, it } from 'bun:test'

import type { SignTypedDataRequest, TypedData } from '../../src/features/requests/contract/requests.ts'
import { HOT, startCore } from '../core/index.ts'

const core = await startCore()
afterAll(() => core.stop())
await core.addHotAccount()
await core.trustExtension()
const dapp = await core.connectDapp()
await core.grantAccess(dapp)

const contract = (index: number) => `0x${index.toString(16).padStart(40, '0')}`
const describe = (rest: object = {}, key = 'Order(uint256 amount)') => ({
  display: { formats: { [key]: { intent: 'Place order', fields: [{ path: 'amount', label: 'Amount' }] } } },
  ...rest
})
const boundTo = (address: string) => ({ context: { eip712: { deployments: [{ chainId: 1, address }] } } })

const shown = contract(1)
/** What the registry of descriptions holds for each contract. */
const registry: Record<string, () => Response> = {
  [shown]: () => Response.json(describe({ includes: 'token.json', ...boundTo(shown) })),
  [contract(2)]: () => Response.json(describe(boundTo(shown))),
  [contract(3)]: () => Response.json(describe({}, 'Order(uint256 amount,uint256 fee)')),
  [contract(4)]: () => new Response('<html>'),
  [contract(5)]: () => Response.json({ display: { formats: [null] } }),
  [contract(6)]: () => new Response('', { status: 500 }),
  [contract(7)]: () => {
    throw new TypeError('Connection reset')
  }
}
const fetched: string[] = []
core.desktop.serve('raw.githubusercontent.com', (request) => {
  const file = new URL(request.url).pathname.split('/').at(-1)!
  fetched.push(file)
  if (file === 'index.eip712.json') {
    return Response.json(
      Object.fromEntries(
        Object.keys(registry).map((address) => [
          `eip155:1:${address}`,
          { Order: [{ path: `${address}.json` }] }
        ])
      )
    )
  }
  return file === 'token.json'
    ? Response.json({ display: { formats: { 'Order(uint256 amount)': { fields: [] } } } })
    : registry[file.replace('.json', '')]()
})

const ask = (verifyingContract: string) => {
  const data = {
    types: {
      EIP712Domain: [
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' }
      ],
      Order: [{ name: 'amount', type: 'uint256' }]
    },
    primaryType: 'Order',
    domain: { chainId: 1, verifyingContract },
    message: { amount: '42' }
  }
  return dapp.ask('eth_signTypedData_v4', [HOT.address, JSON.stringify(data)])
}
/** The request about a contract, as the tray shows it. */
const request = (address: string) =>
  (core.requests() as SignTypedDataRequest[]).find(
    ({ typedMessage }) => (typedMessage.data as TypedData).domain.verifyingContract === address
  )

it('typed data is described only by a sound description written for its type and its contract', async () => {
  const others = Object.keys(registry).filter((address) => address !== shown)
  for (const address of others) {
    void ask(address)
    await core.tray.until(() => request(address))
  }
  // Asked last and fetched in two steps, so once it is described the others would have been too.
  void ask(shown)
  expect(await core.tray.until(() => request(shown)?.erc7730)).toMatchObject({
    title: 'Place order',
    rows: [{ label: 'Amount', value: '42' }]
  })
  expect(others.filter((address) => !fetched.includes(`${address}.json`))).toEqual([])
  expect(others.map((address) => [address, request(address)?.erc7730])).toEqual(
    others.map((address) => [address, undefined])
  )
})
