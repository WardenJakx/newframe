import type { Currency } from '../currencies.ts'
import { flags } from './flags.ts'

// The currency icons that ship in the app, as image data (not styles): each money's flag, bitcoin, ether, gold bar.
export const currencyIcons: Record<Currency, string> = {
  USD: flags.us,
  EUR: flags.eu,
  BTC: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#f7931a"/><text x="12" y="17" font-size="14" font-weight="bold" text-anchor="middle" fill="#ffffff">₿</text></svg>`,
  ETH: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#627eea"/><path d="M12 4l5 8.2-5 3-5-3z" fill="#ffffff"/><path d="M12 16.2l5-3-5 7-5-7z" fill="#dfe5fb"/></svg>`,
  GOLD: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#2a241a"/><path d="M5 16l2.5-6h9L19 16z" fill="#e8b923"/><path d="M8.5 10l1-2.5h5l1 2.5z" fill="#f5d76e"/></svg>`,
  ARS: flags.ar,
  AUD: flags.au,
  BRL: flags.br,
  GBP: flags.gb,
  CAD: flags.ca,
  COP: flags.co,
  IDR: flags.id,
  MYR: flags.my,
  MXN: flags.mx,
  SGD: flags.sg,
  ZAR: flags.za,
  CHF: flags.ch
}
