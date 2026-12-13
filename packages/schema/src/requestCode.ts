import { z } from 'zod'

/**
 * The currencies a request can ask for, in the order the phone lists them: the first five, then the local currencies by
 * name. Codes only ever gain currencies, so every code made before still reads.
 */
export const REQUEST_CURRENCIES = [
  'USD',
  'EUR',
  'BTC',
  'ETH',
  'GOLD',
  'ARS',
  'AUD',
  'BRL',
  'GBP',
  'CAD',
  'COP',
  'IDR',
  'MYR',
  'MXN',
  'SGD',
  'ZAR',
  'CHF'
] as const

export const REQUEST_NAME_MAX_LENGTH = 50
/** The name a person gives the codes they make: theirs, whichever account receives. */
export const RequestNameSchema = z.string().trim().min(1).max(REQUEST_NAME_MAX_LENGTH)

/**
 * A request code, version 1, as a `newframe:` link: who receives, in which currency, and optionally how much, on which
 * network, a note, a request id, an expiry and a display name. A payment terminal shows the same format.
 */
export const RequestCodeSchema = z.strictObject({
  v: z.literal(1),
  recipient: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  currency: z.enum(REQUEST_CURRENCIES),
  amount: z
    .string()
    .regex(/^\d{1,15}(\.\d{1,18})?$/)
    .optional(),
  network: z.coerce.number().int().positive().optional(),
  note: z.string().max(140).optional(),
  id: z.string().max(64).optional(),
  expires: z.coerce.number().int().positive().optional(),
  /** Set by whoever made the code: never trusted as a name. */
  name: z.string().max(REQUEST_NAME_MAX_LENGTH).optional()
})
export type RequestCode = z.infer<typeof RequestCodeSchema>

/** `a=1&b=x%20y` as an object. React Native's URLSearchParams cannot parse a string, so this is done by hand. */
export function parseQuery(query: string): Record<string, string> {
  return Object.fromEntries(
    query
      .split('&')
      .filter(Boolean)
      .map((pair) => {
        const split = pair.indexOf('=')
        const key = split < 0 ? pair : pair.slice(0, split)
        const value = split < 0 ? '' : pair.slice(split + 1)
        return [decodeURIComponent(key), decodeURIComponent(value.replace(/\+/g, ' '))]
      })
  )
}

export function formatRequestCode(code: RequestCode) {
  const { recipient, ...rest } = RequestCodeSchema.parse(code)
  const query = Object.entries(rest)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&')
  return `newframe:${recipient}?${query}`
}

export function parseRequestCode(text: string): RequestCode | undefined {
  const match = /^newframe:(0x[0-9a-fA-F]{40})\?(.*)$/.exec(text.trim())
  if (!match) {
    return undefined
  }
  let fields: Record<string, string>
  try {
    fields = parseQuery(match[2])
  } catch {
    // A malformed escape such as `%zz` is not a request code.
    return undefined
  }
  const parsed = RequestCodeSchema.safeParse({ ...fields, v: Number(fields.v), recipient: match[1] })
  return parsed.success ? parsed.data : undefined
}
