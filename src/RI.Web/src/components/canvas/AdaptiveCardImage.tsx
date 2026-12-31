import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Asset, FocalPoint } from '../../types'
import { resolveGalleryCardHdEdge } from '../../utils/cardImageQuality'
import { galleryHdPreviewUrl, viewportThumbnailIdentity, thumbnailTier, thumbnailUrlForTier, type ViewportTier } from '../../utils/viewportThumbnails'
import { RetryThumbnail } from './RetryThumbnail'
import { toRawMediaUrl } from '../../utils/colorAndMedia'
import { persistVideoPoster, videoCardPosters } from '../../utils/videoCardPoster'

const rememberedVideoPosters = new Map<string, string>()
const VIDEO_POSTER_MEMORY_LIMIT = 256
export const MAX_INLINE_ANIMATED_GIF_BYTES = 20 * 1024 * 1024

export function isAnimatedGifAsset(asset: Pick<Asset, 'kind' | 'extension'>): boolean {
  return asset.kind === 'image' && asset.extension.toLowerCase() === '.gif'
}

export function resolveGifCardSource(
  asset: Pick<Asset, 'kind' | 'extension' | 'sizeBytes'>,
  baseUrl: string,
  hovered = false
): string | null {
  if (!isAnimatedGifAsset(asset)) return null
  const oversized = typeof asset.sizeBytes === 'number' && asset.sizeBytes > MAX_INLINE_ANIMATED_GIF_BYTES
  if (oversized && !hovered) return null
  return toRawMediaUrl(baseUrl) ?? baseUrl
}

function rememberVideoPoster(key: string, jpeg: string) {
  rememberedVideoPosters.delete(key)
  rememberedVideoPosters.set(key, jpeg)
  if (rememberedVideoPosters.size > VIDEO_POSTER_MEMORY_LIMIT) {
    const oldest = rememberedVideoPosters.keys().next().value
    if (oldest !== undefined) rememberedVideoPosters.delete(oldest)
  }
}

type ImageProps = {
  asset: Asset
  baseUrl: string
  cardWidth: number
  cardHeight: number
  mediaDims?: { w: number; h: number }
  focalPoint?: FocalPoint
  fitMode?: 'cover' | 'contain'
  viewportTier?: ViewportTier
  preserveAlpha?: boolean
  preferSharp?: boolean
  useBasePreview?: boolean
  fallback: ReactNode
}

export function useCardSource({asset,baseUrl,cardWidth,cardHeight,mediaDims,fitMode='cover',viewportTier,
  preserveAlpha=false,preferSharp=false,useBasePreview=false}:Omit<ImageProps,'fallback'>) {
  const dpr = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1)
  const isGif = isAnimatedGifAsset(asset) && baseUrl === asset.thumbUrl
  const isOversizedGif = isGif && asset.sizeBytes > MAX_INLINE_ANIMATED_GIF_BYTES
  const [oversizedGifHovered, setOversizedGifHovered] = useState(false)
  const gifAnimatedSrc = isGif ? resolveGifCardSource(asset, baseUrl, oversizedGifHovered) : null

  const imageCover = asset.kind === 'image' || asset.kind === 'video' || baseUrl !== asset.thumbUrl
  // Drawer reflow changes card geometry without usually changing the requested bitmap.
  // Keep only the mounted card's current choice and leave the HD policy geometry-aware.
  // Reuse the host's existing 420px library preview only if it covers
  // the physical pixels. Covers, transparency and the hero retain HD paths.
  const pixels=Math.max(cardWidth,cardHeight)
  const baseEnough=useBasePreview && asset.kind==='image' && baseUrl===asset.thumbUrl &&
    pixels*dpr<=380 && /[?&]thumb=420(?:&|$)/.test(baseUrl)
  const edge = preferSharp && imageCover ? 800 : thumbnailTier(imageCover && !baseEnough ? pixels : 0, dpr)
  const sourceBytes = baseUrl === asset.thumbUrl ? asset.sizeBytes : undefined
  const thumbSrc = useMemo(() => thumbnailUrlForTier(baseUrl, edge, sourceBytes), [baseUrl, edge, sourceBytes])
  const identityKey = useMemo(() => asset.id + ':' + viewportThumbnailIdentity(baseUrl), [asset.id, baseUrl])
  const [baseReadyIdentity, setBaseReadyIdentity] = useState<string>()
  const [hdPromotedIdentity, setHdPromotedIdentity] = useState<string>()

  const effectiveSource = mediaDims && (!asset.width || !asset.height)
    ? { width: asset.width || mediaDims.w, height: asset.height || mediaDims.h, sizeBytes: asset.sizeBytes }
    : asset

  // Oversized / ultra-tall cards (e.g. 1x10 vertical strips or large multi-column spans) silently
  // upgrade to an HD tier AFTER the fast 640/800 first frame renders, and stay promoted while mounted
  // so slight overscan scrolling never downgrades a sharp frame back to a blurry 800px thumbnail.
  // Never replace animated GIFs with static JPEG HD previews.
  // Gallery cache entries are JPEG. Keep the fast first frame, then let the
  // wall request the host's alpha-preserving preview at the same bounded size.
  const alphaEdge = preserveAlpha && asset.kind === 'image' && /^\.(png|webp)$/i.test(asset.extension)
    && baseUrl.startsWith('https://ir-media.local/asset?') && edge ? edge : null
  const hdEdge = asset.kind === 'image' && !isGif && baseUrl === asset.thumbUrl
    ? alphaEdge ?? resolveGalleryCardHdEdge(effectiveSource, cardWidth, cardHeight, dpr, fitMode)
    : null
  const isBaseReady = baseReadyIdentity === identityKey
  const isHdPromoted = hdPromotedIdentity === identityKey

  useEffect(() => {
    if (hdEdge === null || !isBaseReady || isHdPromoted) return
    if (alphaEdge !== null) {
      // Don't queue full decodes for cards passing through the pool in a fling.
      const timer = window.setTimeout(() => setHdPromotedIdentity(identityKey), 260)
      return () => window.clearTimeout(timer)
    }
    if (viewportTier === 'visible') setHdPromotedIdentity(identityKey)
  }, [alphaEdge, hdEdge, isBaseReady, viewportTier, isHdPromoted, identityKey])

  const shouldUseHd = hdEdge !== null && isBaseReady && (viewportTier === 'visible' || isHdPromoted)
  const activeHdEdge = shouldUseHd ? hdEdge : null
  const src = useMemo(() => gifAnimatedSrc ?? (activeHdEdge
    ? galleryHdPreviewUrl(baseUrl, activeHdEdge, asset.sizeBytes)
    : thumbSrc), [gifAnimatedSrc, activeHdEdge, baseUrl, asset.sizeBytes, thumbSrc])

  const markReady=hdEdge!==null ? ()=>setBaseReadyIdentity(prev=>prev===identityKey?prev:identityKey) : undefined
  return {identityKey,thumbSrc,src,markReady,gifAnimatedSrc,isOversizedGif,setOversizedGifHovered}
}

export function AdaptiveCardImage(props:ImageProps) {
  const {asset,baseUrl,focalPoint,fitMode='cover',viewportTier,fallback}=props
  const {identityKey,thumbSrc,src,markReady,gifAnimatedSrc,isOversizedGif,setOversizedGifHovered}=useCardSource(props)
  const [failedIdentity, setFailedIdentity] = useState<string>()
  const raw = asset.kind === 'video' && failedIdentity === identityKey ? toRawMediaUrl(asset.thumbUrl || baseUrl) : undefined
  const node = <RetryThumbnail
    identityKey={identityKey}
    src={src}
    alt={asset.name}
    draggable={false}
    data-gif-animated={gifAnimatedSrc ? '1' : undefined}
    viewportTier={viewportTier}
    onReady={markReady}
    onUnavailable={asset.kind === 'video' ? () => setFailedIdentity(identityKey) : undefined}
    fallback={raw ? <VideoCardPoster key={identityKey} cacheKey={identityKey} assetId={asset.id} thumbnail={thumbSrc} source={raw} fallback={fallback} fit={fitMode} /> : fallback}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: fitMode, display: 'block',
      objectPosition: fitMode === 'cover' && focalPoint ? `${focalPoint.x.toFixed(1)}% ${focalPoint.y.toFixed(1)}%` : undefined }} />

  if (isOversizedGif) {
    return (
      <span
        style={{ position: 'absolute', inset: 0, display: 'block' }}
        onMouseEnter={() => setOversizedGifHovered(true)}
        onMouseLeave={() => setOversizedGifHovered(false)}
      >
        {node}
      </span>
    )
  }
  return node
}

function VideoCardPoster({ cacheKey, source, assetId, thumbnail, fallback, fit }: {
  cacheKey: string; source: string; assetId: number; thumbnail: string; fallback: ReactNode; fit: 'cover' | 'contain'
}) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [poster, setPoster] = useState<string | undefined>(() => rememberedVideoPosters.get(cacheKey))
  useEffect(() => {
    const element = anchor.current
    if (!element || poster) return
    let release: (() => void) | undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) release ??= videoCardPosters.request(source, jpeg => {
        rememberVideoPoster(cacheKey, jpeg)
        setPoster(jpeg)
        void persistVideoPoster(assetId, thumbnail, jpeg)
      })
      else { release?.(); release = undefined }
    }, { root: element.closest('.cs-canvas-scroll, .cs-wall-root') })
    observer.observe(element)
    return () => { observer.disconnect(); release?.() }
  }, [cacheKey, poster, source, assetId, thumbnail])
  return <span ref={anchor} className="cs-video-fallback-poster">
    {poster ? <img alt="" draggable={false} src={poster} style={{ objectFit: fit }} /> : fallback}
  </span>
}
