import { execFile } from 'node:child_process'

import { readHarnessPassword } from '../../newframe/core/config.ts'
import { closeMoveToPhone, showMoveToPhone } from '../desktop.ts'
import { people } from '../fixtures.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { MOVED, expect, scanDesktopCode } from './helpers.ts'

/**
 * AS1: the desktop dev app's Move to phone, read off its window by the camera bridge, opened with the password; a
 * wrong password imports nothing.
 */
export const importStage: MobileStage = {
  name: 'import from the desktop',
  async run(context: MobileContext) {
    const { phone, launchArguments, target, bridge } = context
    await phone.launch(launchArguments)
    await phone.waitForText(/Send money/)
    await phone.step('welcome')
    await showMoveToPhone(context, MOVED, 'move-to-phone')
    if (!target.feedOnPhone) {
      // A real phone's camera reads the code redrawn on this Mac's screen: the desktop's own window is offscreen.
      execFile('open', [`http://127.0.0.1:${target.bridgePort}/screen`])
    }
    try {
      await scanDesktopCode(context)
      await phone.step('import-password')
      const scanned = bridge.status().framesRead
      expect(!target.feedOnPhone || scanned > 0, 'The phone imported without the bridge reading the desktop')

      await phone.fill('id=import-password', `${readHarnessPassword()}-wrong`)
      await phone.tap('Unlock')
      await phone.waitForText(/Check your Newframe password/)
      await phone.step('import-wrong-password')

      // A wrong password imported nothing: opened again, the app is still empty.
      await phone.launch(launchArguments)
      await phone.waitForText(/Send money/)
      await phone.step('still-empty')
      await scanDesktopCode(context)

      await phone.fill('id=import-password', readHarnessPassword())
      await phone.tap('Unlock')
      const check = await phone.waitForText(/Ready to import/)
      for (const name of MOVED) {
        expect(check.includes(name), `Ready to import does not list ${name}`)
      }
      await phone.step('import-check')
      await phone.tap(`Import ${MOVED.length} accounts`)
      await phone.waitForText(/Pay with Face ID/, 60_000)
      await phone.step('import-face-id')
      phone.tell('Look at the phone to turn on Face ID')
      await phone.tap('Turn on Face ID')
      await phone.waitForText(/Balance/, phone.isPhone ? 120_000 : 20_000)
      await phone.step('home-after-import')
      return {
        accounts: MOVED,
        people: Object.keys(people),
        framesReadFromDesktop: bridge.status().framesRead
      }
    } finally {
      await closeMoveToPhone(context)
    }
  }
}
