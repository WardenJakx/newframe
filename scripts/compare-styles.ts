import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Usage: bun scripts/compare-styles.ts <git-ref>
// Diffs the generated CSS of every style build at <git-ref> against the working tree.
// Both trees build with the working tree's Panda and node_modules, so dependency bumps do not show.
const ref = process.argv[2]
if (!ref) {
  console.error('Usage: bun scripts/compare-styles.ts <git-ref>')
  process.exit(2)
}

const repositoryRoot = path.resolve(import.meta.dirname, '..')
const builds = ['packages/ui', 'apps/newframe', 'apps/newframe-extension']
const temporary = await mkdtemp(path.join(tmpdir(), 'newframe-styles-'))
const refRoot = path.join(temporary, 'ref')

async function run(command: string[], cwd: string, allowedCodes = [0]) {
  const child = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ])
  if (!allowedCodes.includes(code)) {
    throw new Error(`${command.join(' ')} failed in ${cwd}\n${stdout}${stderr}`)
  }
  return { code, output: stdout }
}

async function generate(root: string, label: string) {
  for (const build of builds) {
    const panda = path.join(repositoryRoot, build, 'node_modules/@pandacss/dev/bin.js')
    const outfile = path.join(temporary, label, `${build}.css`)
    await run(['node', panda, 'cssgen', '--silent', '-o', outfile], path.join(root, build))
  }
}

try {
  await mkdir(refRoot)
  await run(['git', 'archive', '-o', `${refRoot}.tar`, ref], repositoryRoot)
  await run(['tar', '-xf', `${refRoot}.tar`, '-C', refRoot], repositoryRoot)
  for (const directory of ['.', ...builds]) {
    await symlink(
      path.join(repositoryRoot, directory, 'node_modules'),
      path.join(refRoot, directory, 'node_modules')
    )
  }
  await generate(refRoot, 'before')
  await generate(repositoryRoot, 'after')
  const diff = await run(['git', 'diff', '--no-index', '--no-color', 'before', 'after'], temporary, [0, 1])
  console.log(diff.code === 0 ? `Generated CSS is identical to ${ref}.` : diff.output)
  process.exitCode = diff.code
} finally {
  await rm(temporary, { recursive: true, force: true })
}
