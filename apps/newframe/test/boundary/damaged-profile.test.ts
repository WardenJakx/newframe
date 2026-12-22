import { expect, it } from 'bun:test'
import { once } from 'node:events'

import { boot, desktop } from '../core/index.ts'

it('refuses to start on stored state it cannot read, says so, and opens nothing', async () => {
  const quit = once(desktop.app, 'quit-requested')
  await boot({ stored: { version: 11, state: { main: { accounts: 'gone' } } } })
  await quit
  expect(desktop.errorsShown).toHaveLength(1)
  expect(desktop.errorsShown[0].join()).toContain('A recovery copy was kept in config.json')
  expect(desktop.windows).toEqual([])
})
