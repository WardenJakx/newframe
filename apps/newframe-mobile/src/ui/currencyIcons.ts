import type { Currency } from '../currencies.ts'

// The five currency icons that ship in the app, as image data (not styles): flag, euro stars, bitcoin, ether, gold bar.
const star = (index: number) => {
  const angle = (index / 12) * 2 * Math.PI
  return `<circle cx="${12 + 7 * Math.cos(angle)}" cy="${12 + 7 * Math.sin(angle)}" r="0.9" fill="#ffcc00"/>`
}

export const currencyIcons: Record<Currency, string> = {
  USD: `<svg viewBox="0 0 24 24"><defs><clipPath id="c"><circle cx="12" cy="12" r="12"/></clipPath></defs><g clip-path="url(#c)"><rect width="24" height="24" fill="#ffffff"/>${[
    0, 2, 4, 6, 8, 10, 12
  ]
    .map((row) => `<rect y="${row * 1.85}" width="24" height="1.85" fill="#b22234"/>`)
    .join('')}<rect width="11" height="12.9" fill="#3c3b6e"/></g></svg>`,
  EUR: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#003399"/>${Array.from({ length: 12 }, (_, index) => star(index)).join('')}</svg>`,
  BTC: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#f7931a"/><text x="12" y="17" font-size="14" font-weight="bold" text-anchor="middle" fill="#ffffff">₿</text></svg>`,
  ETH: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#627eea"/><path d="M12 4l5 8.2-5 3-5-3z" fill="#ffffff"/><path d="M12 16.2l5-3-5 7-5-7z" fill="#dfe5fb"/></svg>`,
  GOLD: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#2a241a"/><path d="M5 16l2.5-6h9L19 16z" fill="#e8b923"/><path d="M8.5 10l1-2.5h5l1 2.5z" fill="#f5d76e"/></svg>`
}
