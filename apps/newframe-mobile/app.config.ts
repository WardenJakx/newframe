import type { ExpoConfig } from 'expo/config'
import { withAppDelegate, type ConfigPlugin } from 'expo/config-plugins'

// Harness builds read launch arguments and carry the scan seam, so they never share the real app's identity:
// another bundle id, another Keychain, and a name and icon no one takes for the real app on a home screen.
const harness = process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1'

const fonts = ['Ubuntu/Ubuntu-Regular', 'Ubuntu/Ubuntu-Medium', 'FiraCode/FiraCode-Medium'].map(
  (font) => `../../packages/ui/src/assets/fonts/${font}.ttf`
)

/**
 * Nothing the app keeps leaves the phone: the folder expo-sqlite keeps its database in (Documents/SQLite) is excluded
 * from iCloud and computer backups before anything opens it.
 */
const BACKUP_EXCLUSION = `
    let databases = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    var folder = databases.appendingPathComponent("SQLite", isDirectory: true)
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var noBackup = URLResourceValues()
    noBackup.isExcludedFromBackup = true
    try? folder.setResourceValues(noBackup)
`
const withDatabaseOutOfBackups: ConfigPlugin = (expo) =>
  withAppDelegate(expo, (delegate) => {
    const anchor = '    return super.application(application, didFinishLaunchingWithOptions: launchOptions)'
    if (!delegate.modResults.contents.includes(anchor)) {
      throw new Error('AppDelegate changed: the database could not be kept out of backups')
    }
    if (!delegate.modResults.contents.includes('isExcludedFromBackup')) {
      delegate.modResults.contents = delegate.modResults.contents.replace(
        anchor,
        `${BACKUP_EXCLUSION}${anchor}`
      )
    }
    return delegate
  })

const config: ExpoConfig = {
  name: 'Newframe',
  slug: 'newframe-mobile',
  scheme: harness ? 'newframe-harness' : 'newframe',
  version: '0.1.0',
  orientation: 'portrait',
  // The real app wears the desktop app's icon, which scripts/build.ts lays on its own background.
  icon: harness ? './assets/harness-icon.png' : './build/app-icon.png',
  userInterfaceStyle: 'dark',
  ios: {
    bundleIdentifier: harness ? 'sh.newframe.mobile.harness' : 'sh.newframe.mobile',
    appleTeamId: 'ZTPJ98SJ2Z',
    supportsTablet: false,
    infoPlist: {
      CFBundleDisplayName: harness ? 'NF Test' : 'Newframe',
      NSFaceIDUsageDescription: 'Face ID confirms every payment and unlocks your keys.'
    }
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    ['expo-camera', { cameraPermission: 'Newframe scans payment codes and the code your computer shows.' }],
    ['expo-font', { fonts }]
  ]
}

export default withDatabaseOutOfBackups(config)
