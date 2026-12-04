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
  private stopping = false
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
    this.noticeCrash()
    return Promise.resolve()
  }

  /** The desktop app closing on its own (a crash) is said, and the next edit launches it again. */
  private noticeCrash() {
    const app = this.context.app
    app.once('close', () => {
      if (!this.building && !this.stopping && this.context.app === app) {
        this.log('the desktop dev app closed on its own; fix the source and save to launch it again')
      }
    })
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
        try {
          await this.context.relaunch()
          this.noticeCrash()
          await unlockStage.run(this.context)
          this.log('desktop dev app reloaded')
        } catch (error) {
          // A build that compiles can still fail to start: the loop stays up, and the next edit tries again.
          this.log(`the desktop dev app did not start; fix the source and save to retry (${String(error)})`)
        }
      }
    } finally {
      this.building = false
    }
  }

  stop() {
    this.stopping = true
    this.watchers.forEach((watcher) => watcher.close())
    return Promise.resolve()
  }
}
