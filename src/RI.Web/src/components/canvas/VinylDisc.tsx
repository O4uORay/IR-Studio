import { useEffect, useState } from 'react'
import { AudioLines, Film } from 'lucide-react'

export interface VinylDiscProps {
  src?: string
  alt?: string
  playing: boolean
  kind?: 'audio' | 'video'
  size?: 'island' | 'inspector'
  className?: string
  onCoverError?: () => void
}

/**
 * Circular vinyl record cover with concentric grooves, center label, spindle hole,
 * restrained fallback art, and pause-in-place GPU rotation (zero angle jump on pause).
 */
export function VinylDisc({
  src,
  alt = '',
  playing,
  kind = 'audio',
  size = 'island',
  className = '',
  onCoverError
}: VinylDiscProps) {
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined)

  useEffect(() => {
    setFailedSrc(undefined)
  }, [src])

  const hasCover = Boolean(src) && src !== failedSrc
  const iconSize = size === 'inspector' ? 22 : 12

  return (
    <span
      className={
        `cs-vinyl-disc cs-vinyl-${size}` +
        (playing ? ' is-playing' : '') +
        (hasCover ? ' has-cover' : ' no-cover') +
        (className ? ` ${className}` : '')
      }
      data-vinyl-state={playing ? 'playing' : 'paused'}
    >
      <span className="cs-vinyl-rotor">
        <span className="cs-vinyl-grooves" aria-hidden="true" />
        <span className="cs-vinyl-label">
          {hasCover ? (
            <img
              src={src}
              alt={alt}
              draggable={false}
              onError={() => {
                setFailedSrc(src)
                onCoverError?.()
              }}
            />
          ) : (
            <span className="cs-vinyl-placeholder" aria-hidden="true">
              {kind === 'video' ? (
                <Film size={iconSize} strokeWidth={1.6} />
              ) : (
                <AudioLines size={iconSize} strokeWidth={1.6} />
              )}
            </span>
          )}
        </span>
        <span className="cs-vinyl-spindle" aria-hidden="true" />
      </span>
      <span className="cs-vinyl-sheen" aria-hidden="true" />
    </span>
  )
}
