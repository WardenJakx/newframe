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

/** After a renewal changes the cost, Pay waits this long, so a tap already on its way pays only a cost that was seen. */
export const CHANGE_HOLD_MS = 1_000

/** Why a renewal did not give a new price, as the review says it. */
export type RenewalFailure = 'not-enough' | 'no-converge' | 'too-small' | 'no-route' | 'error'
const FAILURE_NOTES: Record<RenewalFailure, string> = {
  'not-enough': 'At the current price this balance no longer covers the payment.',
  'no-converge': 'Flash has no price for this conversion right now.',
  'too-small':
    'This amount is too small to convert on this network: the fees would be more than it delivers.',
  'no-route':
    'Flash found no route between these networks for this payment, at this amount and price tolerance.',
  error: 'Flash did not answer. Check your connection and keep this open.'
}

/**
 * Whether a conversion's review may be paid now. Not when its quote is older than two renewals, nor after the app
 * comes back from the background until a newer quote arrives, nor for a moment after a renewal changed the cost.
 * Repeated failed renewals say what happened.
 */
export function reviewFreshness({
  quotedAt,
  now,
  resumedAt,
  changedAt,
  failures,
  failure
}: {
  quotedAt: number
  now: number
  resumedAt?: number
  changedAt?: number
  failures: number
  failure?: RenewalFailure
}) {
  const stale = now - quotedAt > STALE_MS || (resumedAt !== undefined && resumedAt >= quotedAt)
  const settling = changedAt !== undefined && now - changedAt < CHANGE_HOLD_MS
  return {
    payable: !stale && !settling,
    note: stale && failures >= 2 ? FAILURE_NOTES[failure ?? 'error'] : undefined
  }
}

/** A quote older than one renewal when the review opens is renewed at once rather than on the next turn. */
export const renewAtOnce = (quotedAt: number, now: number) => now - quotedAt > RENEW_MS
