// The dev loop's desktop, as `bun run dev` keeps it: every source change rebuilds the app and launches it again, on
// the same profile, unlocked, while the phone, the services and the camera bridge stay up.
import type { FSWatcher } from 'node:fs'

import { expectSuccessfulExit } from '../newframe/core/process-service.ts'
import type { HarnessService } from '../newframe/core/service.ts'
import { APP_BUILD, appBuildStep, watchAppSources } from '../newframe/services/development-app.ts'
import { unlockStage } from '../newframe/visual/stages/unlock.ts'
import type { MobileContext } from './types.ts'

export class DesktopWatch implements HarnessService<void> {
  readonly name = 'desktop dev app watch'
  private watchers: FSWatcher[] = []
  private building = false
  private pending = false
  private readonly context: MobileContext
  private readonly log: (message: string) => void

  constructor(context: MobileContext, log: (message: string) => void) {
    this.context = context
    this.log = log
  }

  start() {
    this.watchers = watchAppSources(
      () => void this.reload(),
      (error) => this.log(`watching the desktop sources failed: ${String(error)}`)
    )
    return Promise.resolve()
  }

  /** Rebuilds and relaunches; a change while it builds builds once more after. A failed build leaves the app as it was. */
  private async reload() {
    this.pending = true
    if (this.building) {
      return
    }
    this.building = true
    try {
      while (this.pending) {
        this.pending = false
        this.log('desktop source changed: rebuilding')
        try {
          for (const script of APP_BUILD) {
            await expectSuccessfulExit(await appBuildStep(script).start(), script)
          }
        } catch (error) {
          this.log(`desktop build failed; fix the source and save to retry (${String(error)})`)
          continue
        }
        await this.context.relaunch()
        await unlockStage.run(this.context)
        this.log('desktop dev app reloaded')
      }
    } finally {
      this.building = false
    }
  }

  stop() {
    this.watchers.forEach((watcher) => watcher.close())
    return Promise.resolve()
  }
}
