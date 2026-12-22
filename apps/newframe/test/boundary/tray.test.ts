import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { pathToFileURL } from 'node:url'

import { HOT, startCore } from '../core/index.ts'

const lattice = { deviceName: 'Lattice', tag: 'tag', privKey: 'fa'.repeat(32), paired: false }
const core = await startCore({
  stored: {
    version: 11,
    state: { main: { lattice: { device: lattice }, portfolioApiKey: 'zk_secret_api_key' } }
  }
})
afterAll(() => core.stop())
await core.addHotAccount()

const status = { type: 'security.status' } as const
const unauthorized = { ok: false, error: 'unauthorized' }

describe('which windows are ours', () => {
  it('refuses a window that is not one of our trays', async () => {
    const stranger = core.stranger()
    stranger.contents.navigate(core.desktop.trayUrl('tray'))
    expect(await stranger.query(status)).toEqual(unauthorized as never)
    expect(await stranger.command({ type: 'app.quit' })).toEqual(unauthorized as never)
    expect(await stranger.connect()).toEqual(unauthorized)
    expect(stranger.contents.sent).toEqual([])
  })

  it.each([
    ['a web page', 'https://evil.example/tray.html'],
    ['another local file', pathToFileURL('/tmp/tray.html').href],
    ["the side tray's page", core.desktop.trayUrl('side-tray')],
    ['its own page with a query', `${core.desktop.trayUrl('tray')}?x=1`],
    ['the development server', 'http://localhost:1234/tray/index.dev.html'],
    ['nothing', '']
  ])('refuses a tray that has navigated to %s', async (_where, url) => {
    const { contents } = core.tray
    const home = contents.mainFrame.url
    contents.navigate(url)
    expect(await core.tray.query(status)).toEqual(unauthorized as never)
    expect(await core.tray.connect()).toEqual(unauthorized)
    contents.navigate(home)
    expect(await core.tray.query(status)).toMatchObject({ ok: true })
  })

  it('refuses a frame inside a tray, even one showing our page', async () => {
    const { contents } = core.tray
    const child = { url: contents.mainFrame.url, parent: contents.mainFrame }
    const lookalike = { url: contents.mainFrame.url, parent: null }
    for (const frame of [child, lookalike]) {
      expect(await core.desktop.invoke(contents, 'newframe:execute-query', status, frame)).toEqual(
        unauthorized
      )
    }
  })

  it('refuses a tray that has been destroyed', async () => {
    const sideTray = await core.openSideTray()
    core.desktop.windows.find(({ webContents }) => webContents === sideTray.contents)?.destroy()
    expect(await sideTray.command({ type: 'side-tray.close' })).toEqual(unauthorized as never)
  })
})

it('only the main tray may use the camera, and nothing may use the microphone', async () => {
  const { contents } = core.tray
  const sideTray = await core.openSideTray()
  const stranger = core.stranger()
  stranger.contents.navigate(contents.mainFrame.url)
  const { mayUse } = core.desktop
  expect(mayUse(contents, 'video')).toEqual([true, true])
  for (const answers of [
    mayUse(contents, 'audio'),
    mayUse(contents, 'video', { isMainFrame: false }),
    mayUse(contents, 'video', { url: 'https://evil.example/' }),
    mayUse(sideTray.contents, 'video'),
    mayUse(stranger.contents, 'video')
  ]) {
    expect(answers).toEqual([false, false])
  }
  core.desktop.windows.find(({ webContents }) => webContents === sideTray.contents)?.destroy()
})

describe('what a tray is told', () => {
  let sideTray: Awaited<ReturnType<typeof core.openSideTray>>
  beforeAll(async () => {
    sideTray = await core.openSideTray()
  })

  it('never includes a secret', () => {
    for (const { contents } of [core.tray, sideTray]) {
      const sent = JSON.stringify(contents.sent)
      expect(sent).toContain(HOT.address)
      expect(sent).not.toContain(HOT.privateKey)
      expect(sent).not.toContain(lattice.privKey)
      expect(sent).not.toContain('zk_secret_api_key')
    }
    expect(core.tray.state().portfolioApiKeyConfigured).toBe(true)
  })

  it('gives a side tray only what sending and trading need', () => {
    expect(Object.keys(sideTray.state()).sort()).toEqual([
      'accountOrder',
      'accounts',
      'activity',
      'addressNames',
      'assetRates',
      'balances',
      'chains',
      'chainsMeta',
      'currentAccount',
      'operations',
      'orders',
      'runtime',
      'tokens'
    ])
    expect(Object.keys(sideTray.state().accounts[HOT.address]).sort()).toEqual([
      'accountType',
      'address',
      'id',
      'lastSignerType',
      'name'
    ])
  })

  it('shows a tray only the operations it started, and only the active profile', async () => {
    await core.tray.command({ type: 'profile.create', operationId: 'mine', name: 'Other' })
    await core.tray.until(({ operations }) => operations.mine)
    expect(sideTray.state().operations).toEqual({})

    const other = core.tray.state().profiles.find(({ name }) => name === 'Other')
    await core.tray.command({ type: 'profile.select', operationId: 'select', profileId: other?.id })
    await core.tray.until(({ currentProfile }) => currentProfile === other?.id)
    expect(core.tray.state().accounts).toEqual({})
    await sideTray.until(({ accounts }) => Object.keys(accounts).length === 0)
  })
})
