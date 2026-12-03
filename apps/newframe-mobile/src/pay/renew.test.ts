import { afterEach, describe, expect, it, jest } from 'bun:test'

import { FLASH_REQUESTS_PER_SECOND, rateLimited } from '../data/rate.ts'
import { STALE_MS, renewEvery, reviewFreshness } from './renew.ts'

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
    const renewal = renewEvery(async () => {
      quotes += 3
      return true
    })
    await minute()
    renewal.stop()
    expect(quotes).toBe(4 * 3)
  })

  it('a renewal slower than 15 seconds skips its turn rather than overlapping', async () => {
    jest.useFakeTimers()
    let started = 0
    const renewal = renewEvery(async () => {
      started += 1
      await new Promise((resolve) => setTimeout(resolve, 20_000))
      return true
    })
    await minute()
    renewal.stop()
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

describe('a review’s age', () => {
  const quotedAt = 1_000_000
  it('is payable while its quote is fresh, and not once two renewals were missed', () => {
    expect(reviewFreshness({ quotedAt, now: quotedAt + STALE_MS, failures: 0 }).payable).toBe(true)
    expect(reviewFreshness({ quotedAt, now: quotedAt + STALE_MS + 1, failures: 0 }).payable).toBe(false)
  })

  it('is not payable on return from the background until a newer quote arrives', () => {
    expect(
      reviewFreshness({ quotedAt, now: quotedAt + 1_000, resumedAt: quotedAt + 500, failures: 0 }).payable
    ).toBe(false)
    expect(
      reviewFreshness({
        quotedAt: quotedAt + 900,
        now: quotedAt + 1_000,
        resumedAt: quotedAt + 500,
        failures: 0
      }).payable
    ).toBe(true)
  })

  it('says so when renewals keep failing', () => {
    expect(reviewFreshness({ quotedAt, now: quotedAt + STALE_MS + 1, failures: 1 }).note).toBeUndefined()
    expect(reviewFreshness({ quotedAt, now: quotedAt + STALE_MS + 1, failures: 2 }).note).toMatch(
      /could not be updated/
    )
  })

  it('a failed renewal leaves the quote stale rather than refreshing it', async () => {
    jest.useFakeTimers()
    const results: boolean[] = []
    const renewal = renewEvery(
      async () => false,
      (renewed) => results.push(renewed)
    )
    await minute()
    renewal.stop()
    expect(results).toEqual([false, false, false, false])
  })
})
