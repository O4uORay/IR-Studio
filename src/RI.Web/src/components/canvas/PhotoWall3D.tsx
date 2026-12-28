import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AudioLines, ChevronDown, Crosshair, FileImage, Film, FolderOpen, Grid3X3,
  Heart, Image as ImageIcon, Maximize2, PanelRight, Pause, Play, Repeat,
  SkipBack, SkipForward, Sparkles, Volume2, VolumeX, X
} from 'lucide-react'
import type { Section } from '../../App'
import type { Asset, CardSizeOverride, FolderNode } from '../../types'
import { formatBytes } from '../../utils/formatBytes'
import { formatDuration, toRawMediaUrl, toVideoPlaybackUrl } from '../../utils/colorAndMedia'
import { projectedWallScale } from '../../utils/cardImageQuality'
import { AdaptiveCardImage } from './AdaptiveCardImage'
import { isStationaryMediaPress } from '../../utils/mediaClick'
import { useMediaClickDelay, useMediaSurfaceClick } from '../../hooks/useMediaSurfaceClick'

const CELL_W = 314
const CELL_H = 318
// Only audio/video cards reserve the existing playback controls and gap.
const wallControlSpace = (asset: Asset) => asset.kind === 'audio' || asset.kind === 'video' ? 30 : 0
const MAX_VIRTUAL_POOL = 42
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

function getWallCardDims(
  asset: Asset,
  cardSizes: Record<string, CardSizeOverride>,
  mediaDims: Record<string, { w: number; h: number }>
): { w: number; h: number } {
  const idStr = String(asset.id)
  const saved = cardSizes[idStr]
  const dimFallback = mediaDims[idStr]
  const realW = asset.width || dimFallback?.w
  const realH = asset.height || dimFallback?.h
  // Respect true aspect ratio across landscape, portrait & widescreen media (clamping only extreme strips)
  const naturalAspect = realW && realH ? clamp(realW / realH, 0.45, 2.25) : undefined

  let defaultW: number
  let defaultMediaH: number

  if (asset.kind === 'video') {
    const aspect = naturalAspect ?? 16 / 9
    // Videos default noticeably larger than standard photos
    const area = 316 * 204
    defaultW = clamp(Math.round(Math.sqrt(area * aspect)), 220, 396)
    defaultMediaH = clamp(Math.round(defaultW / aspect), 148, 310)
  } else if (asset.kind === 'audio') {
    // Audio cards default larger than standard photos
    defaultW = 264
    defaultMediaH = 244
  } else {
    const aspect = naturalAspect ?? 1.25
    const baseArea = 218 * 194
    defaultW = clamp(Math.round(Math.sqrt(baseArea * aspect)), 148, 320)
    defaultMediaH = clamp(Math.round(defaultW / aspect), 124, 300)
  }

  const w = typeof saved?.customWidth === 'number' && saved.customWidth >= 120
    ? clamp(Math.round(saved.customWidth), 140, 560)
    : defaultW
  const mediaH = typeof saved?.customHeight === 'number' && saved.customHeight >= 90
    ? clamp(Math.round(saved.customHeight), 100, 520)
    : typeof saved?.heightRatio === 'number'
      ? clamp(Math.round(w * saved.heightRatio), 100, 520)
      : defaultMediaH

  return { w, h: mediaH + wallControlSpace(asset) }
}

function seededUnit(id: number, salt: number): number {
  const n = Math.imul((id + 17) ^ (salt * 0x9e3779b1), 2654435761) >>> 0
  return n / 4294967296
}

type WallNode = {
  asset: Asset
  worldX: number
  worldY: number
  baseRotZ: number
}

export function PhotoWall3D({
  assets,
  breadcrumb,
  sections,
  folders,
  activeSection,
  activeFolderId,
  cardSizes = {},
  mediaDims = {},
  onUpdateCardSize,
  onSelectSection,
  onSelectFolder,
  onExitWall,
  onToggleFavorite,
  onInspectAsset,
  onOpenViewer,
  onRevealAsset,
  onSetBackground
}: {
  assets: Asset[]
  breadcrumb: string
  sections: readonly { key: Section; label: string }[]
  folders: FolderNode[]
  activeSection: Section
  activeFolderId?: number
  cardSizes?: Record<string, CardSizeOverride>
  mediaDims?: Record<string, { w: number; h: number }>
  onUpdateCardSize?: (assetId: number, patch: CardSizeOverride | null) => void
  onSelectSection: (s: Section) => void
  onSelectFolder: (id: number) => void
  onExitWall: () => void
  onToggleFavorite: (asset: Asset) => void
  onInspectAsset: (asset: Asset) => void
  onOpenViewer: (asset: Asset) => void
  onRevealAsset: (asset: Asset) => void
  onSetBackground: (asset: Asset) => void
}) {
  useUiLocale()

  const rootRef = useRef<HTMLDivElement>(null)
  const cardElsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const audioRef = useRef<HTMLAudioElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const [viewport, setViewport] = useState({ w: 1200, h: 760 })
  const [dragging, setDragging] = useState(false)
  const [catMenuOpen, setCatMenuOpen] = useState(false)
  const [spotlightPath, setSpotlightPath] = useState<string | null>(null)
  const spotlightBackdrop = useBackdropDismissal(() => setSpotlightPath(null))
  const [cachedSpotlight, setCachedSpotlight] = useState<Asset | null>(null)
  const [scrubState, setScrubState] = useState<{ path: string; ratio: number } | null>(null)
  const [qualityOrigin, setQualityOrigin] = useState({ x: 0, y: 0 })
  const cameraWasMoving = useRef(false)

  // Real local media playback state synced across inline cards, Spotlight, and Floating Media Dock
  const [playingPath, setPlayingPath] = useState<string | null>(null)
  const [cachedPlayingAsset, setCachedPlayingAsset] = useState<Asset | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [loopMode, setLoopMode] = useState(false)
  const [muted, setMuted] = useState(false)
  const seekingRef = useRef(false)
  const pendingSeekRef = useRef<{ path: string; ratio: number } | null>(null)
  const [poolOrigin, setPoolOrigin] = useState({ x: 0, y: 0 })
  const [liveWallResize, setLiveWallResize] = useState<{ assetId: number; w: number; h: number } | null>(null)
  const wallResizeRef = useRef<{
    active: boolean
    mode: 'right' | 'bottom' | 'corner'
    pointerId: number
    assetId: number
    startX: number
    startY: number
    startW: number
    startH: number
    visualScale: number
    lastW: number
    lastH: number
    controls: number
  }>({
    active: false, mode: 'corner', pointerId: -1, assetId: 0,
    startX: 0, startY: 0, startW: 220, startH: 220, visualScale: 1, lastW: 220, lastH: 220, controls: 0
  })
  const onUpdateCardSizeRef = useRef(onUpdateCardSize)
  onUpdateCardSizeRef.current = onUpdateCardSize

  const camRef = useRef({
    x: 0, y: 0, targetX: 0, targetY: 0, vx: 0, vy: 0, lastPoolX: 0, lastPoolY: 0
  })

  const dragRef = useRef({
    active: false, moved: false, pointerId: -1, startX: 0, startY: 0, lastX: 0, lastY: 0
  })

  const spotlightPathRef = useRef<string | null>(null)
  spotlightPathRef.current = spotlightPath

  const hoverTiltRef = useRef<{
    path: string | null
    targetRx: number
    targetRy: number
    targetRz: number
    currRx: number
    currRy: number
    currRz: number
  }>({ path: null, targetRx: 0, targetRy: 0, targetRz: 0, currRx: 0, currRy: 0, currRz: 0 })

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const update = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setViewport({ w: el.clientWidth, h: el.clientHeight })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const worldNodes = useMemo<WallNode[]>(() => {
    if (!assets.length) return []
    const cols = Math.max(4, Math.ceil(Math.sqrt(assets.length * 1.4)))
    const rows = Math.ceil(assets.length / cols)
    const halfW = ((cols - 1) * CELL_W) / 2
    const halfH = ((rows - 1) * CELL_H) / 2
    return assets.map((asset, i) => {
      const col = i % cols
      const row = Math.floor(i / cols)
      const stagger = row % 2 === 1 ? CELL_W * 0.24 : 0
      const jitterX = (seededUnit(asset.id, 1) * 2 - 1) * 14
      const jitterY = (seededUnit(asset.id, 2) * 2 - 1) * 14
      const baseRotZ = (seededUnit(asset.id, 3) * 2 - 1) * 6
      return {
        asset,
        worldX: col * CELL_W - halfW + stagger + jitterX,
        worldY: row * CELL_H - halfH + jitterY,
        baseRotZ
      }
    })
  }, [assets])

  const worldBounds = useMemo(() => {
    if (!worldNodes.length) return { minX: 0, maxX: 0, minY: 0, maxY: 0 }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const n of worldNodes) {
      if (n.worldX < minX) minX = n.worldX
      if (n.worldX > maxX) maxX = n.worldX
      if (n.worldY < minY) minY = n.worldY
      if (n.worldY > maxY) maxY = n.worldY
    }
    return { minX: minX - 80, maxX: maxX + 80, minY: minY - 80, maxY: maxY + 80 }
  }, [worldNodes])

  const boundsRef = useRef(worldBounds)
  boundsRef.current = worldBounds

  useEffect(() => {
    camRef.current = { x: 0, y: 0, targetX: 0, targetY: 0, vx: 0, vy: 0, lastPoolX: 0, lastPoolY: 0 }
    setPoolOrigin({ x: 0, y: 0 })
    setQualityOrigin({ x: 0, y: 0 })
    setSpotlightPath(null)
  }, [activeSection, activeFolderId])

  // Cleanup real audio/video streams cleanly on unmount
  useEffect(() => () => {
    audioRef.current?.pause()
    videoRef.current?.pause()
  }, [])

  // Viewport virtual pool strictly capped at 42 cards closest to camera
  const visiblePool = useMemo(() => {
    const padX = viewport.w * 0.72 + CELL_W
    const padY = viewport.h * 0.78 + CELL_H
    const inView = worldNodes.filter(
      n => Math.abs(n.worldX - poolOrigin.x) <= padX && Math.abs(n.worldY - poolOrigin.y) <= padY
    )
    if (inView.length <= MAX_VIRTUAL_POOL) return inView
    return inView
      .map(n => ({ n, d: Math.hypot(n.worldX - poolOrigin.x, n.worldY - poolOrigin.y) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_VIRTUAL_POOL)
      .map(x => x.n)
  }, [worldNodes, poolOrigin, viewport])

  const poolRef = useRef(visiblePool)
  poolRef.current = visiblePool

  const mediaNodes = useMemo(
    () => worldNodes.filter(n => n.asset.kind === 'audio' || n.asset.kind === 'video'),
    [worldNodes]
  )

  const playingAsset = useMemo(
    () => (playingPath ? assets.find(a => a.path === playingPath) ?? null : null),
    [assets, playingPath]
  )

  useEffect(() => {
    if (playingAsset) setCachedPlayingAsset(playingAsset)
  }, [playingAsset])

  const playingRawUrl = useMemo(
    () => playingAsset?.kind === 'video' ? toVideoPlaybackUrl(playingAsset.thumbUrl) : toRawMediaUrl(playingAsset?.thumbUrl),
    [playingAsset]
  )

  // Drive real HTMLAudioElement / HTMLVideoElement playback state
  useEffect(() => {
    const mediaEl = playingAsset?.kind === 'audio' ? audioRef.current : playingAsset?.kind === 'video' ? videoRef.current : null
    if (!mediaEl) return
    mediaEl.muted = muted
    mediaEl.loop = loopMode
    if (isPlaying) {
      void mediaEl.play().catch(() => { /* ignore codec/autoplay block */ })
    } else {
      mediaEl.pause()
    }
  }, [playingAsset, playingRawUrl, isPlaying, muted, loopMode])

  const panToNode = (node: WallNode) => {
    camRef.current.targetX = node.worldX
    camRef.current.targetY = node.worldY
    camRef.current.vx = 0
    camRef.current.vy = 0
  }

  const togglePlayAsset = (node: WallNode, seekRatio?: number) => {
    const { asset } = node
    if (playingPath === asset.path) {
      if (typeof seekRatio === 'number') {
        seekToRatio(seekRatio)
        setIsPlaying(true)
        return
      }
      setIsPlaying(p => !p)
      return
    }
    audioRef.current?.pause()
    videoRef.current?.pause()
    pendingSeekRef.current = typeof seekRatio === 'number' ? { path: asset.path, ratio: seekRatio } : null
    setPlayingPath(asset.path)
    setCurrentTime(0)
    setDuration(0)
    setMuted(false)
    setIsPlaying(true)
  }

  const skipMedia = (delta: -1 | 1, fromPath?: string) => {
    if (!mediaNodes.length) return
    const refPath = fromPath ?? playingPath ?? spotlightPath
    const idx = mediaNodes.findIndex(n => n.asset.path === refPath)
    const nextIdx = idx < 0 ? 0 : (idx + delta + mediaNodes.length) % mediaNodes.length
    const target = mediaNodes[nextIdx]
    audioRef.current?.pause()
    videoRef.current?.pause()
    setPlayingPath(target.asset.path)
    setCurrentTime(0)
    setDuration(0)
    setMuted(false)
    setIsPlaying(true)
    panToNode(target)
    if (spotlightPath) setSpotlightPath(target.asset.path)
  }

  const stopAndCloseDock = () => {
    audioRef.current?.pause()
    videoRef.current?.pause()
    setIsPlaying(false)
    setPlayingPath(null)
    setCurrentTime(0)
    setDuration(0)
  }

  const seekToRatio = (ratio: number) => {
    const mediaEl = playingAsset?.kind === 'audio' ? audioRef.current : playingAsset?.kind === 'video' ? videoRef.current : null
    if (mediaEl && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) {
      const targetTime = clamp(ratio, 0, 1) * mediaEl.duration
      mediaEl.currentTime = targetTime
      setCurrentTime(targetTime)
    }
  }

  const spotlightAsset = useMemo(
    () => (spotlightPath ? assets.find(a => a.path === spotlightPath) ?? null : null),
    [assets, spotlightPath]
  )
  useEffect(() => {
    if (spotlightAsset) setCachedSpotlight(spotlightAsset)
  }, [spotlightAsset])

  const playProgress = duration > 0 ? clamp(currentTime / duration, 0, 1) : 0

  // 60Hz/144Hz adaptive rAF Spherical 3D Depth Field Loop
  useEffect(() => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let rafId = 0

    const tick = () => {
      const c = camRef.current
      const b = boundsRef.current

      if (!dragRef.current.active) {
        c.targetX += c.vx
        c.targetY += c.vy
        c.vx *= 0.91
        c.vy *= 0.91
        if (Math.abs(c.vx) < 0.08) c.vx = 0
        if (Math.abs(c.vy) < 0.08) c.vy = 0
      }

      c.targetX = clamp(c.targetX, b.minX, b.maxX)
      c.targetY = clamp(c.targetY, b.minY, b.maxY)
      c.x += (c.targetX - c.x) * (reducedMotion ? 1 : 0.14)
      c.y += (c.targetY - c.y) * (reducedMotion ? 1 : 0.14)

      const moving = dragRef.current.active || Math.hypot(c.targetX - c.x, c.targetY - c.y) > 1.5
        || Math.hypot(c.vx, c.vy) > 0.2
      if (cameraWasMoving.current !== moving) {
        cameraWasMoving.current = moving
        if (!moving) setQualityOrigin({ x: c.x, y: c.y })
      }

      if (Math.hypot(c.x - c.lastPoolX, c.y - c.lastPoolY) > 120) {
        c.lastPoolX = c.x
        c.lastPoolY = c.y
        setPoolOrigin({ x: c.x, y: c.y })
      }

      const vpW = Math.max(480, rootRef.current?.clientWidth ?? 1200)
      const vpH = Math.max(360, rootRef.current?.clientHeight ?? 760)
      const spot = spotlightPathRef.current
      const hasSpot = Boolean(spot)
      const ht = hoverTiltRef.current

      ht.currRx += (ht.targetRx - ht.currRx) * 0.22
      ht.currRy += (ht.targetRy - ht.currRy) * 0.22
      ht.currRz += (ht.targetRz - ht.currRz) * 0.2

      for (const node of poolRef.current) {
        const el = cardElsRef.current.get(node.asset.path)
        if (!el) continue

        const dx = node.worldX - c.x
        const dy = node.worldY - c.y
        const nx = dx / (vpW * 0.46)
        const ny = dy / (vpH * 0.46)
        const dist = Math.hypot(nx, ny)

        const focusBell = Math.exp(-(dist * dist) * 1.55)
        let scale = 0.48 + focusBell * 0.98
        let rotY = reducedMotion ? 0 : clamp(-nx * 22, -24, 24)
        let rotX = reducedMotion ? 0 : clamp(ny * 22, -24, 24)
        let rotZ = reducedMotion ? 0 : node.baseRotZ
        let tz = reducedMotion ? 0 : (-280 + focusBell * 360)
        let opacity = clamp(0.36 + focusBell * 0.64, 0.36, 1)

        if (!hasSpot && !reducedMotion && ht.path === node.asset.path) {
          rotX = rotX * 0.45 + ht.currRx
          rotY = rotY * 0.45 + ht.currRy
          rotZ = ht.currRz
          scale *= 1.07
          tz += 42
          opacity = Math.min(1, opacity + 0.22)
        }

        if (hasSpot) {
          if (node.asset.path === spot) {
            opacity = 0
            scale = 0.9
          } else {
            tz -= 230
            scale *= 0.84
            opacity *= 0.34
          }
        }

        el.style.transform =
          `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, ${tz.toFixed(1)}px) ` +
          `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(${rotZ.toFixed(2)}deg) scale(${scale.toFixed(3)})`
        el.style.opacity = opacity.toFixed(3)
        el.style.zIndex = String(Math.max(1, Math.round(focusBell * 18)))
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [])

  // Window-level drag + wheel + keyboard roaming
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d.active || e.pointerId !== d.pointerId) return
      if ((e.buttons & 1) === 0 && d.moved) { finish(); return }
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) >= 6) {
        d.moved = true
        setDragging(true)
      }
      if (d.moved) {
        const dx = e.clientX - d.lastX
        const dy = e.clientY - d.lastY
        camRef.current.targetX -= dx * 1.15
        camRef.current.targetY -= dy * 1.15
        camRef.current.vx = -dx * 0.45
        camRef.current.vy = -dy * 0.45
      }
      d.lastX = e.clientX
      d.lastY = e.clientY
    }

    const finish = () => {
      if (!dragRef.current.active) return
      dragRef.current.active = false
      dragRef.current.pointerId = -1
      setDragging(false)
      window.setTimeout(() => { dragRef.current.moved = false }, 40)
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && spotlightPathRef.current) {
        e.stopPropagation()
        setSpotlightPath(null)
        return
      }
      if (spotlightPathRef.current) return
      const step = 180
      if (e.key === 'ArrowLeft') { e.preventDefault(); camRef.current.targetX -= step }
      else if (e.key === 'ArrowRight') { e.preventDefault(); camRef.current.targetX += step }
      else if (e.key === 'ArrowUp') { e.preventDefault(); camRef.current.targetY -= step }
      else if (e.key === 'ArrowDown') { e.preventDefault(); camRef.current.targetY += step }
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  // Free in-place resize handler for 3D PhotoWall cards (3D perspective-compensated & persisted to cardSizes)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const r = wallResizeRef.current
      if (!r.active || e.pointerId !== r.pointerId) return
      if ((e.buttons & 1) === 0) { finish(); return }
      const scale = Math.max(0.5, r.visualScale)
      const dx = (e.clientX - r.startX) / scale
      const dy = (e.clientY - r.startY) / scale
      const nextW = r.mode === 'bottom' ? r.startW : clamp(Math.round(r.startW + dx), 140, 560)
      const nextH = r.mode === 'right' ? r.startH : clamp(Math.round(r.startH + dy), 100 + r.controls, 520 + r.controls)
      r.lastW = nextW
      r.lastH = nextH
      setLiveWallResize({ assetId: r.assetId, w: nextW, h: nextH })
    }
    const finish = () => {
      const r = wallResizeRef.current
      if (!r.active) return
      r.active = false
      r.pointerId = -1
      setLiveWallResize(null)
      onUpdateCardSizeRef.current?.(r.assetId, {
        customWidth: r.lastW,
        customHeight: Math.max(90, r.lastH - r.controls),
        heightRatio: undefined
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
    }
  }, [])

  const handleWallResizeDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    asset: Asset,
    dims: { w: number; h: number },
    mode: 'right' | 'bottom' | 'corner'
  ) => {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0 || !e.isPrimary) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    // Freeze any active 3D hover tilt & cancel wall pan so resizing never fights camera movement
    hoverTiltRef.current.path = null
    hoverTiltRef.current.targetRx = 0
    hoverTiltRef.current.targetRy = 0
    hoverTiltRef.current.targetRz = 0
    dragRef.current.active = false
    dragRef.current.moved = false

    const cardEl = e.currentTarget.closest('.cs-wall-card')
    const cardRect = cardEl?.getBoundingClientRect()
    const visualScale = cardRect && cardRect.width > 0 && dims.w > 0
      ? clamp(cardRect.width / dims.w, 0.52, 1.85)
      : 1

    wallResizeRef.current = {
      active: true,
      mode,
      pointerId: e.pointerId,
      assetId: asset.id,
      startX: e.clientX,
      startY: e.clientY,
      startW: dims.w,
      startH: dims.h,
      visualScale,
      lastW: dims.w,
      lastH: dims.h,
      controls: wallControlSpace(asset)
    }
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || spotlightPath) return
    if ((e.target as HTMLElement).closest('button, [data-wall-resize], .cs-wall-scrub-zone, .cs-wall-hud-left, .cs-wall-hud-right, .cs-media-dock')) return
    setCatMenuOpen(false)
    dragRef.current = {
      active: true, moved: false, pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (spotlightPath) return
    camRef.current.targetX += (e.shiftKey ? e.deltaY : e.deltaX) * 0.85
    camRef.current.targetY += (e.shiftKey ? 0 : e.deltaY) * 0.85
  }

  const focusCard = (node: WallNode) => {
    if (dragRef.current.moved) return
    panToNode(node)
    setSpotlightPath(node.asset.path)
  }

  const activeSpot = spotlightAsset ?? cachedSpotlight
  const dockAsset = playingAsset ?? cachedPlayingAsset
  const dockOpen = Boolean(playingAsset)
  const wallClick = useMediaClickDelay(String(activeSection) + activeFolderId)
  const { cancel: cancelSpotlightClick, ...spotlightClick } = useMediaSurfaceClick<HTMLVideoElement>(activeSpot?.path, () => {
    const node = worldNodes.find(item => item.asset.path === activeSpot?.path)
    if (node) togglePlayAsset(node)
  })

  const updateSeekFromPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    seekToRatio((e.clientX - rect.left) / rect.width)
  }

  return (
    <div
      ref={rootRef}
      className={`cs-wall-root cs-view-enter ${dragging ? 'dragging' : ''}`}
      onPointerDown={handlePointerDown}
      onWheel={handleWheel}
      onClick={() => setCatMenuOpen(false)}
    >
      {/* Hidden Real Audio Element streaming local ir-media.local audio */}
      <audio
        crossOrigin="anonymous"
        ref={audioRef}
        src={playingAsset?.kind === 'audio' ? playingRawUrl : undefined}
        onLoadedMetadata={e => {
          const el = e.currentTarget
          const dur = el.duration || 0
          setDuration(dur)
          if (playingAsset && pendingSeekRef.current?.path === playingAsset.path && dur > 0) {
            el.currentTime = clamp(pendingSeekRef.current.ratio, 0, 1) * dur
            setCurrentTime(el.currentTime)
            pendingSeekRef.current = null
          }
        }}
        onTimeUpdate={e => { if (!seekingRef.current) setCurrentTime(e.currentTarget.currentTime) }}
        onEnded={() => { if (!loopMode) setIsPlaying(false) }}
      />

      {/* Top-Left Minimal Category Switcher Pill */}
      <div className="cs-wall-hud-left" onClick={e => e.stopPropagation()}>
        <button className="cs-wall-pill" onClick={() => setCatMenuOpen(v => !v)}>
          <span>{breadcrumb}</span>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }} className="cs-num">({assets.length})</span>
          <ChevronDown size={14} />
        </button>
        {catMenuOpen && (
          <div className="cs-dropdown cs-anim-pop" style={{ top: 40, left: 0, width: 204 }}>
            {sections.map(s => (
              <button
                key={s.key}
                className="cs-menu-item"
                style={{ color: activeSection === s.key && !activeFolderId ? 'var(--accent)' : undefined }}
                onClick={() => { onSelectSection(s.key); setCatMenuOpen(false) }}
              >
                {s.label}
              </button>
            ))}
            {folders.length > 0 && <span className="cs-menu-divider" />}
            {folders.map(f => (
              <button
                key={f.id}
                className="cs-menu-item"
                style={{ color: activeFolderId === f.id ? 'var(--accent)' : undefined }}
                onClick={() => { onSelectFolder(f.id); setCatMenuOpen(false) }}
              >
                <FolderOpen size={13} />{f.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Top-Right Compact Exit Button */}
      <div className="cs-wall-hud-right">
        <button className="cs-wall-pill" onClick={onExitWall}>
          <Grid3X3 size={14} />
          <span>{ui("返回瀑布流")}</span>
        </button>
      </div>

      {/* 3D Virtual Pool Stage */}
      <div className="cs-wall-stage">
        {visiblePool.map(node => {
          const { asset } = node
          const isMedia = asset.kind === 'audio' || asset.kind === 'video'
          const isCardPlaying = playingPath === asset.path && isPlaying
          const isCardActiveMedia = playingPath === asset.path
          const isScrubbing = scrubState?.path === asset.path
          const scrubRatio = isScrubbing ? scrubState.ratio : 0
          const baseDims = getWallCardDims(asset, cardSizes, mediaDims)
          const isWallResizing = liveWallResize?.assetId === asset.id
          const cardDims = isWallResizing ? { w: liveWallResize.w, h: liveWallResize.h } : baseDims
          const projection = projectedWallScale(node.worldX - qualityOrigin.x, node.worldY - qualityOrigin.y, viewport.w, viewport.h)
          const placeholder = asset.kind === 'video' ? <Film size={28} /> : asset.kind === 'audio' ? <AudioLines size={28} /> : <FileImage size={26} />

          return (
            <div
              key={asset.path}
              ref={el => {
                if (el) cardElsRef.current.set(asset.path, el)
                else cardElsRef.current.delete(asset.path)
              }}
              className={`cs-wall-card ${isMedia ? 'has-media-controls' : ''} ${asset.kind === 'video' ? 'is-video-wall-card' : asset.kind === 'audio' ? 'is-audio-wall-card' : ''} ${isCardPlaying ? 'is-playing' : ''} ${isScrubbing ? 'scrubbing' : ''} ${isWallResizing ? 'resizing-live' : ''}`}
              style={{
                width: cardDims.w,
                height: cardDims.h,
                marginLeft: -Math.round(cardDims.w / 2),
                marginTop: -Math.round(cardDims.h / 2)
              }}
              onMouseMove={e => {
                if (dragRef.current.active || wallResizeRef.current.active || spotlightPath) return
                const rect = e.currentTarget.getBoundingClientRect()
                const rx = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100)
                const ry = clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100)
                e.currentTarget.style.setProperty('--sheen-x', `${rx.toFixed(1)}%`)
                e.currentTarget.style.setProperty('--sheen-y', `${ry.toFixed(1)}%`)
                const nx = rx / 50 - 1
                const ny = ry / 50 - 1
                const ht = hoverTiltRef.current
                if (ht.path !== asset.path) {
                  ht.path = asset.path
                  ht.currRx = 0; ht.currRy = 0; ht.currRz = 0
                }
                ht.targetRy = nx * 12
                ht.targetRx = -ny * 12
                ht.targetRz = nx * ny * 2.5
              }}
              onMouseLeave={() => {
                if (scrubState?.path === asset.path) setScrubState(null)
                if (hoverTiltRef.current.path === asset.path) {
                  hoverTiltRef.current.targetRx = 0
                  hoverTiltRef.current.targetRy = 0
                  hoverTiltRef.current.targetRz = 0
                  hoverTiltRef.current.path = null
                }
              }}
              onClick={e => {
                e.stopPropagation()
                if (dragRef.current.moved || wallResizeRef.current.active) return
                // For audio & video cards, clicking media area toggles in-place playback instead of jumping away
                if (isMedia) {
                  if (asset.kind === 'video' && (!(e.target as HTMLElement).closest('.cs-wall-card-media') ||
                    !isStationaryMediaPress({ x: dragRef.current.startX, y: dragRef.current.startY }, e.clientX, e.clientY))) return
                  wallClick.schedule(e.detail, () => togglePlayAsset(node))
                  return
                }
                focusCard(node)
              }}
              onDoubleClick={e => {
                e.stopPropagation()
                wallClick.cancel()
                if (dragRef.current.moved) return
                focusCard(node)
              }}
            >
              <div className="cs-wall-card-media">
                {asset.kind === 'video' && isCardActiveMedia && !spotlightPath && playingRawUrl ? (
                  <video
                    crossOrigin="anonymous"
                    ref={videoRef}
                    src={playingRawUrl}
                    poster={asset.thumbUrl}
                    muted={muted}
                    loop={loopMode}
                    playsInline
                    onLoadedMetadata={e => {
                      const v = e.currentTarget
                      const dur = v.duration || 0
                      setDuration(dur)
                      if (pendingSeekRef.current?.path === asset.path && dur > 0) {
                        v.currentTime = clamp(pendingSeekRef.current.ratio, 0, 1) * dur
                        setCurrentTime(v.currentTime)
                        pendingSeekRef.current = null
                      }
                    }}
                    onTimeUpdate={e => { if (!seekingRef.current) setCurrentTime(e.currentTarget.currentTime) }}
                    onEnded={() => { if (!loopMode) setIsPlaying(false) }}
                  />
                ) : asset.thumbUrl ? (
                  <AdaptiveCardImage
                    asset={asset}
                    baseUrl={asset.thumbUrl}
                    cardWidth={cardDims.w * projection}
                    cardHeight={(cardDims.h - wallControlSpace(asset)) * projection}
                    fitMode="contain"
                    fallback={placeholder}
                  />
                ) : placeholder}
                <div className="cs-card-sheen" />

                {asset.kind === 'audio' && isCardPlaying && !isScrubbing && (
                  <div className="cs-eq-bars" aria-hidden="true"><i /><i /><i /><i /></div>
                )}

                {/* Dedicated clickable bottom seek & play hot zone inside 3D PhotoWall media cards (never jumps away) */}
                {isMedia && (
                  <div
                    className={`cs-wall-scrub-zone ${isScrubbing ? 'active' : ''}`}
                    onPointerDown={e => e.stopPropagation()}
                    onMouseMove={e => {
                      e.stopPropagation()
                      const r = e.currentTarget.getBoundingClientRect()
                      if (r.width > 0) {
                        setScrubState({ path: asset.path, ratio: clamp((e.clientX - r.left) / r.width, 0, 1) })
                      }
                    }}
                    onMouseLeave={() => { if (scrubState?.path === asset.path) setScrubState(null) }}
                    onClick={e => {
                      e.stopPropagation()
                      const r = e.currentTarget.getBoundingClientRect()
                      const ratio = r.width > 0 ? clamp((e.clientX - r.left) / r.width, 0, 1) : 0
                      togglePlayAsset(node, ratio)
                    }}
                  >
                    {isScrubbing && (
                      <span className="cs-scrub-timecode" style={{ left: `${clamp(scrubRatio * 100, 18, 82).toFixed(1)}%` }}>
                        {isCardActiveMedia && duration > 0
                          ? `${formatDuration(scrubRatio * duration)} / ${formatDuration(duration)}`
                          : `${Math.round(scrubRatio * 100)}%`}
                      </span>
                    )}
                    <div className="cs-video-scrub-track">
                      <div
                        className="cs-video-scrub-fill"
                        style={{ width: `${((isScrubbing ? scrubRatio : (isCardActiveMedia ? playProgress : 0)) * 100).toFixed(1)}%` }}
                      />
                    </div>
                  </div>
                )}

                {asset.hasAi && (
                  <span className="cs-badge ai" style={{ position: 'absolute', top: 6, left: 6 }}>
                    <Sparkles size={10} />AI
                  </span>
                )}
                {asset.favorite && !isMedia && (
                  <span style={{ position: 'absolute', top: 6, right: 6, color: 'var(--semantic-favorite)' }}>
                    <Heart size={13} fill="currentColor" />
                  </span>
                )}
              </div>

              {isMedia && (
                <div
                  className="cs-wall-card-controls"
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => e.stopPropagation()}
                >
                  <button type="button" className="cs-wall-ctrl-btn" title={ui("查看特写")} onClick={() => focusCard(node)}>
                    <Maximize2 size={12} />
                  </button>
                  <button type="button" className="cs-wall-ctrl-btn" data-tip={ui("上一项音视频")} onClick={() => skipMedia(-1, asset.path)}>
                    <SkipBack size={12} />
                  </button>
                  <button
                    type="button"
                    className={`cs-wall-ctrl-btn ${isCardPlaying ? 'play-active' : ''}`}
                    data-tip={isCardPlaying ? ui("暂停") : ui("在卡片内原位播放")}
                    onClick={() => togglePlayAsset(node)}
                  >
                    {isCardPlaying ? <Pause size={12} /> : <Play size={12} style={{ marginLeft: 1 }} />}
                  </button>
                  <button type="button" className="cs-wall-ctrl-btn" data-tip={ui("下一项音视频")} onClick={() => skipMedia(1, asset.path)}>
                    <SkipForward size={12} />
                  </button>
                  <button
                    type="button"
                    className={`cs-wall-ctrl-btn ${asset.favorite ? 'fav-on' : ''}`}
                    data-tip={asset.favorite ? ui("取消收藏") : ui("收藏")}
                    onClick={() => onToggleFavorite(asset)}
                  >
                    <Heart size={12} fill={asset.favorite ? 'currentColor' : 'none'} />
                  </button>
                </div>
              )}

              {/* 3-way free resize handles directly inside 3D PhotoWall cards (persisted to cardSizes) */}
              {onUpdateCardSize && (
                <>
                  <div
                    className="cs-wall-resize-handle right"
                    data-wall-resize="right"
                    onMouseDown={e => { e.stopPropagation(); e.preventDefault() }}
                    onPointerDown={e => handleWallResizeDown(e, asset, cardDims, 'right')}
                  />
                  <div
                    className="cs-wall-resize-handle bottom"
                    data-wall-resize="bottom"
                    onMouseDown={e => { e.stopPropagation(); e.preventDefault() }}
                    onPointerDown={e => handleWallResizeDown(e, asset, cardDims, 'bottom')}
                  />
                  <div
                    className="cs-wall-resize-handle corner"
                    data-wall-resize="corner"
                    onMouseDown={e => { e.stopPropagation(); e.preventDefault() }}
                    onPointerDown={e => handleWallResizeDown(e, asset, cardDims, 'corner')}
                  />
                </>
              )}
            </div>
          )
        })}
      </div>

      <div className={`cs-wall-hint ${playingPath ? 'hidden' : ''}`}>
        {ui("按住拖拽 / 滚轮 / 方向键漫游 3D 照片墙 · 单击卡片中心特写（当前视口池")} {visiblePool.length} / {assets.length}）
      </div>

      {/* Floating Media Dock synced with real local audio/video stream */}
      <div
        className={`cs-media-dock ${dockOpen ? 'open' : ''}`}
        aria-hidden={!dockOpen}
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        {dockAsset && (
          <>
            <div className="cs-dock-left">
              <div className="cs-dock-thumb">
                {dockAsset.thumbUrl ? <img src={dockAsset.thumbUrl} alt={dockAsset.name} decoding="async" /> : <AudioLines size={18} />}
              </div>
              <div className="cs-dock-info">
                <strong title={dockAsset.name}>{dockAsset.name}</strong>
                <span>{dockAsset.extension.replace('.', '').toUpperCase()} · {duration > 0 ? formatDuration(duration) : formatBytes(dockAsset.sizeBytes)}</span>
              </div>
            </div>

            <div className="cs-dock-center">
              <div className="cs-dock-transport">
                <button type="button" className="cs-icon-btn" title={ui("上一项音视频")} onClick={() => skipMedia(-1)}>
                  <SkipBack size={14} />
                </button>
                <button type="button" className="cs-mini-play-btn" title={isPlaying ? ui("暂停") : ui("播放")} onClick={() => setIsPlaying(p => !p)}>
                  {isPlaying ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
                </button>
                <button type="button" className="cs-icon-btn" title={ui("下一项音视频")} onClick={() => skipMedia(1)}>
                  <SkipForward size={14} />
                </button>
                <button type="button" className={`cs-icon-btn ${loopMode ? 'active' : ''}`} title={ui("循环播放")} onClick={() => setLoopMode(v => !v)}>
                  <Repeat size={13} />
                </button>
                <button
                  type="button"
                  className="cs-icon-btn"
                  style={{ color: dockAsset.favorite ? 'var(--semantic-favorite)' : undefined }}
                  title={dockAsset.favorite ? ui("取消收藏") : ui("收藏")}
                  onClick={() => onToggleFavorite(dockAsset)}
                >
                  <Heart size={13} fill={dockAsset.favorite ? 'currentColor' : 'none'} />
                </button>
              </div>

              <div className="cs-dock-progress-row">
                <span className="cs-mini-timecode">{formatDuration(currentTime)}</span>
                <div
                  className="cs-mini-progress-track"
                  onPointerDown={e => {
                    e.stopPropagation()
                    seekingRef.current = true
                    e.currentTarget.setPointerCapture(e.pointerId)
                    updateSeekFromPointer(e)
                  }}
                  onPointerMove={e => { if (seekingRef.current) updateSeekFromPointer(e) }}
                  onPointerUp={e => {
                    seekingRef.current = false
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                  }}
                  onPointerCancel={() => { seekingRef.current = false }}
                >
                  <div className="cs-mini-progress-rail">
                    <div className="cs-mini-progress-fill" style={{ width: `${(playProgress * 100).toFixed(1)}%` }} />
                  </div>
                  <span className="cs-mini-progress-thumb" style={{ left: `${(playProgress * 100).toFixed(1)}%` }} />
                </div>
                <span className="cs-mini-timecode">{formatDuration(duration)}</span>
              </div>
            </div>

            <div className="cs-dock-right">
              <button type="button" className={`cs-icon-btn ${muted ? 'active' : ''}`} title={muted ? ui("取消静音") : ui("静音")} onClick={() => setMuted(m => !m)}>
                {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <button
                type="button"
                className="cs-icon-btn"
                title={ui("定位到 3D 照片墙中的该卡片")}
                onClick={() => {
                  const targetNode = worldNodes.find(n => n.asset.path === dockAsset.path)
                  if (targetNode) panToNode(targetNode)
                }}
              >
                <Crosshair size={15} />
              </button>
              <button type="button" className="cs-icon-btn" title={ui("关闭播放栏")} onClick={stopAndCloseDock}>
                <X size={15} />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Center Spotlight Focus Overlay */}
      <div
        className={`cs-wall-spotlight-shade ${spotlightAsset ? 'open' : ''}`}
        aria-hidden={!spotlightAsset}
        {...spotlightBackdrop}
      >
        {activeSpot && (
          <div className="cs-wall-spotlight-card" onClick={e => e.stopPropagation()}>
            <div className="cs-wall-spotlight-media">
              {activeSpot.kind === 'video' && spotlightAsset ? (
                <video
                  crossOrigin="anonymous"
                  ref={playingPath === activeSpot.path ? videoRef : undefined}
                  {...spotlightClick}
                  draggable={false}
                  onDoubleClick={event => { event.stopPropagation(); cancelSpotlightClick() }}
                  src={toVideoPlaybackUrl(activeSpot.thumbUrl)}
                  poster={activeSpot.thumbUrl}
                  muted={muted}
                  loop={loopMode}
                  playsInline
                  onLoadedMetadata={e => { if (playingPath === activeSpot.path) setDuration(e.currentTarget.duration || 0) }}
                  onTimeUpdate={e => { if (playingPath === activeSpot.path && !seekingRef.current) setCurrentTime(e.currentTarget.currentTime) }}
                  onEnded={() => { if (!loopMode) setIsPlaying(false) }}
                />
              ) : activeSpot.thumbUrl ? (
                <img src={toRawMediaUrl(activeSpot.thumbUrl) ?? activeSpot.thumbUrl} alt={activeSpot.name} decoding="async" />
              ) : (
                <FileImage size={42} />
              )}
              {activeSpot.kind === 'audio' && playingPath === activeSpot.path && (
                <div className="cs-spot-audio-progress" style={{ width: `${(playProgress * 100).toFixed(1)}%` }} />
              )}
              {activeSpot.hasAi && (
                <span className="cs-badge ai" style={{ position: 'absolute', top: 10, left: 10 }}>
                  <Sparkles size={11} />{ui("AI 生成参数")}
                </span>
              )}
              <button
                className="cs-icon-btn"
                style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(14,13,12,0.72)', color: '#F2EEE8' }}
                title={ui("退出特写 (Esc)")}
                onClick={() => setSpotlightPath(null)}
              >
                <X size={15} />
              </button>
            </div>

            {(activeSpot.kind === 'audio' || activeSpot.kind === 'video') && (
              <div className="cs-mini-player">
                <button
                  type="button"
                  className="cs-mini-play-btn"
                  title={playingPath === activeSpot.path && isPlaying ? ui("暂停") : ui("播放")}
                  onClick={() => {
                    const targetNode = worldNodes.find(n => n.asset.path === activeSpot.path)
                    if (targetNode) togglePlayAsset(targetNode)
                  }}
                >
                  {playingPath === activeSpot.path && isPlaying ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
                </button>
                <div
                  className="cs-mini-progress-track"
                  onPointerDown={e => {
                    e.stopPropagation()
                    if (playingPath !== activeSpot.path) {
                      const targetNode = worldNodes.find(n => n.asset.path === activeSpot.path)
                      if (targetNode) togglePlayAsset(targetNode)
                    }
                    seekingRef.current = true
                    e.currentTarget.setPointerCapture(e.pointerId)
                    updateSeekFromPointer(e)
                  }}
                  onPointerMove={e => { if (seekingRef.current) updateSeekFromPointer(e) }}
                  onPointerUp={e => {
                    seekingRef.current = false
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                  }}
                  onPointerCancel={() => { seekingRef.current = false }}
                >
                  <div className="cs-mini-progress-rail">
                    <div className="cs-mini-progress-fill" style={{ width: `${(playingPath === activeSpot.path ? playProgress * 100 : 0).toFixed(1)}%` }} />
                  </div>
                  <span className="cs-mini-progress-thumb" style={{ left: `${(playingPath === activeSpot.path ? playProgress * 100 : 0).toFixed(1)}%` }} />
                </div>
                <span className="cs-mini-timecode">
                  {playingPath === activeSpot.path ? `${formatDuration(currentTime)} / ${formatDuration(duration)}` : formatBytes(activeSpot.sizeBytes)}
                </span>
              </div>
            )}

            <div className="cs-wall-spotlight-meta">
              <strong title={activeSpot.name}>{activeSpot.name}</strong>
              <span>
                {activeSpot.width && activeSpot.height ? `${activeSpot.width} × ${activeSpot.height} · ` : ''}
                {formatBytes(activeSpot.sizeBytes)}
              </span>
            </div>

            <div className="cs-wall-spotlight-actions">
              <button className={`cs-ghost-btn ${activeSpot.favorite ? 'active' : ''}`} onClick={() => onToggleFavorite(activeSpot)}>
                <Heart size={13} fill={activeSpot.favorite ? 'currentColor' : 'none'} />
                <span>{activeSpot.favorite ? ui("已收藏") : ui("收藏")}</span>
              </button>
              <button className="cs-ghost-btn" onClick={() => { onInspectAsset(activeSpot); setSpotlightPath(null) }}>
                <PanelRight size={13} /><span>{ui("查看详情 / 参数")}</span>
              </button>
              {activeSpot.kind === 'image' && (
                <button className="cs-ghost-btn" onClick={() => { onOpenViewer(activeSpot); setSpotlightPath(null) }}>
                  <Maximize2 size={13} /><span>{ui("全屏灯箱")}</span>
                </button>
              )}
              <button className="cs-ghost-btn" onClick={() => onRevealAsset(activeSpot)}>
                <FolderOpen size={13} /><span>{ui("定位文件")}</span>
              </button>
              {activeSpot.kind === 'image' && (
                <button className="cs-primary-btn" onClick={() => onSetBackground(activeSpot)}>
                  <ImageIcon size={13} /><span>{ui("设为背景图")}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
