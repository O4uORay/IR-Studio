import { memo, type CSSProperties } from 'react'
import { IR_LOGO_06_PATH, IR_LOGO_06_VIEWBOX } from './brandLogo06'

interface BrandMark06Props {
  size?: number
  opticalSmall?: boolean
  className?: string
  style?: CSSProperties
  title?: string
}

/**
 * Exact sub-pixel vectorized Logo 06 (geometric IR with seated cat negative space).
 * Uses subtle stroke optical compensation when rendered at <= 26px so thin top ears stay crisp.
 */
export const BrandMark06 = memo(function BrandMark06({
  size = 20,
  opticalSmall,
  className,
  style,
  title = 'IR Studio'
}: BrandMark06Props) {
  const small = opticalSmall ?? size <= 26
  const height = Math.round(size * (108 / 120) * 10) / 10
  return (
    <svg
      viewBox={IR_LOGO_06_VIEWBOX}
      width={size}
      height={height}
      fill="none"
      className={className ? `gm-brand-06 ${className}` : 'gm-brand-06'}
      style={style}
      role="img"
      aria-label={title}
    >
      <path
        d={IR_LOGO_06_PATH}
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        stroke={small ? 'currentColor' : undefined}
        strokeWidth={small ? 2.1 : undefined}
        strokeLinejoin={small ? 'round' : undefined}
      />
    </svg>
  )
})
