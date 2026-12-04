import { describe, expect, it, mock } from 'bun:test'

import ProviderRequestPolicy from '../src/requestPolicy.ts'

function createResponse(status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 429 ? 'Too Many Requests' : 'OK',
    headers: {
      get: (name: string) => headers[name.toLowerCase()] || null
    },
    json: async () => ({}),
    text: async () => ''
  } as Response
}

describe('ProviderRequestPolicy', () => {
  it('spaces requests by the configured minimum interval', async () => {
    let now = 0
    const sleeps: number[] = []
    const fetchMock = mock(() => {
      now += 10
      return Promise.resolve(createResponse())
    })
    const policy = new ProviderRequestPolicy(fetchMock, {
      minIntervalMs: 1000,
      maxRetries: 0,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms)
        now += ms
      }
    })

    await policy.request('https://api.example/first')
    await policy.request('https://api.example/second')

    expect(sleeps).toEqual([990])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries throttled requests after Retry-After while preserving the global request interval', async () => {
    let now = 0
    const sleeps: number[] = []
    const fetchMock = mock()
      .mockImplementationOnce(() => {
        now += 10
        return Promise.resolve(createResponse(429, { 'retry-after': '2' }))
      })
      .mockImplementationOnce(() => {
        now += 10
        return Promise.resolve(createResponse())
      })
    const policy = new ProviderRequestPolicy(fetchMock, {
      minIntervalMs: 1000,
      maxRetries: 1,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms)
        now += ms
      }
    })

    const response = await policy.request('https://api.example/throttled')

    expect(response.status).toBe(200)
    expect(sleeps).toEqual([2000])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('never repeats a POST: its lost answer may have placed an order', async () => {
    const fetchMock = mock(() => Promise.resolve(createResponse(504)))
    const policy = new ProviderRequestPolicy(fetchMock, {
      minIntervalMs: 0,
      maxRetries: 3,
      sleep: async () => {}
    })

    const response = await policy.request('https://api.example/order', { method: 'POST' })

    expect(response.status).toBe(504)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
