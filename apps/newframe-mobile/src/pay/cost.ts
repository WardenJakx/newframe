import type { Review } from './review.ts'

/** As on the desktop trade screen: the cost turns red when dollars arriving are more than 1% below dollars spent. */
export function costIsHigh(review: Pick<Review, 'conversion'>) {
  const quote = review.conversion?.quote
  if (!quote) {
    return false
  }
  const spent = Number(quote.inputNotional)
  const arriving = Number(quote.outputNotional)
  // With no dollar values to compare, warn rather than stay quiet.
  return !(spent > 0 && arriving > 0) || arriving < spent * 0.99
}
