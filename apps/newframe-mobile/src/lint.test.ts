import { afterAll, expect, it } from 'bun:test'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// The phone's lint rules, proven on code that breaks them. The fixtures are kept as .txt so the normal lint and
// typecheck skip them. The test lints them in a temporary copy of the repository's layout outside the source tree,
// with the repository's own config and plugin, so a crashed run leaves nothing for `bun run lint` to find.
const root = path.resolve(import.meta.dirname, '../../..')
const fixtures = path.join(import.meta.dirname, 'lint-fixtures')
const scratch = await mkdtemp(path.join(tmpdir(), 'newframe-mobile-lint-'))

afterAll(() => rm(scratch, { recursive: true, force: true }))

type Override = { files: string[] }
type Config = { jsPlugins: string[]; options: Record<string, unknown>; overrides: Override[] }

it('refuses literal design values, imports outside the app, the Keychain outside src/keys, and barrel files', async () => {
  const config = JSON.parse(await readFile(path.join(root, '.oxlintrc.json'), 'utf8')) as Config
  // The phone's rules only; type-aware rules need the whole project and are not what this proves.
  config.options.typeAware = false
  config.jsPlugins = config.jsPlugins.map((plugin) => path.join(root, plugin))
  config.overrides = config.overrides.filter((override) =>
    override.files.some((files) => files.startsWith('apps/newframe-mobile/'))
  )
  await writeFile(path.join(scratch, '.oxlintrc.json'), JSON.stringify(config))
  const run = path.join(scratch, 'apps/newframe-mobile/src/lint-run')
  await mkdir(run, { recursive: true })
  for (const file of await readdir(fixtures)) {
    await cp(path.join(fixtures, file), path.join(run, file.replace(/\.txt$/, '')))
  }
  const lint = Bun.spawn([path.join(root, 'node_modules/.bin/oxlint'), 'apps/newframe-mobile/src/lint-run'], {
    cwd: scratch,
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
