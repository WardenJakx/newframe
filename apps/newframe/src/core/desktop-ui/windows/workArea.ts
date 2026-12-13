import { screen } from 'electron'

import { isHiddenHarness, visualHarnessWorkArea } from '../runtime/visualHarness.ts'

export function cursorWorkArea() {
  return isHiddenHarness
    ? visualHarnessWorkArea
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
}
