import { afterEach, describe, expect, it, jest } from 'bun:test'

import { FLASH_REQUESTS_PER_SECOND, rateLimited } from '../data/rate.ts'
import { flashRefusal } from './refusal.ts'
import { CHANGE_HOLD_MS, RENEW_MS, STALE_MS, renewAtOnce, renewEvery, reviewFreshness } from './renew.ts'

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
      /did not answer/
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

describe('the review after a renewal', () => {
  const quotedAt = 1_000_000
  it('holds Pay for a moment after the cost changed, then shows the new cost payable', () => {
    const changedAt = quotedAt
    expect(reviewFreshness({ quotedAt, now: quotedAt + 200, changedAt, failures: 0 }).payable).toBe(false)
    expect(
      reviewFreshness({ quotedAt, now: quotedAt + CHANGE_HOLD_MS, changedAt, failures: 0 }).payable
    ).toBe(true)
  })

  it('renews at once when it opens on a quote older than one interval', () => {
    expect(renewAtOnce(quotedAt, quotedAt + RENEW_MS)).toBe(false)
    expect(renewAtOnce(quotedAt, quotedAt + RENEW_MS + 1)).toBe(true)
  })

  it('says what went wrong with the renewals', () => {
    const stale = { quotedAt, now: quotedAt + STALE_MS + 1, failures: 2 }
    expect(reviewFreshness({ ...stale, failure: 'not-enough' }).note).toMatch(/no longer covers/)
    expect(reviewFreshness({ ...stale, failure: 'no-converge' }).note).toMatch(/no price/)
    expect(reviewFreshness({ ...stale, failure: 'error' }).note).toMatch(/did not answer/)
  })
})

describe('Flash’s refusals in plain words', () => {
  it('reads a too-small trade and a missing bridge route from Flash’s answers', () => {
    expect(
      flashRefusal(
        new Error(
          'Flash API 400 Bad Request: {"error":{"code":"INVALID_ARGUMENT","message":"trade size too small: fees would exceed output amount"}}'
        )
      )
    ).toEqual({ kind: 'too-small' })
    expect(
      flashRefusal(
        new Error(
          'Flash API 404 Not Found: {"error":{"code":"NOT_FOUND","message":"flash quote failed: no bridge routes available for this cross-chain transfer"}}'
        )
      )
    ).toEqual({ kind: 'no-route' })
    expect(flashRefusal(new Error('socket hang up'))).toBeUndefined()
    const stale = { quotedAt: 0, now: STALE_MS + 1, failures: 2 }
    expect(reviewFreshness({ ...stale, failure: 'too-small' }).note).toMatch(
      /too small to convert on this network/
    )
    expect(reviewFreshness({ ...stale, failure: 'no-route' }).note).toMatch(
      /no route between these networks for this payment, at this amount and price tolerance/
    )
  })
})
