/**
 * Flash's refusals the person can act on, read from its answer: a trade whose fees would exceed what it delivers,
 * and a cross-network transfer with no bridge for it.
 */
export function flashRefusal(error: unknown): { kind: 'too-small' | 'no-route' } | undefined {
  const text = error instanceof Error ? error.message : String(error)
  if (/trade size too small/i.test(text)) {
    return { kind: 'too-small' }
  }
  if (/no bridge routes available/i.test(text)) {
    return { kind: 'no-route' }
  }
  return undefined
}
