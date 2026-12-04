import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

import { sourceChanges } from '../../../scripts/source-changes.ts'
import { appDir, rootDir } from '../core/config.ts'
import { ProcessService, expectSuccessfulExit } from '../core/process-service.ts'
import type { HarnessService } from '../core/service.ts'
import { createElectronProcessService } from './electron.ts'

// Build outputs must never trigger another build.
const ignoredDirectories = new Set([
  'node_modules',
  'compiled',
  'bundle',
  'dist',
  'dist-preview',
  'dist-release',
  'generated',
  'styled-system',
  'coverage',
  'build',
  '.cache'
])

/** The app's build, as `bun run dev` runs it. */
export const APP_BUILD = ['build:inputs', 'compile:main', 'bundle:renderer'] as const

/**
 * One build step of the app. With `NEWFRAME_HARNESS_BUILD_LOCK` set (the phone dev loop, which does not hold the
 * checkout's harness lock for its life) it takes that lock while it writes the build output.
 */
export function appBuildStep(script: (typeof APP_BUILD)[number]) {
  const lock = process.env.NEWFRAME_HARNESS_BUILD_LOCK
  const command = lock
    ? [path.join(rootDir, 'scripts/with-lock.sh'), lock, 'bun', 'run', script]
    : ['bun', 'run', script]
  return new ProcessService({
    name: script,
    command: command[0],
    args: command.slice(1),
    spawn: { cwd: appDir, stdio: 'inherit' }
  })
}

/**
 * Watches the app, the shared UI and the assets, and calls `changed` (debounced) when a source changes; build output
 * never counts. Returns the watchers to close.
 */
export function watchAppSources(changed: () => void, failed: (error: unknown) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return [appDir, path.join(rootDir, 'packages/ui'), path.join(rootDir, 'assets')].map((directory) => {
    const isSource = sourceChanges(directory, ignoredDirectories)
    const watcher = watch(directory, { recursive: true }, (_event, filename) => {
      if (!filename) {
        return
      }
      const parts = filename.split(path.sep)
      if (parts.some((part) => ignoredDirectories.has(part) || part.startsWith('.'))) {
        return
      }
      if (filename.endsWith('.tsbuildinfo') || !isSource(filename)) {
        return
      }
      if (timer) {
        clearTimeout(timer)
      }
      timer = setTimeout(changed, 250)
    })
    watcher.on('error', failed)
    return watcher
  })
}

export class DevelopmentAppService implements HarnessService<{ exited: Promise<number> }> {
  readonly name = 'Newframe development app'
  private readonly completion = Promise.withResolvers<number>()
  private watchers: FSWatcher[] = []
  private current?: ProcessService
  private rebuilding = false
  private pending = false
  private stopping = false
  private readonly onLaunch: () => void

  constructor(onLaunch: () => void) {
    this.onLaunch = onLaunch
  }

  private isStopping() {
    return this.stopping
  }

  private hasPendingBuild() {
    return this.pending
  }

  async start() {
    this.completion.promise.catch(() => undefined)
    this.watchers = watchAppSources(
      () => {
        this.pending = true
        void this.rebuild().catch((error: unknown) => this.completion.reject(error))
      },
      (error) => this.completion.reject(error)
    )
    this.pending = true
    await this.rebuild()
    return { exited: this.completion.promise }
  }

  private async rebuild() {
    if (this.rebuilding || this.stopping) {
      return
    }
    this.rebuilding = true
    try {
      while (this.hasPendingBuild() && !this.isStopping()) {
        this.pending = false
        const previous = this.current
        this.current = undefined
        await previous?.stop()
        if (this.isStopping()) {
          return
        }

        console.log('[dev] Building shared UI and app…')
        try {
          for (const script of APP_BUILD) {
            if (this.isStopping()) {
              return
            }
            const build = appBuildStep(script)
            this.current = build
            await expectSuccessfulExit(await build.start(), script)
          }
        } catch (error) {
          if (this.isStopping()) {
            return
          }
          console.error('[dev] Build failed. Fix the source and save to retry.', error)
          continue
        }
        if (this.isStopping() || this.hasPendingBuild()) {
          continue
        }

        const electron = createElectronProcessService()
        this.current = electron
        const handle = await electron.start()
        if (this.isStopping()) {
          await electron.stop()
          return
        }
        handle.exited.then(
          (code) => {
            if (this.current === electron && !this.stopping) {
              this.completion.resolve(code)
            }
          },
          (error: unknown) => {
            if (this.current === electron && !this.stopping) {
              this.completion.reject(error)
            }
          }
        )
        this.onLaunch()
        console.log('[dev] Watching app, shared UI, and assets. Save to rebuild and restart.')
      }
    } finally {
      this.rebuilding = false
    }
  }

  async stop() {
    this.stopping = true
    this.watchers.forEach((watcher) => watcher.close())
    await this.current?.stop()
    this.completion.resolve(0)
  }
}
