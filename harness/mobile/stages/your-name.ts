import fsp from 'node:fs/promises'

import { parseRequestCode } from '@newframe/schema/requestCode'

import { readQr } from '../bridge.ts'
import type { MobileContext, MobileStage } from '../types.ts'
import { expect, home } from './helpers.ts'

const NAME = 'Alex Rivera'

/**
 * Shows a request code on the phone, with a note when given, and reads it off the screenshot, as a payer's camera
 * would.
 */
async function requestCode({ phone }: MobileContext, step: string, note?: string) {
  await phone.tap('Set amount')
  await phone.keypad('12')
  if (note) {
    await phone.step('request-editing')
    await phone.fill('id=request-note', note)
    // Typing the note shows only the note: no amount, keypad or Show code behind the keyboard.
    await phone.waitForText((snapshot) => !/Show code|"Delete"/.test(snapshot))
    await phone.step('request-note')
    await phone.endEditing()
  }
  await phone.tap('Show code')
  await phone.waitForText(/Share/)
  const shot = `${await phone.step(step)}.png`
  const code = parseRequestCode(readQr(await fsp.readFile(shot)) ?? '')
  expect(code !== undefined, `No request code read off ${shot}`)
  return code
}

/**
 * Your name, one per phone: Receive offers to add it, and until then a request code carries no name, never the
 * account's. Set on Receive, it shows there and every request code carries it, with the note typed under the amount.
 */
export const yourNameStage: MobileStage = {
  name: 'your-name',
  async run(context) {
    const { phone } = context
    await home(context)
    await phone.tap('Receive')
    await phone.waitForText(/Add your name/)
    await phone.step('receive-no-name')
    const unnamed = await requestCode(context, 'request-no-name')
    expect(unnamed.name === undefined, `A request code carries a name before one is set: ${unnamed.name}`)

    await phone.tap('Close')
    await phone.tap('id=your-name')
    await phone.waitForText(/codes you make with Set amount/)
    await phone.fill('id=your-name-input', ` ${NAME} `)
    await phone.step('your-name-editing')
    await phone.tap('id=save-your-name')
    await phone.waitForText((snapshot) => snapshot.includes(NAME) && !snapshot.includes('Add your name'))
    await phone.step('receive-your-name')

    const named = await requestCode(context, 'request-your-name', 'Dinner')
    expect(named.name === NAME, `The request code carries ${named.name}, not ${NAME}`)
    expect(named.note === 'Dinner', `The request code carries the note ${named.note}, not Dinner`)
    return { named: named.name }
  }
}
