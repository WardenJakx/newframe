import { createPhoneExportReceiver, openPhoneExport } from '@newframe/schema/phoneExport'
import { nodeScrypt } from '@newframe/schema/test-support/phoneExport'
import { URDecoder } from '@ngraveio/bc-ur'
import { concat, encodeBase58, getAddress, HDNodeWallet, sha256, Wallet } from 'ethers'
import { decodeQR } from 'qr/decode.js'

import { harnessAccountPrivateKey, readHarnessPassword } from '../../core/config.ts'
import type { VisualStage } from '../types.ts'
import { waitForAnimations } from './helpers.ts'

// Written out here, not derived from the schema, so a new field in the code fails this stage.
const allowedFields = {
  payload: ['accounts', 'addressBook', 'version'],
  account: [
    'address',
    'chainCode',
    'name',
    'originPath',
    'privateKey',
    'publicKey',
    'sourceFingerprint',
    'type'
  ],
  envelope: ['data', 'iv', 'lock', 'version']
}

// The AirGap device's account-level public key, as the phone sees it, re-derives receive addresses.
function airgapAddresses(publicKey: string, chainCode: string) {
  const key = concat(['0x0488b21e030000000000000000', `0x${chainCode}`, `0x${publicKey}`])
  const xpub = encodeBase58(concat([key, sha256(sha256(key)).slice(0, 10)]))
  const external = HDNodeWallet.fromExtendedKey(xpub).deriveChild(0)
  return Array.from({ length: 100 }, (_, index) => external.deriveChild(index).address)
}

const isHot = (account: { lastSignerType?: string; safe?: object }) =>
  !account.safe && ['ring', 'seed'].includes(account.lastSignerType?.toLowerCase() ?? '')

const extraFields = (value: object, allowed: string[]) =>
  Object.keys(value).filter((key) => !allowed.includes(key))

export const moveToPhoneStage: VisualStage = {
  name: 'Move to phone plays an encrypted code the shared reader opens',
  async run(context) {
    const { driver, runtime, tray } = context
    const password = readHarnessPassword()
    const state = await driver.getAppState()
    const profile = state.main?.currentProfile ?? runtime.fail('No active profile')
    const profileAccounts = Object.entries(state.main?.accounts ?? {}).filter(
      ([, account]) => account.profileId === profile
    )
    const addressBook = state.main?.addressBook?.[profile] ?? {}
    const excluded =
      profileAccounts.find(
        ([, account]) => !account.signer && /vitalik/i.test(`${account.name} ${account.ensName}`)
      ) ?? runtime.fail('The harness profile has no vitalik.eth watch account to leave out')
    const chosen = profileAccounts.filter(([id]) => id !== excluded[0])
    if (!chosen.some(([, account]) => isHot(account)) || Object.keys(addressBook).length === 0) {
      runtime.fail('Move to phone needs a hot account and an address book entry in the harness profile')
    }

    await driver.clearPanelAndOverlays()
    await tray.getByRole('button', { name: 'Main menu' }).click()
    await tray.getByRole('dialog', { name: 'Main menu' }).getByRole('button', { name: 'Settings' }).click()
    const settings = tray.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Move to phone', exact: true }).click()
    const screen = tray.getByRole('dialog', { name: 'Move to phone' })
    const passwordField = screen.getByLabel('Newframe password', { exact: true })
    await passwordField.waitFor()
    await waitForAnimations(tray)
    await runtime.screenshot(tray, '10a-move-to-phone-password.png')

    const toggles = screen.locator('[aria-label^="Move "]')
    const labels = await toggles.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label') ?? '')
    )
    if (labels.length !== profileAccounts.length) {
      runtime.fail(`Move to phone lists ${labels.length} accounts, the profile has ${profileAccounts.length}`)
    }
    const excludedToggle = labels.findIndex((label) => /vitalik/i.test(label))
    if (excludedToggle < 0) {
      runtime.fail(`No vitalik.eth toggle among ${labels.join(', ')}`)
    }
    await toggles.nth(excludedToggle).click()
    await screen
      .getByText(`${chosen.length} account${chosen.length === 1 ? '' : 's'}, `, { exact: false })
      .waitFor()
    await waitForAnimations(tray)
    await runtime.screenshot(tray, '10b-move-to-phone-accounts-chosen.png')

    await passwordField.fill('wrong harness password')
    await screen.getByRole('button', { name: 'Show QR code', exact: true }).click()
    await screen.getByText('Wrong Newframe password.', { exact: true }).waitFor({ timeout: 15_000 })
    await runtime.screenshot(tray, '10c-move-to-phone-wrong-password.png')

    await passwordField.fill(password)
    await screen.getByRole('button', { name: 'Show QR code', exact: true }).click()
    const canvas = screen.getByLabel('Move to phone code', { exact: true })
    await canvas.waitFor({ timeout: 30_000 })
    await runtime.screenshot(tray, '10d-move-to-phone-code.png')

    // Read the code the way a phone does: decode the pixels on screen, frame after frame.
    const receiver = createPhoneExportReceiver()
    const fragments = new URDecoder()
    const frames = new Set<string>()
    const started = Date.now()
    let envelope = ''
    let reads = 0
    while (!envelope) {
      if (Date.now() - started > 60_000) {
        runtime.fail(`Move to phone code did not complete after ${frames.size} frames`)
      }
      const image = await canvas.evaluate((element: HTMLCanvasElement) => {
        const pixels = element.getContext('2d')?.getImageData(0, 0, element.width, element.height)
        if (!pixels) {
          return null
        }
        let binary = ''
        for (let offset = 0; offset < pixels.data.length; offset += 0x8000) {
          binary += String.fromCharCode(...pixels.data.subarray(offset, offset + 0x8000))
        }
        return { width: pixels.width, height: pixels.height, data: btoa(binary) }
      })
      reads += 1
      let frame: string
      try {
        frame = image ? decodeQR({ ...image, data: Buffer.from(image.data, 'base64') }) : ''
      } catch {
        continue
      }
      if (!frame || frames.has(frame)) {
        continue
      }
      frames.add(frame)
      fragments.receivePart(frame)
      const result = receiver.receive(frame)
      if (result.complete) {
        envelope = result.data
      }
    }
    const fragmentCount = Number(/^ur:bytes\/\d+-(\d+)\//i.exec([...frames][0])?.[1] ?? 1)
    const compressedBytes = fragments.isSuccess() ? fragments.resultUR().cbor.length : 0

    await tray.evaluate(() => window.dispatchEvent(new Event('blur')))
    await screen.getByText('Code hidden while this window is in the background.', { exact: true }).waitFor()
    if (await canvas.isVisible()) {
      runtime.fail('The Move to phone code stayed visible after the window lost focus')
    }
    await runtime.screenshot(tray, '10e-move-to-phone-hidden.png')
    await tray.evaluate(() => window.dispatchEvent(new Event('focus')))
    await canvas.waitFor()

    const parsedEnvelope = JSON.parse(envelope) as {
      version: number
      lock: { kdf: { algorithm: string; N: number; r: number; p: number } }
    }
    const readable = [
      ...chosen.flatMap(([, account]) => [account.name ?? '', account.address.toLowerCase().slice(2)]),
      ...Object.entries(addressBook).flatMap(([address, name]) => [name, address.slice(2)])
    ].filter((value) => value.length >= 4)
    const leaked = readable.filter((value) =>
      [envelope, ...frames].some((text) => text.toLowerCase().includes(value.toLowerCase()))
    )
    if (leaked.length) {
      runtime.fail(`The code carries readable account data: ${leaked.join(', ')}`)
    }
    if (extraFields(parsedEnvelope, allowedFields.envelope).length) {
      runtime.fail(
        `The envelope has fields outside the allowed list: ${Object.keys(parsedEnvelope).join(', ')}`
      )
    }

    const wrong = await openPhoneExport(envelope, 'wrong harness password', nodeScrypt).then(
      () => 'opened',
      () => 'refused'
    )
    if (wrong !== 'refused') {
      runtime.fail('The Move to phone code opened with a wrong password')
    }

    const payload = await openPhoneExport(envelope, password, nodeScrypt)
    const fieldProblems = [
      ...extraFields(payload, allowedFields.payload),
      ...payload.accounts.flatMap((account) => extraFields(account, allowedFields.account))
    ]
    if (fieldProblems.length || Object.values(payload.addressBook).some((name) => typeof name !== 'string')) {
      runtime.fail(`The decoded payload has fields outside the allowed list: ${fieldProblems.join(', ')}`)
    }
    const expectedAccounts = chosen
      .map(([, account]) => `${account.address.toLowerCase()} ${account.name}`)
      .sort()
    const decodedAccounts = payload.accounts
      .map((account) => `${account.address.toLowerCase()} ${account.name}`)
      .sort()
    if (JSON.stringify(expectedAccounts) !== JSON.stringify(decodedAccounts)) {
      runtime.fail(`Decoded accounts differ: ${decodedAccounts.join('; ')} != ${expectedAccounts.join('; ')}`)
    }
    if (JSON.stringify(payload.addressBook) !== JSON.stringify(addressBook)) {
      runtime.fail('The decoded address book differs from the desktop address book')
    }
    let rederived = 0
    let airgapRederived = 0
    for (const account of payload.accounts) {
      const desktop = chosen.find(
        ([, candidate]) => candidate.address.toLowerCase() === account.address.toLowerCase()
      )
      const signs = Boolean(desktop && isHot(desktop[1]))
      if (signs !== (account.type === 'hot')) {
        runtime.fail(
          `${account.name} crossed as ${account.type}, the desktop ${signs ? 'holds' : 'does not hold'} its key`
        )
      }
      if (account.type === 'hot') {
        if (new Wallet(account.privateKey).address !== getAddress(account.address)) {
          runtime.fail(`The key for ${account.name} does not derive its address`)
        }
        rederived += 1
      }
      if (desktop?.[1].lastSignerType?.toLowerCase() === 'airgap') {
        if (account.type !== 'airgap') {
          runtime.fail(`${account.name} crossed as ${account.type}, not as an AirGap account`)
        } else if (
          !airgapAddresses(account.publicKey, account.chainCode).includes(getAddress(account.address))
        ) {
          runtime.fail(`The AirGap public key for ${account.name} does not derive its address`)
        }
        airgapRederived += 1
      }
    }
    const harness = payload.accounts.find(
      (account) =>
        account.type === 'hot' &&
        account.privateKey === `0x${harnessAccountPrivateKey.replace(/^0x/, '').toLowerCase()}`
    )
    if (!harness) {
      runtime.fail('The harness account key did not cross')
    }
    if (airgapRederived === 0) {
      runtime.fail('No AirGap account crossed and re-derived its address; the harness profile has one')
    }

    await screen.getByRole('button', { name: 'Done', exact: true }).click()
    await screen.waitFor({ state: 'hidden' })
    await settings.getByRole('button', { name: 'Back' }).click()
    const menu = tray.getByRole('dialog', { name: 'Main menu' })
    await menu.getByRole('button', { name: 'Close menu' }).click()
    await menu.waitFor({ state: 'hidden' })
    await driver.clearPanelAndOverlays()

    runtime.evidence('moveToPhoneAccountsChosen', chosen.length)
    runtime.evidence('moveToPhoneAccountLeftOut', excluded[1].address)
    runtime.evidence('moveToPhoneAddressBookEntries', Object.keys(addressBook).length)
    runtime.evidence('moveToPhoneDecodedMatchesDesktop', true)
    runtime.evidence('moveToPhoneKeysRederived', rederived)
    runtime.evidence('moveToPhoneAirGapRederived', airgapRederived)
    runtime.evidence('moveToPhoneWrongPasswordOpens', false)
    runtime.evidence('moveToPhoneFieldsAllowed', true)
    runtime.evidence('moveToPhoneReadableValuesSearched', readable.length)
    runtime.evidence('moveToPhoneReadableValuesFound', 0)
    runtime.evidence('moveToPhoneFragments', fragmentCount)
    runtime.evidence('moveToPhoneDistinctFramesRead', frames.size)
    runtime.evidence('moveToPhoneCanvasReads', reads)
    runtime.evidence('moveToPhoneCompressedBytes', compressedBytes)
    runtime.evidence('moveToPhoneEnvelopeBytes', envelope.length)
    runtime.evidence('moveToPhoneSecondsToRead', Math.round((Date.now() - started) / 100) / 10)
    const { kdf } = parsedEnvelope.lock
    runtime.evidence('moveToPhoneEnvelopeVersion', parsedEnvelope.version)
    runtime.evidence('moveToPhoneKdf', `${kdf.algorithm} N=${kdf.N} r=${kdf.r} p=${kdf.p}`)
  }
}
