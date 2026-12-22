import { defineConfig } from '@pandacss/dev'

import { newframePreset } from '../../packages/ui/panda.preset.ts'

export default defineConfig({
  include: ['./src/**/*.tsx'],
  globalCss: {
    'body.suspend *': { animationPlayState: 'paused !important' }
  },
  jsxFramework: 'react',
  jsxStyleProps: 'none',
  outdir: 'generated/styled-system',
  outExtension: 'js',
  presets: ['@pandacss/preset-base', newframePreset],
  preflight: false,
  strictTokens: false,
  theme: {}
})
