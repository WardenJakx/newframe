import { expect, it } from 'bun:test'

import { FLASH_REQUESTS_PER_SECOND, rateLimited } from './rate.ts'

it('a call that never answers does not hold the next one past its slot', async () => {
  let now = 0
  const started: number[] = []
  const call = rateLimited(
    (hang: boolean) => {
      started.push(now)
      return hang ? new Promise<void>(() => {}) : Promise.resolve()
    },
    FLASH_REQUESTS_PER_SECOND,
    () => now,
    async (ms) => {
      now += ms
    }
  )

  void call(true)
  await call(false)

  expect(started).toEqual([0, 1000 / FLASH_REQUESTS_PER_SECOND])
})
