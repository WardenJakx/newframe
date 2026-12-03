/** A `newframe:` request link opened from another app is read as if it were scanned. Nothing else is prefilled. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const code = /^(?:newframe:)?(0x[0-9a-fA-F]{40}\?.*)$/.exec(path)
  return code ? `/scan?link=${encodeURIComponent(`newframe:${code[1]}`)}` : path
}
