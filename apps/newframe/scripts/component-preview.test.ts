import { expect, it } from 'bun:test'

import { fixtureViolations } from './component-preview.ts'

it('accepts typed fixtures with inline layout', () => {
  expect(
    fixtureViolations(`const props = { children: 'Review' } satisfies ComponentProps<typeof Button>
export default () => <div style={{ padding: 16 }}><Button {...props} /></div>`)
  ).toEqual([])
})

it.each([
  [`<Button appearance={'x' as never} />`],
  [`const props: any = {}`],
  [`const props = {} as any`],
  [`import { css } from '../../generated/styled-system/css'`]
])('rejects %s', (source) => {
  expect(fixtureViolations(source)).toHaveLength(1)
})
