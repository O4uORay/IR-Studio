import { DEFAULT_CONFIG } from './photoWall/config.ts'
import { computeLayoutMetrics, projectSlot } from './photoWall/projection.ts'

type SourceImage = { width?: number; height?: number; sizeBytes?: number }
type Fit = 'cover' | 'contain'
export function projectedWallScale(dx: number, dy: number, viewportWidth: number, viewportHeight: number) {
  const metrics = computeLayoutMetrics(viewportWidth, viewportHeight)
  const { scale, z, raster } = projectSlot({ col: dx / metrics.spacingX, row: dy / metrics.spacingY,
    camX: 0, camY: 0, aspectRatio: 1, metrics, config: DEFAULT_CONFIG })
  // This helper takes a nominal card size, before the native raster layout.
  return raster * scale * DEFAULT_CONFIG.perspective / (DEFAULT_CONFIG.perspective - z)
}

const HD_TIERS = [1024, 1440, 2048, 3072, 3840]
const THUMB_EDGE = 420
export const GALLERY_HD_TRIGGER_EDGE = 720
export const GALLERY_HD_TRIGGER_CSS_EDGE = 560
export const GALLERY_HD_TIERS = [1280, 1600, 2048, 2560] as const

export function chooseCardImageQuality(asset: SourceImage, width: number, height: number, dpr: number, fit: Fit, allowOriginal = true) {
  if (width <= 0 || height <= 0) return null
  const naturalW = asset.width ?? 0
  const naturalH = asset.height ?? 0
  const longEdge = Math.max(naturalW, naturalH)
  let needed = Math.max(width, height) * dpr
  if (naturalW > 0 && naturalH > 0) {
    const fitScale = fit === 'cover' ? Math.max(width / naturalW, height / naturalH)
      : Math.min(width / naturalW, height / naturalH)
    needed = Math.min(longEdge, longEdge * fitScale * dpr)
  }
  if (needed <= THUMB_EDGE) return null
  if (allowOriginal && (asset.sizeBytes ?? Infinity) <= 10 * 1024 * 1024 && (longEdge === 0 || longEdge <= 4096)) return 'raw'
  return HD_TIERS.find(edge => edge >= needed) ?? HD_TIERS[HD_TIERS.length - 1]
}

/**
 * Determine whether a masonry gallery card (e.g. 1x10 tall vertical strips or large multi-column spans)
 * exceeds the standard 640/800 fast thumbnail budget and should silently upgrade to a sharper HD tier.
 * Normal-sized cards (<560px CSS edge and <=720px physical demand) return null to preserve 640/800
 * virtual-host direct streaming untouched.
 */
export function resolveGalleryCardHdEdge(
  asset: SourceImage,
  cardWidth: number,
  cardHeight: number,
  dpr = 1,
  fit: Fit = 'cover'
): number | null {
  if (cardWidth <= 0 || cardHeight <= 0) return null
  const safeDpr = Math.max(1, dpr || 1)
  const cssLong = Math.max(cardWidth, cardHeight)
  const cssShort = Math.max(1, Math.min(cardWidth, cardHeight))
  const naturalW = asset.width ?? 0
  const naturalH = asset.height ?? 0
  const longEdge = Math.max(naturalW, naturalH)

  // If the original image itself is <= 800px on its long edge, the 800px thumbnail is already sufficient.
  if (longEdge > 0 && longEdge <= 800) return null

  const renderLong = cssLong * safeDpr
  let needed = renderLong
  if (naturalW > 0 && naturalH > 0) {
    const fitScale = fit === 'cover'
      ? Math.max(cardWidth / naturalW, cardHeight / naturalH)
      : Math.min(cardWidth / naturalW, cardHeight / naturalH)
    needed = Math.min(longEdge, longEdge * fitScale * safeDpr)
  }

  // Keep all ordinary gallery cards on fast 640/800 virtual-host direct thumbnails.
  if (needed <= GALLERY_HD_TRIGGER_EDGE && cssLong < GALLERY_HD_TRIGGER_CSS_EDGE) {
    return null
  }

  // Request a crisp supersampled HD tier so 1x10 tall cards (e.g. 200x700 displaying 1555x2200)
  // render visibly sharp instead of upscaling lossy 640/800 thumbnails.
  const missingDims = naturalW <= 0 || naturalH <= 0
  const elongated = cssLong / cssShort >= 2.2
  const oversample = missingDims && elongated ? 1.6 : 1.45
  const minFloor = missingDims ? 1600 : 1280
  let desired = Math.max(needed * oversample, minFloor)
  if (longEdge > 0) {
    desired = Math.min(longEdge, Math.max(desired, Math.min(longEdge, needed)))
  }

  return GALLERY_HD_TIERS.find(edge => edge >= desired) ?? GALLERY_HD_TIERS[GALLERY_HD_TIERS.length - 1]
}
