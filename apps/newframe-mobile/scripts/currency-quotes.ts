// Checks every money currency against live Flash, as a release build prices and converts it, before a token is added:
//   bun run check:currencies            (SIZE=500 bun run check:currencies for another payment size, in dollars)
// For each network a currency is on, against a public exchange rate: what Flash values it at (on its first network,
// the app's own price, as Home and the pickers show it), what a hundred dollars buys and what a hundred dollars' worth
// sells for. Fails when any is further off than a currency may be: a token Flash values wrongly, one that trades off
// its currency, or one too thin to convert. Quotes only: any other Flash call is refused before it leaves, and nothing
// is signed or sent. Two calls a second, the app's own limit.
import { plugin } from 'bun'

// The release build's modules, outside React Native: config.ts reads launch arguments only in harness builds.
plugin({
  name: 'react-native settings',
  setup(build) {
    build.module('react-native', () => ({
      exports: { Settings: { get: () => undefined } },
      loader: 'object'
    }))
  }
})
if (process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1') {
  throw new Error('Run with EXPO_PUBLIC_NEWFRAME_HARNESS=0: this checks the release networks')
}

const send = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (
    url.hostname.endsWith('definitive.fi') &&
    !(url.pathname.endsWith('/quote') && init?.method === 'POST')
  ) {
    throw new Error(`Only quotes: refused ${init?.method ?? 'GET'} ${url.pathname}`)
  }
  return send(input, init)
}) as typeof fetch

const { CURRENCIES, tokenFor, tokensOf } = await import('../src/currencies.ts')
const { priceCurrencies, quoteSell, toFlashAsset } = await import('../src/data/pricing.ts')
const { currencyPrice, usePrices } = await import('../src/data/prices.ts')
const { networkOf } = await import('../src/networks.ts')

/** How far a price may be from the exchange rate. wARS is thinner: a hundred dollars' worth sells about 4.5% under. */
const LIMIT_PERCENT = 3
const LIMITS: Partial<Record<string, number>> = { ARS: 5 }
const SIZE = Number(process.env.SIZE ?? 100)
const payer = '0x1111111111111111111111111111111111111234'

const fx = (await (await send('https://open.er-api.com/v6/latest/USD')).json()) as {
  time_last_update_utc: string
  rates: Record<string, number>
}
// The Argentine peso trades at the market dollar (the "crypto" rate), not the official one.
const peso = (await (await send('https://dolarapi.com/v1/dolares/cripto')).json()) as {
  compra: number
  venta: number
}
fx.rates.ARS = (peso.compra + peso.venta) / 2

// The app's prices, exactly as it reads them: one five-dollar quote each on its first network.
await priceCurrencies(payer, [], { wanted: [...CURRENCIES] })
const appPrices = usePrices.getState().prices

const rows = []
let failed = false
for (const currency of CURRENCIES.filter((code) => code in fx.rates && code !== 'USD')) {
  const rate = 1 / fx.rates[currency]
  const limit = LIMITS[currency] ?? LIMIT_PERCENT
  for (const token of tokensOf(currency)) {
    const dollars = tokenFor('USD', token.chainId)
    if (!dollars) {
      continue
    }
    const buy = await quoteSell({
      payer,
      spend: toFlashAsset(dollars),
      receive: toFlashAsset(token),
      qty: String(SIZE)
    })
    const sell = await quoteSell({
      payer,
      spend: toFlashAsset(token),
      receive: toFlashAsset(dollars),
      qty: (SIZE / rate).toFixed(Math.min(token.decimals, 6))
    })
    // Flash's value of the token: holdings are valued at it, and on the first network it is the app's price.
    const first = token === tokensOf(currency)[0]
    const prices = {
      valued: first
        ? currencyPrice(appPrices, currency)
        : Number(buy.quote.outputNotional) / Number(buy.quote.outputAmount),
      buy: Number(buy.quote.inputAmount) / Number(buy.quote.outputAmount),
      sell: Number(sell.quote.outputAmount) / Number(sell.quote.inputAmount)
    }
    const off = (price: number | undefined) =>
      price === undefined ? Infinity : ((price - rate) / rate) * 100
    const bad = Object.values(prices).some((price) => Math.abs(off(price)) > limit)
    failed ||= bad
    rows.push({
      currency,
      network: networkOf(token.chainId).name,
      token: token.symbol,
      'exchange rate': rate.toPrecision(5),
      'valued at': `${prices.valued?.toPrecision(5)} (${off(prices.valued).toFixed(2)}%)`,
      [`$${SIZE} buys at`]: `${prices.buy.toPrecision(5)} (${off(prices.buy).toFixed(2)}%)`,
      [`$${SIZE} sells at`]: `${prices.sell.toPrecision(5)} (${off(prices.sell).toFixed(2)}%)`,
      ok: bad ? `NO (limit ${limit}%)` : 'yes'
    })
  }
}
console.log(
  `Exchange rates ${fx.time_last_update_utc} (open.er-api.com; ARS dolarapi.com cripto); dollars per unit`
)
console.table(rows)
process.exit(failed ? 1 : 0)
