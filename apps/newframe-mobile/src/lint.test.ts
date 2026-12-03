import { afterAll, expect, it } from 'bun:test'
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import path from 'node:path'

// The phone's lint rules, proven on code that breaks them. The fixtures are kept as .txt so the normal lint and
// typecheck skip them; the test copies them into src/ (where the phone's rules apply) and runs oxlint there.
const root = path.resolve(import.meta.dirname, '../../..')
const fixtures = path.join(import.meta.dirname, 'lint-fixtures')
const run = path.join(import.meta.dirname, 'lint-run')

afterAll(() => rm(run, { recursive: true, force: true }))

it('refuses literal design values, imports outside the app, the Keychain outside src/keys, and barrel files', async () => {
  await rm(run, { recursive: true, force: true })
  await mkdir(run, { recursive: true })
  for (const file of await readdir(fixtures)) {
    await cp(path.join(fixtures, file), path.join(run, file.replace(/\.txt$/, '')))
  }
  const lint = Bun.spawn(['bunx', 'oxlint', path.relative(root, run)], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe'
  })
  const output = await new Response(lint.stdout).text()
  expect(await lint.exited).toBe(1)
  const found = (pattern: RegExp) => output.split('\n').filter((line) => pattern.test(line)).length
  // Literals, local values, arithmetic, conditionals, casts, non-style props, StyleSheet.flatten, aliased create, .ts files.
  expect(found(/mobile-style-tokens/)).toBe(18)
  expect(found(/plain\.ts.*mobile-style-tokens/)).toBe(2)
  expect(found(/mobile-import-boundary/)).toBe(6)
  expect(found(/react-native-keychain' import is restricted/)).toBe(1)
  expect(found(/no-barrel-file/)).toBe(1)
}, 60_000)
