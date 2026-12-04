/**
 * Only a `newframe:` request code may be opened from another app; it is read as if it were scanned. Every other link
 * is ignored: at launch the app starts as usual, and while running nothing moves.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const code = /^(?:newframe:)?(0x[0-9a-fA-F]{40}\?.*)$/.exec(path)
  if (code) {
    return `/scan?link=${encodeURIComponent(`newframe:${code[1]}`)}`
  }
  return initial ? '/' : null
}
