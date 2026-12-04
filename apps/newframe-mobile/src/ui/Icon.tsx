import Svg, { Path } from 'react-native-svg'

import { iconPaths, type IconName } from './iconPaths.ts'
import { border, color, size } from './theme.ts'

type Tone =
  | 'text-primary'
  | 'text-inverse'
  | 'text-muted'
  | 'action-primary'
  | 'status-warning'
  | 'status-special'

export function Icon({
  name,
  tone = 'text-primary',
  small = false
}: {
  name: IconName
  tone?: Tone
  small?: boolean
}) {
  return (
    <Svg
      width={small ? size.check : size.icon}
      height={small ? size.check : size.icon}
      viewBox='0 0 24 24'
      fill='none'
    >
      <Path
        d={iconPaths[name]}
        stroke={color[tone]}
        strokeWidth={border.strong}
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </Svg>
  )
}
