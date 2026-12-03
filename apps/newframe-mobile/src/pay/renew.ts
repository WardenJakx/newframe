/** How often an open review asks Flash for a new quote. */
export const RENEW_MS = 15_000
/** A quote older than this is not paid: two renewals have been missed. */
export const STALE_MS = 2 * RENEW_MS

/**
 * Renews every `ms`, never back to back: a renewal still running when the next is due skips that turn. `now` renews
 * at once, as when the app comes back to the front. `renew` resolves true when the quote was renewed.
 */
export function renewEvery(
  renew: () => Promise<boolean>,
  onResult: (renewed: boolean) => void = () => undefined,
  ms = RENEW_MS
) {
  let running = false
  const turn = () => {
    if (running) {
      return
    }
    running = true
    void renew()
      .catch(() => false)
      .then(onResult)
      .finally(() => {
        running = false
      })
  }
  const timer = setInterval(turn, ms)
  return { stop: () => clearInterval(timer), now: turn }
}

/**
 * Whether a conversion's review may be paid now. Not when its quote is older than two renewals, nor after the app
 * comes back from the background until a newer quote arrives; repeated failed renewals are said plainly.
 */
export function reviewFreshness({
  quotedAt,
  now,
  resumedAt,
  failures
}: {
  quotedAt: number
  now: number
  resumedAt?: number
  failures: number
}) {
  const stale = now - quotedAt > STALE_MS || (resumedAt !== undefined && resumedAt >= quotedAt)
  return {
    payable: !stale,
    note:
      stale && failures >= 2
        ? 'The price could not be updated. Check your connection and keep this open.'
        : undefined
  }
}
