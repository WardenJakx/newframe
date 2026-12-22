import { afterAll, beforeEach, expect, it } from 'bun:test'

import { createFlashApi, flashHeaders } from '../src/api.ts'

const account = '0x0000000000000000000000000000000000000001'
let answer: () => Response
const asked: Array<{ path: string; keyed: boolean }> = []
const service = Bun.serve({
  port: 0,
  fetch(request) {
    // Read now: Bun empties a request once it is answered.
    asked.push({
      path: new URL(request.url).pathname,
      keyed: request.headers.has('x-definitive-api-key')
    })
    return answer()
  }
})
afterAll(() => service.stop(true))
beforeEach(() => {
  asked.length = 0
})
const api = createFlashApi({ baseUrl: `${service.url.origin}/v1`, runtime: { isDev: false } })

it('sends its API key to the production trading service and nowhere else', async () => {
  const carriesKey = (baseUrl: string, isDev = false) =>
    'x-definitive-api-key' in flashHeaders({ isDev }, baseUrl)
  expect(carriesKey('https://flash.definitive.fi/v1')).toBe(true)
  expect(carriesKey('https://flash.definitive.fi/v1', true)).toBe(false)
  for (const elsewhere of [
    'http://flash.definitive.fi/v1',
    'https://flash.definitive.fi.evil.example/v1',
    'https://flash.definitive.fi@evil.example/v1'
  ]) {
    expect(carriesKey(elsewhere)).toBe(false)
  }

  answer = () => Response.json({ orders: [] })
  await api.listOrders(account)
  expect(asked).toEqual([{ path: '/v1/orders', keyed: false }])
})

it('refuses an answer of the wrong shape, and input it should not send', async () => {
  for (const body of ['{"orders":{}}', '{}', 'null', '<html>']) {
    answer = () => new Response(body)
    await expect(api.listOrders(account)).rejects.toThrow()
  }
  asked.length = 0
  await expect(api.getOrder(account, '')).rejects.toThrow()
  await expect(api.quote({} as never)).rejects.toThrow()
  await expect(api.submitOrder({} as never)).rejects.toThrow()
  expect(asked).toEqual([])
})

it('keeps an order ID inside its own path', async () => {
  answer = () => Response.json({})
  await api.cancelOrder('../order/1?x', '0xsigned')
  expect(asked[0].path).toBe('/v1/orders/..%2Forder%2F1%3Fx/cancel')
})
