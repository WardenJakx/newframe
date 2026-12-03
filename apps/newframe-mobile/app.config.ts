import type { ExpoConfig } from 'expo/config'

// Harness builds read launch arguments and carry the scan seam, so they never share the real app's identity:
// another bundle id, another name, and so another Keychain.
const harness = process.env.EXPO_PUBLIC_NEWFRAME_HARNESS === '1'

const fonts = ['Ubuntu/Ubuntu-Regular', 'Ubuntu/Ubuntu-Medium', 'FiraCode/FiraCode-Medium'].map(
  (font) => `../../packages/ui/src/assets/fonts/${font}.ttf`
)

const config: ExpoConfig = {
  name: 'Newframe',
  slug: 'newframe-mobile',
  scheme: harness ? 'newframe-harness' : 'newframe',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  ios: {
    bundleIdentifier: harness ? 'sh.newframe.mobile.harness' : 'sh.newframe.mobile',
    appleTeamId: 'ZTPJ98SJ2Z',
    supportsTablet: false,
    infoPlist: {
      CFBundleDisplayName: harness ? 'Newframe Harness' : 'Newframe',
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

export default config
