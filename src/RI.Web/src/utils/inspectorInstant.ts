import type { Asset, AssetDetail } from '../types.ts'
import { getVerifiedThumbnail } from './cardImageLoading.ts'
import { toRawMediaUrl } from './colorAndMedia.ts'
import { viewportThumbnailIdentity, viewportThumbnailUrl } from './viewportThumbnails.ts'

// Bounded in-memory LRU of the exact decoded URL (including session virtual-host ir-thumbnails-*.invalid hits)
// most recently painted on a gallery card, keyed by canonical thumbnail identity.
const renderedCardThumbs = new Map<string, string>()
const RENDERED_THUMB_LIMIT = 512

export function rememberRenderedCardThumb(sourceUrl: string, renderedUrl: string): void {
  if (!sourceUrl || !renderedUrl) return
  const key = viewportThumbnailIdentity(sourceUrl)
  renderedCardThumbs.delete(key)
  renderedCardThumbs.set(key, renderedUrl)
  if (renderedCardThumbs.size > RENDERED_THUMB_LIMIT) {
    const oldest = renderedCardThumbs.keys().next().value
    if (oldest !== undefined) renderedCardThumbs.delete(oldest)
  }
}

export function getRenderedCardThumb(sourceUrl?: string): string | undefined {
  if (!sourceUrl) return undefined
  return renderedCardThumbs.get(viewportThumbnailIdentity(sourceUrl))
}

export function clearRenderedCardThumb(sourceUrl: string): void {
  renderedCardThumbs.delete(viewportThumbnailIdentity(sourceUrl))
}

export function matchesDetailRevision(asset: Asset, cached?: AssetDetail): cached is AssetDetail {
  return !!cached && cached.path === asset.path && cached.id === asset.id &&
    cached.modifiedAt === asset.modifiedAt && cached.sizeBytes === asset.sizeBytes
}

/**
 * Synchronously derive an immediate AssetDetail from a gallery Asset so InspectorDrawer
 * updates on the exact same render frame as the click without waiting for host IPC.
 */
export function assetToImmediateDetail(asset: Asset, cached?: AssetDetail): AssetDetail {
  if (matchesDetailRevision(asset, cached)) {
    return {
      ...cached,
      ...asset,
      createdAt: asset.createdAt ?? cached.createdAt,
      captureSortAt: asset.captureSortAt ?? cached.captureSortAt,
      exifTakenAt: asset.exifTakenAt ?? cached.exifTakenAt,
      takenAt: asset.takenAt ?? cached.takenAt,
      width: asset.width ?? cached.width,
      height: asset.height ?? cached.height,
      hasAi: cached.comfyAnalysis === undefined ? asset.hasAi || cached.hasAi : cached.hasAi,
      thumbUrl: asset.thumbUrl ?? cached.thumbUrl,
      previewUrl: cached.previewUrl ?? asset.thumbUrl
    }
  }
  return {
    ...asset,
    previewUrl: asset.thumbUrl,
    tags: [],
    parseStatus: asset.hasAi ? 'pending' : undefined
  }
}

/**
 * Resolve the fastest already-decoded thumbnail URL for InspectorDrawer's 0ms first frame.
 * Prefers the exact session URL already painted on the gallery card (including virtual-host
 * ir-thumbnails-*.invalid direct hits), then verified host caches, then canonical 640/800 URL.
 */
export function resolveInspectorInstantThumb(detail: AssetDetail, dpr = 1): string | undefined {
  const base = detail.thumbUrl ?? detail.previewUrl
  if (!base) return undefined

  const painted = getRenderedCardThumb(base)
  if (painted) return painted

  if (!base.startsWith('https://ir-media.local/')) return base

  const safeDpr = dpr || 1
  const candidate800 = viewportThumbnailUrl(base, 800, 1, detail.sizeBytes)
  const verified800 = getVerifiedThumbnail(candidate800)
  if (verified800) return verified800

  const candidate640 = viewportThumbnailUrl(base, 420, 1, detail.sizeBytes)
  const verified640 = getVerifiedThumbnail(candidate640)
  if (verified640) return verified640

  return viewportThumbnailUrl(base, 360, safeDpr, detail.sizeBytes)
}

/**
 * Resolve the background high-resolution preview URL for InspectorDrawer.
 * Uses the host's LRU-cached HD downscaled stream (1440px max edge) for local media so
 * massive raw images never stall decoding, while keeping crisp 4x retina clarity in the drawer.
 */
export function resolveInspectorHdPreview(detail: AssetDetail): string | undefined {
  const base = detail.previewUrl ?? detail.thumbUrl
  if (!base) return undefined
  if (!base.startsWith('https://ir-media.local/asset?')) {
    return toRawMediaUrl(base) ?? base
  }
  try {
    const url = new URL(base)
    // The first card projection and the later getAsset reply use different
    // URLs for the same file. Preserve a matching thumbnail's revision.
    if(!url.searchParams.has('v') && detail.thumbUrl?.startsWith('https://ir-media.local/asset?')){
      const thumb = new URL(detail.thumbUrl)
      const version = thumb.searchParams.get('v')
      if(version && thumb.searchParams.get('path')===url.searchParams.get('path'))url.searchParams.set('v',version)
    }
    url.searchParams.delete('thumb')
    url.searchParams.delete('cached')
    url.searchParams.delete('retry')
    url.searchParams.delete('tv')
    url.searchParams.delete('rid')
    url.searchParams.delete('priority')
    url.searchParams.set('hd', '1440')
    return url.href
  } catch {
    return toRawMediaUrl(base) ?? base
  }
}
