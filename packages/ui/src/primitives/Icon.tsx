import { icons, type IconName } from '../icons.ts'
import { cva } from '../styled-system/css/cva.js'
import type { RecipeVariantProps } from '../styled-system/types/recipe.js'
import { textColorVariants } from './Text.tsx'

export type { IconName }

const iconRecipe = cva({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 'none',
    lineHeight: 0,
    '& > svg': { display: 'block', width: '100%', height: '100%' }
  },
  variants: {
    visible: {
      true: {},
      false: { visibility: 'hidden' }
    },
    size: {
      fill: { width: '100%', height: '100%' },
      small: { width: 'icon-small', height: 'icon-small' },
      medium: { width: 'icon-medium', height: 'icon-medium' },
      large: { width: 'icon-large', height: 'icon-large' }
    },
    tone: {
      inherit: {},
      ...textColorVariants
    }
  },
  defaultVariants: { size: 'medium', tone: 'inherit', visible: true }
})

export type IconProps = RecipeVariantProps<typeof iconRecipe> & {
  name: IconName
}

export function Icon({ name, size, tone, visible }: IconProps) {
  const icon = icons[name]
  return (
    <span aria-hidden='true' className={iconRecipe({ size, tone, visible })}>
      <svg focusable='false' viewBox={icon.viewBox}>
        <path d={icon.path} fill='currentColor' />
      </svg>
    </span>
  )
}
