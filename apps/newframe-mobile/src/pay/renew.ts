/** How often an open review asks Flash for a new quote. */
export const RENEW_MS = 15_000

/** Renews every `ms`, never back to back: a renewal still running when the next is due skips that turn. */
export function renewEvery(renew: () => Promise<unknown>, ms = RENEW_MS) {
  let running = false
  const timer = setInterval(() => {
    if (running) {
      return
    }
    running = true
    void renew()
      .catch(() => undefined)
      .finally(() => {
        running = false
      })
  }, ms)
  return () => clearInterval(timer)
}
