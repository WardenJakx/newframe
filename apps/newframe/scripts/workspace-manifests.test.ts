import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'

type Manifest = {
  name?: string
  workspaces?: { packages: string[]; catalog: Record<string, string> }
} & Partial<Record<(typeof dependencyFields)[number], Record<string, string>>>

const dependencyFields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies'
] as const
const root = path.resolve(import.meta.dirname, '../../..')
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8')) as Manifest
const rootManifest = read('package.json')
const workspaces = (rootManifest.workspaces?.packages ?? []).flatMap((pattern) =>
  [...new Bun.Glob(`${pattern}/package.json`).scanSync({ cwd: root, onlyFiles: true })].map((file) => ({
    file,
    manifest: read(file)
  }))
)

it('uses the catalog for shared versions and workspace:* for internal packages', () => {
  const catalog = rootManifest.workspaces?.catalog ?? {}
  const internal = new Set(workspaces.map(({ manifest }) => manifest.name))
  const violations = [{ file: 'package.json', manifest: rootManifest }, ...workspaces].flatMap(
    ({ file, manifest }) =>
      dependencyFields.flatMap((field) =>
        Object.entries(manifest[field] ?? {}).flatMap(([name, version]) => {
          if (internal.has(name) && version !== 'workspace:*') {
            return [`${file} ${field}.${name}: use "workspace:*"`]
          }
          if (name in catalog && version !== 'catalog:') {
            return [`${file} ${field}.${name}: use "catalog:" (root workspaces.catalog owns the version)`]
          }
          return []
        })
      )
  )
  expect(workspaces.length).toBeGreaterThan(0)
  expect(violations).toEqual([])
})
