import { readFileSync } from 'node:fs'
import path from 'node:path'

const dependencyFields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies'
] as const
type Manifest = {
  name?: string
  workspaces?: { packages: string[]; catalog: Record<string, string> }
} & Partial<Record<(typeof dependencyFields)[number], Record<string, string>>>

const root = path.resolve(import.meta.dirname, '../../..')
const read = (file: string) => ({
  file,
  manifest: JSON.parse(readFileSync(path.join(root, file), 'utf8')) as Manifest
})
const rootManifest = read('package.json')
const { packages = [], catalog = {} } = rootManifest.manifest.workspaces ?? {}
const workspaces = packages.flatMap((pattern) =>
  [...new Bun.Glob(`${pattern}/package.json`).scanSync({ cwd: root })].map(read)
)
const internal = new Set(workspaces.map(({ manifest }) => manifest.name))

const violations = [rootManifest, ...workspaces].flatMap(({ file, manifest }) =>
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
if (violations.length > 0) {
  console.error(violations.join('\n'))
  process.exitCode = 1
}
