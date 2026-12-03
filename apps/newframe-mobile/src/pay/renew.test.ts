import { afterEach, describe, expect, it, jest } from 'bun:test'

import { FLASH_REQUESTS_PER_SECOND, rateLimited } from '../data/rate.ts'
import { renewEvery } from './renew.ts'

afterEach(() => {
  jest.useRealTimers()
})

async function minute(step = 1_000) {
  for (let elapsed = 0; elapsed < 60_000; elapsed += step) {
    jest.advanceTimersByTime(step)
    for (let flush = 0; flush < 20; flush += 1) {
      await Promise.resolve()
    }
  }
}

describe('quotes over a minute', () => {
  it('an open review asks for a new quote every 15 seconds, not back to back', async () => {
    jest.useFakeTimers()
    let quotes = 0
    // A renewal solves with three quotes, as a typical conversion does.
    const stop = renewEvery(async () => {
      quotes += 3
    })
    await minute()
    stop()
    expect(quotes).toBe(4 * 3)
  })

  it('a renewal slower than 15 seconds skips its turn rather than overlapping', async () => {
    jest.useFakeTimers()
    let started = 0
    const stop = renewEvery(async () => {
      started += 1
      await new Promise((resolve) => setTimeout(resolve, 20_000))
    })
    await minute()
    stop()
    expect(started).toBe(2)
  })

  it('a burst of Flash requests goes out no faster than the phone’s share of the limit', async () => {
    jest.useFakeTimers()
    const sent: number[] = []
    const call = rateLimited(async () => {
      sent.push(Date.now())
    })
    const burst = Promise.all(Array.from({ length: 30 }, () => call()))
    await minute(100)
    await burst
    expect(sent.length).toBe(30)
    expect(FLASH_REQUESTS_PER_SECOND).toBeLessThan(5)
    for (let index = 1; index < sent.length; index += 1) {
      expect(sent[index] - sent[index - 1]).toBeGreaterThanOrEqual(1000 / FLASH_REQUESTS_PER_SECOND)
    }
  })
})
