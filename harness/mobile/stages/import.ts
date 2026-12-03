import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'

import QRCode from 'qrcode'

import { exportFrames, exportPayload, password } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'

/** On a real iPhone the camera reads the code: show it moving on this computer's screen, a frame every 100 ms. */
async function showMovingCode(frames: string[], outputDir: string) {
  const images = await Promise.all(
    frames.map((frame) => QRCode.toDataURL(frame.toUpperCase(), { errorCorrectionLevel: 'L', width: 600 }))
  )
  const file = path.join(outputDir, 'move-to-phone.html')
  await fsp.writeFile(
    file,
    `<!doctype html><body style="background:#fff;display:grid;place-items:center;height:100vh;margin:0"><img id="q" width="600"><script>const f=${JSON.stringify(images)};let i=0;setInterval(()=>{q.src=f[i++%f.length]},100)</script>`
  )
  execFile('open', [file])
}

/** AS1: the desktop's export, scanned and opened with the password; a wrong password imports nothing. */
export const importStage: MobileStage = {
  name: 'import',
  async run({ driver, injectScan, launchArguments, outputDir }: MobileContext) {
    const frames = await exportFrames()
    // The code handed in at launch, or, on an attended iPhone run, the moving code on this Mac's screen for the camera.
    const open = async () => {
      await driver.launch(injectScan ? { ...launchArguments, scan: frames.join(' ') } : launchArguments)
      if (!injectScan) {
        await showMovingCode(frames, outputDir)
      }
    }
    const scanned = async () => {
      await driver.tap('Import from Newframe')
      // The camera permission, asked the first time on an iPhone; nothing to answer on a Simulator.
      await driver.acceptAlert()
      if (!injectScan) {
        driver.tell('Hold the phone up to this Mac’s screen so its camera reads the moving code')
      }
      await driver.waitForText(/Enter your/, injectScan ? 60_000 : 180_000)
    }
    await open()
    await driver.waitForText(/Send money/)
    await driver.step('welcome')
    await scanned()
    await driver.step('import-password')

    await driver.fill('id=import-password', `${password}-wrong`)
    await driver.tap('Unlock')
    await driver.waitForText(/Check your Newframe password/)
    await driver.step('import-wrong-password')

    // A wrong password imported nothing: opened again, the app is still empty.
    await open()
    await driver.waitForText(/Send money/)
    await driver.step('still-empty')
    await scanned()

    await driver.fill('id=import-password', password)
    await driver.tap('Unlock')
    await driver.waitForText(/Ready to import/)
    const check = await driver.waitForText(/6 people/)
    for (const account of exportPayload.accounts) {
      if (!check.includes(account.name)) {
        throw new Error(`Ready to import does not list ${account.name}`)
      }
    }
    await driver.step('import-check')
    await driver.tap(`Import ${exportPayload.accounts.length} accounts`)
    await driver.waitForText(/Pay with Face ID/)
    await driver.step('import-face-id')
    driver.tell('Look at the phone to turn on Face ID')
    await driver.tap('Turn on Face ID')
    await driver.waitForText(/Balance/, driver.isPhone ? 120_000 : 20_000)
    await driver.waitForText(/\$25,962\.10/)
    await driver.step('home')

    await driver.tap('Accounts')
    const accounts = await driver.waitForText(/Import from Newframe/)
    await driver.step('accounts')
    // The sheet has no Close button (the dimmed area above closes it, and is not an accessibility element): start again.
    await driver.launch(launchArguments)
    await driver.waitForText(/Balance/)
    await driver.tap('id=tab-people')
    const people = await driver.waitForText(/Corner Coffee/)
    await driver.step('people')
    for (const name of exportPayload.accounts.map((account) => account.name)) {
      if (!accounts.includes(name)) {
        throw new Error(`Accounts does not list ${name}`)
      }
    }
    for (const name of Object.values(exportPayload.addressBook)) {
      if (!people.includes(name)) {
        throw new Error(`People does not list ${name}`)
      }
    }
    await driver.tap('id=tab-home')
    return {
      accounts: exportPayload.accounts.length,
      people: Object.keys(exportPayload.addressBook).length,
      frames: frames.length
    }
  }
}
