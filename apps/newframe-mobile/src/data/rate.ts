/**
 * Flash allows 5 requests a second per key, shared by the desktop, the CLI and this app. The phone keeps to 2, spaced
 * evenly: a burst waits its turn instead of going out at once.
 */
export const FLASH_REQUESTS_PER_SECOND = 2

export function rateLimited<Args extends unknown[], Result>(
  call: (...args: Args) => Promise<Result>,
  perSecond = FLASH_REQUESTS_PER_SECOND,
  now = () => Date.now(),
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
) {
  let next = 0
  return async (...args: Args) => {
    const at = Math.max(now(), next)
    next = at + 1000 / perSecond
    if (at > now()) {
      await sleep(at - now())
    }
    return call(...args)
  }
}
