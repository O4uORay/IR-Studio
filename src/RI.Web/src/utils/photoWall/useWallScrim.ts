import { useLayoutEffect, type RefObject, type CSSProperties } from 'react'
import { clamp, DEFAULT_CONFIG } from './config.ts'

export type WallBackground = { image?: string; color?: string; video?: string; dark: boolean }

// Apply the wall preference to the existing wallpaper, never the media pool.
// Removing this attribute restores the gallery's independent theme and blur.
export function useWallScrim({image, video}: WallBackground, root: RefObject<HTMLElement | null>, blurred = false, stageDimStrength = DEFAULT_CONFIG.stageDimStrength) {
  const hasWallpaper = !!(image || video)
  useLayoutEffect(() => {
    if (!hasWallpaper) return
    const layer = root.current?.closest('.cs-shell')?.querySelector('.cs-custom-bg-layer.active')
    if (!layer) return
    layer.setAttribute('data-wall-soften', String(blurred))
    return () => layer.removeAttribute('data-wall-soften')
  }, [root, hasWallpaper, blurred])
  const dim = Number.isFinite(stageDimStrength) ? clamp(stageDimStrength, 0, 1) : DEFAULT_CONFIG.stageDimStrength
  return {
    '--pw-perspective': DEFAULT_CONFIG.perspective + 'px',
    '--pw-stage-dim': dim
  } as CSSProperties
}
