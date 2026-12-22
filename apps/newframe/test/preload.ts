import log from 'electron-log'

// Rejections are the point of most tests, and each one logs. TEST_LOG=1 shows them; nothing is written to disk.
log.transports.file.level = false
if (!process.env.TEST_LOG) {
  log.hooks.push(() => false)
  console.warn = () => {}
}
