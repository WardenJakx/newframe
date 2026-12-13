import { execFile } from 'node:child_process'

import { readHarnessPassword } from '../../newframe/core/config.ts'
import { closeMoveToPhone, showMoveToPhone } from '../desktop.ts'
import { people } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { expect, movedNames, scanDesktopCode } from './helpers.ts'

/**
 * AS1: the desktop dev app's Move to phone, read off its window by the camera bridge, opened with the password; a
 * wrong password imports nothing. Every kind of account crosses (keys, AirGap, Ledger, Safe, watched) with the people,
 * and each is what the phone says it can do.
 */
export const importStage: MobileStage = {
  name: 'import from the desktop',
  async run(context: MobileContext) {
    const { phone, launchArguments, target, bridge } = context
    // The desktop shows its code while the phone opens on Welcome, which reads no code.
    const shown = showMoveToPhone(context, movedNames(context), 'move-to-phone')
    shown.catch(() => undefined)
    await phone.launch(launchArguments)
    await phone.waitForText(/Send money/)
    await phone.step('welcome')
    await shown
    if (!target.feedOnPhone) {
      // A real phone's camera reads the code redrawn on this Mac's screen: the desktop's own window is offscreen.
      execFile('open', [`${context.bridgeUrl}/screen`])
    }
    try {
      await scanDesktopCode(context)
      await phone.step('import-password')
      const scanned = bridge.status().framesRead
      expect(!target.feedOnPhone || scanned > 0, 'The phone imported without the bridge reading the desktop')

      // A wrong password opens nothing, and the right one is tried on the same screen, the code not scanned again.
      await phone.fill('id=import-password', `${readHarnessPassword()}-wrong`)
      await phone.tap('Unlock')
      await phone.waitForText(/Check your Newframe password/)
      await phone.step('import-wrong-password')
      await phone.fill('id=import-password', readHarnessPassword())
      await phone.tap('Unlock')
      const check = await phone.waitForText(/Ready to import/)
      for (const name of movedNames(context)) {
        expect(check.includes(name), `Ready to import does not list ${name}`)
      }
      await phone.step('import-check')
      await phone.tap(`Import ${context.moved.length} accounts`)
      await phone.waitForText(/Pay with Face ID/, 60_000)
      await phone.step('import-face-id')
      phone.tell('Look at the phone to turn on Face ID')
      await phone.tap('Turn on Face ID')
      await phone.waitForText(/Balance/, phone.isPhone ? 120_000 : 20_000)
      await phone.step('home-after-import')
      await phone.tap('Accounts')
      // Each row shows its account's value once loaded, the chosen one too: never a dash in its place. Spending holds
      // ether alone, no stablecoin to price it with: 2 ether at the stand-in's $2,400.
      const values: Record<string, string> = { Spending: '[$]4,800[.]00' }
      const rows = context.moved.map(
        ({ name, type }) =>
          new RegExp(
            `"${name}, ${type === 'hot' ? 'Can send' : 'Receive only'}, ${values[name] ?? '[$][\\d,]+[.]\\d\\d'}"`
          )
      )
      let sheet = ''
      try {
        sheet = await phone.waitForText((snapshot) => rows.every((valued) => valued.test(snapshot)), 60_000)
      } finally {
        await phone.step('accounts-after-import')
      }
      expect(!sheet.includes('—'), `An account in Accounts shows a dash:\n${sheet}`)
      return {
        accounts: context.moved,
        people: Object.keys(people),
        framesReadFromDesktop: bridge.status().framesRead
      }
    } finally {
      await closeMoveToPhone(context)
    }
  }
}
