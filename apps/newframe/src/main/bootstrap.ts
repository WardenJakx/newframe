import path from 'node:path'

import { app } from 'electron'

import { prepareDevelopmentProfile } from '../core/desktop-ui/runtime/developmentProfile.ts'
import { isHiddenHarness, isVisualHarness } from '../core/desktop-ui/runtime/visualHarness.ts'

process.env.BUNDLE_LOCATION =
  process.env.BUNDLE_LOCATION || path.resolve(import.meta.dirname, '../../..', 'bundle')

const appName = 'Newframe'
const devAppName = 'Newframe dev'
const isDevApp =
  process.env.FRAME_PROFILE === 'dev' ||
  Boolean((process as NodeJS.Process & { defaultApp?: boolean }).defaultApp)
const profileAppName = isDevApp ? devAppName : appName

app.setName(profileAppName)

if (isVisualHarness) {
  // The harness owns a throwaway profile copy and stays out of the Keychain; a hidden one also out of the Dock and
  // app switcher.
  const profileDirectory = process.env.NEWFRAME_HARNESS_PROFILE_DIR
  if (!profileDirectory || !path.isAbsolute(profileDirectory)) {
    throw new Error('Visual harness requires an absolute NEWFRAME_HARNESS_PROFILE_DIR')
  }
  app.setPath('userData', profileDirectory)
  if (isHiddenHarness && process.platform === 'darwin') {
    app.setActivationPolicy('prohibited')
  }
  app.commandLine.appendSwitch('use-mock-keychain')
} else if (isDevApp) {
  const repositoryCheckoutDirectory = path.resolve(import.meta.dirname, '../../../../..')
  const profileDirectory = await prepareDevelopmentProfile(
    app.getPath('appData'),
    repositoryCheckoutDirectory
  )
  app.setPath('userData', profileDirectory)
} else {
  app.setPath('userData', path.join(app.getPath('appData'), profileAppName))
}

await import('../app/main/index.ts')
