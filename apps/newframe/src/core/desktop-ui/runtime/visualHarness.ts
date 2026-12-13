/** The visual harness: a throwaway profile, its state readable by the harness, no Keychain or global shortcuts. */
export const isVisualHarness =
  process.env.NEWFRAME_VISUAL_HARNESS === 'true' && process.env.FRAME_PROFILE === 'dev'

/**
 * The visual harness runs on the developer's desktop and must never be seen, focused, or clicked, unless it is the
 * phone dev loop's (`NEWFRAME_HARNESS_VISIBLE=true`): there its windows are real windows a person uses.
 */
export const isHiddenHarness = isVisualHarness && process.env.NEWFRAME_HARNESS_VISIBLE !== 'true'

/** A fixed virtual display, so harness screenshots do not depend on the host's monitors. */
export const visualHarnessWorkArea = { x: 0, y: 0, width: 1440, height: 900 }
