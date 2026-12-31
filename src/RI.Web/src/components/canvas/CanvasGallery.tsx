import { drawerGate } from '../../utils/drawerGate'
import { useSurfaceAwake } from '../../hooks/useSurfaceAwake.ts'
import { surfaceAwake } from '../../utils/surfaceActivity.ts'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { ThemeEmptyStateOrnament } from '../../themes/ThemeAtmosphereLayer'
import type { GeminiSkinId, ThemeDecorIntensity } from '../../themes/geminiSkins'
import { pinLayoutAssets } from '../../utils/galleryBrowseState'
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { AudioLines, Check, FileImage, Film, FolderOpen, Heart, RotateCcw, Sparkles, StickyNote, Upload } from 'lucide-react'
import type { Asset, CardSizeOverride, FocalPoint } from '../../types'
import { invoke } from '../../bridge'
import {
  DEFAULT_CARD_DISPLAY_SETTINGS,
  shouldShowCardHoverInfo,
  type PersistedCardDisplaySettings
} from '../../utils/cardDisplaySettings'
import { formatBytes } from '../../utils/formatBytes'
import { DRAWER_TRAVEL_MS, DRAWER_TRAVEL_EASE, drawerCardOffset, drawerTargetWidth, intersectsDrawerViewport } from '../../utils/drawerInteraction'
import { readAssetNote } from '../../utils/assetNotes'
import { createCardTiltController } from '../../utils/cardTilt3d'
import { AdaptiveCardImage } from './AdaptiveCardImage'
import { useMediaClickDelay } from '../../hooks/useMediaSurfaceClick'
import { createSeekPreemptQueue, seekVideoFast, videoResolutionLabel } from '../../utils/videoSeekPreview'
import { isStationaryMediaPress } from '../../utils/mediaClick'
import { getVerifiedThumbnail } from '../../utils/cardImageLoading'
import { deferThumbnailOverscan, scheduleThumbnailViewportScan, THUMBNAIL_PREFETCH_SCREENS, viewportThumbnailUrl } from '../../utils/viewportThumbnails'
import { AudioLyricBackFace, GalleryMediaControls, ImageNoteBackFace, toggleCardPlayback, type GalleryMediaPlayback } from './GalleryMediaCard'
import '../../styles/gallery-resize.css'
import { formatDuration, toVideoHoverUrl } from '../../utils/colorAndMedia'
import { audioCoverUrl, type AudioMetaEntry } from '../../utils/audioLibraryAggregation'
import { galleryListKind, GalleryListCells, GalleryListHeader, LIST_HEADER_H, LIST_ROW_H, type GalleryListSorting } from './GalleryList'
import { createGalleryRubberSelection, indexViewportItems, firstViewportItem, viewportTopAsset } from '../../utils/galleryScrollRail'
import {
  MASONRY_CAPTION_HEIGHT,
  MAX_MANUAL_ROW_SPAN,
  cardWidthPreset,
  computeGalleryLayout,
  exchangeSlots,
  createMasonryLayoutCache,
  computeResizeMetrics,
  gridGeometry,
  inferBentoSize,
  previewMasonryResize,
  sizeFromEdit,
  type BentoCommit,
  type BentoLayouts,
  type BentoScope,
  type BentoSize,
  type GridGeometry,
  type MasonryLayoutResult,
  resizeHandles,
  type ResizeHandle,
  pickMasonryDragTarget,
  planLiveMasonryDrop,
  startMasonryDrag,
  type MasonryDropPlan,
  moveToFreeSlot,
  type CardBox,
  type LiveResizeState,
  type SlotMap
} from '../../utils/masonryEngine'

const CAPTION_HEIGHT = MASONRY_CAPTION_HEIGHT
const SCROLL_QUANTUM = 360
const DRAG_THRESHOLD = 5
const DRAG_DWELL_MS = 16
const DRAG_FLIP_DURATION_MS = 240
const DRAG_FLIP_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const HOVER_VIDEO_DELAY_MS = 180
const HOVER_VIDEO_TIMEOUT_MS = 15_000
const HOVER_SEEK_WATCHDOG_MS = 1200
const HOVER_SEEK_TOLERANCE_SEC = 0.15

function forceReleaseVideoElement(video: HTMLVideoElement | null) {
  if (!video) return
  try { video.pause() } catch { /* ignore */ }
  video.removeAttribute('src')
  try { video.load() } catch { /* ignore */ }
}

function horizontalPadding(element: HTMLElement) {
  const style = getComputedStyle(element)
  return (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
}



function isMediaCenter(card: HTMLElement, x: number, y: number) {
  const rect = card.querySelector('.cs-card-media')?.getBoundingClientRect()
  return rect && x >= rect.left + rect.width * 0.25 && x <= rect.right - rect.width * 0.25
    && y >= rect.top + rect.height * 0.25 && y <= rect.bottom - rect.height * 0.25
    && !card.querySelector('.cs-card-lyric-face.is-flipped')
}
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

type ActiveGhost = {
  asset: Asset
  previewSrc?: string
  fitMode: 'cover' | 'contain'
  focalPoint?: FocalPoint
  width: number
  height: number
  initX: number
  initY: number
  settling: boolean
}

type RubberRect = { left: number; top: number; width: number; height: number }

type DragStartSnapshot = Readonly<{
  scopeKey: string
  grid: NonNullable<ReturnType<typeof startMasonryDrag>>
}>

function InlineVideoMount({ id, objectPosition, bind }: {
  id: number
  objectPosition?: string
  bind: (id: number, node: HTMLSpanElement | null) => void
}) {
  const attach = useCallback((node: HTMLSpanElement | null) => bind(id, node), [bind, id])
  return <span ref={attach} style={{ display: 'contents', '--ir-video-focal': objectPosition } as CSSProperties} />
}

function HoverPreviewVideo({
  src,
  poster,
  objectPosition,
  videoRef,
  scrubbing,
  scrubRatio,
  onDimensions,
  onDuration,
  onAbort
}: {
  src: string
  poster?: string
  objectPosition?: string
  videoRef: RefObject<HTMLVideoElement | null>
  scrubbing: boolean
  scrubRatio: number | null
  onDimensions: (w: number, h: number) => void
  onDuration: (duration: number) => void
  onAbort: () => void
}) {
  const localRef = useRef<HTMLVideoElement | null>(null)
  const abortRef = useRef(onAbort)
  abortRef.current = onAbort
  const durationCbRef = useRef(onDuration)
  durationCbRef.current = onDuration
  const scrubbingRef = useRef(scrubbing)
  scrubbingRef.current = scrubbing
  const desiredRatioRef = useRef<number | null>(scrubRatio)
  desiredRatioRef.current = scrubRatio
  const seekWatchdogRef = useRef<number | undefined>(undefined)

  const clearSeekWatchdog = useCallback(() => {
    if (seekWatchdogRef.current !== undefined) {
      window.clearTimeout(seekWatchdogRef.current)
      seekWatchdogRef.current = undefined
    }
  }, [])

  const seekQueueRef = useRef<ReturnType<typeof createSeekPreemptQueue> | null>(null)
  if (!seekQueueRef.current) {
    seekQueueRef.current = createSeekPreemptQueue({
      tolerance: HOVER_SEEK_TOLERANCE_SEC,
      onSeek: (targetTime: number) => {
        const node = localRef.current
        if (!node || !scrubbingRef.current || node.readyState < HTMLMediaElement.HAVE_METADATA) {
          clearSeekWatchdog()
          seekQueueRef.current?.reset()
          return
        }
        try { node.pause() } catch { /* ignore */ }
        clearSeekWatchdog()
        if (Math.abs(node.currentTime - targetTime) < 0.02 && !node.seeking) {
          seekQueueRef.current?.notifySettled(node.currentTime)
          return
        }
        seekWatchdogRef.current = window.setTimeout(() => {
          seekWatchdogRef.current = undefined
          const curr = localRef.current
          if (curr && scrubbingRef.current) {
            seekQueueRef.current?.notifySettled(curr.currentTime)
          } else {
            seekQueueRef.current?.reset()
          }
        }, HOVER_SEEK_WATCHDOG_MS)
        seekVideoFast(node, targetTime)
      }
    })
  }

  const bindVideoNode = useCallback((el: HTMLVideoElement | null) => {
    localRef.current = el
    ;(videoRef as { current: HTMLVideoElement | null }).current = el
  }, [videoRef])

  const requestScrubTarget = useCallback((node: HTMLVideoElement) => {
    if (!scrubbingRef.current || desiredRatioRef.current === null) return
    const dur = node.duration
    if (!Number.isFinite(dur) || dur <= 0 || node.readyState < HTMLMediaElement.HAVE_METADATA) return
    const targetTime = clamp(desiredRatioRef.current * dur, 0, Math.max(0, dur - 0.05))
    if (!seekQueueRef.current?.getState().isSeeking && Math.abs(node.currentTime - targetTime) < 0.04) return
    seekQueueRef.current?.request(targetTime)
  }, [])

  useEffect(() => {
    const node = localRef.current
    if (!node) return
    let settled = false
    seekQueueRef.current?.reset()
    clearSeekWatchdog()
    // Ensure muted & inline flags are set imperatively as well (required by Chromium/WebView2 autoplay policy)
    node.muted = true
    node.defaultMuted = true
    node.playsInline = true

    const ensurePlayingIfNotScrubbing = () => {
      node.muted = true
      node.defaultMuted = true
      node.playsInline = true
      if (scrubbingRef.current) {
        try { node.pause() } catch { /* ignore */ }
        requestScrubTarget(node)
        return
      }
      if (node.paused) {
        void node.play().catch(() => { /* ignore autoplay interruption during teardown */ })
      }
    }

    const markReady = () => {
      settled = true
      node.dataset.ready = 'true'
      if (Number.isFinite(node.duration) && node.duration > 0) {
        durationCbRef.current(node.duration)
      }
      ensurePlayingIfNotScrubbing()
    }

    const handleMetadata = () => {
      if (Number.isFinite(node.duration) && node.duration > 0) {
        durationCbRef.current(node.duration)
      }
      if (scrubbingRef.current) {
        requestScrubTarget(node)
        if (node.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          settled = true
          node.dataset.ready = 'true'
        }
      } else if (node.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        markReady()
      }
    }

    const handleSeeked = () => {
      settled = true
      clearSeekWatchdog()
      node.dataset.ready = 'true'
      if (scrubbingRef.current) {
        seekQueueRef.current?.notifySettled(node.currentTime)
      } else {
        seekQueueRef.current?.reset()
      }
    }

    const handleFailure = () => {
      clearSeekWatchdog()
      seekQueueRef.current?.reset()
      delete node.dataset.ready
      forceReleaseVideoElement(node)
      abortRef.current()
    }

    const timeout = window.setTimeout(() => {
      if (!settled && node.readyState < HTMLMediaElement.HAVE_METADATA) {
        handleFailure()
      }
    }, HOVER_VIDEO_TIMEOUT_MS)

    node.addEventListener('loadedmetadata', handleMetadata)
    node.addEventListener('loadeddata', markReady)
    node.addEventListener('canplay', markReady)
    node.addEventListener('playing', markReady)
    node.addEventListener('seeked', handleSeeked)
    node.addEventListener('error', handleFailure)

    // Handle cached/fast loads that already passed metadata or current data before effect ran
    if (node.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      markReady()
    } else if (node.readyState >= HTMLMediaElement.HAVE_METADATA) {
      handleMetadata()
    } else if (!scrubbingRef.current) {
      void node.play().catch(() => { /* will retry on loadeddata/canplay */ })
    }

    return () => {
      window.clearTimeout(timeout)
      clearSeekWatchdog()
      seekQueueRef.current?.reset()
      node.removeEventListener('loadedmetadata', handleMetadata)
      node.removeEventListener('loadeddata', markReady)
      node.removeEventListener('canplay', markReady)
      node.removeEventListener('playing', markReady)
      node.removeEventListener('seeked', handleSeeked)
      node.removeEventListener('error', handleFailure)
      if (videoRef.current === node) {
        (videoRef as { current: HTMLVideoElement | null }).current = null
      }
      forceReleaseVideoElement(node)
    }
  }, [src, videoRef, requestScrubTarget, clearSeekWatchdog])

  // Drive event-driven single-slot latest-wins scrubbing while on the bottom rail, and resume autoplay on exit
  useEffect(() => {
    const node = localRef.current
    if (!node) return
    if (scrubbing && scrubRatio !== null) {
      try { node.pause() } catch { /* ignore */ }
      requestScrubTarget(node)
    } else if (!scrubbing) {
      clearSeekWatchdog()
      seekQueueRef.current?.reset()
      if (node.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        void node.play().catch(() => {})
      }
    }
  }, [scrubbing, scrubRatio, requestScrubTarget, clearSeekWatchdog])

  return (
    <video
      className="cs-gallery-hover-video"
      data-hover-preview-video="1"
      aria-hidden="true"
      crossOrigin="anonymous"
      ref={bindVideoNode}
      src={src}
      poster={poster}
      autoPlay={!scrubbing}
      loop
      muted
      playsInline
      preload="auto"
      style={
        objectPosition
          ? { position: 'absolute', inset: 0, zIndex: 2, width: '100%', height: '100%', objectFit: 'cover', objectPosition, display: 'block', pointerEvents: 'none' }
          : { position: 'absolute', inset: 0, zIndex: 2, width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' }
      }
      onLoadedMetadata={e => {
        const v = e.currentTarget
        if (v.videoWidth > 0 && v.videoHeight > 0) onDimensions(v.videoWidth, v.videoHeight)
      }}
    />
  )
}

// A cached drawer toggle commits twice before paint. The first commit measures
// the existing nodes, the second supplies the destination cards and fresh handlers.
// Keep the committed subtree for measurement only, including on rapid reversals.
const DrawerCardBatch = memo(function DrawerCardBatch({ children }: {
  measuring: boolean
  children: () => ReactNode
}) {
  return <>{children()}</>
}, (_previous, next) => next.measuring)

export const CanvasGallery = memo(function CanvasGallery({
  assets,
  viewKey,
  layoutResetKey,
  selectedPath,
  selectedPaths,
  listView,
  sortMode, sortDirection, onSelectSortMode, onSelectSortDirection,
  showCaptions,
  cardDisplay = DEFAULT_CARD_DISPLAY_SETTINGS,
  geminiSkin = 'mellow',
  theme = 'light',
  themeDecor = 'standard',
  motionOff = false,
  scale,
  section,
  allowInternalReorder,
  manualSlots,
  zenMode,
  cardSizes,
  mediaDims,
  audioCovers,
  audioMetadata,
  onRequestAudioMetadata,
  playingAudioPath,
  audioPlaying = false,
  mediaPlayback,
  inlineVideoPath,
  inlineVideoPlaying = false,
  onBindInlineVideoMount,
  userPausedVideos,
  scrollContainerRef,
  orbRef,
  toolbarCollapsed,
  onOrbDropActiveChange,
  onDropOnOrb,
  onDropImageOnAudio,
  onQuickPlayAudio,
  onPlayInlineVideo,
  onReportMediaDims,
  onExternalDragError,
  onSelect,
  onMultiSelect,
  onOpen,
  onMiddleClickOpen,
  onFavorite,
  onContext,
  onAddFolder,
  onCommitSlotMap,
  savedSlotMap,
  bentoSizes,
  bentoScope,
  sizeEdit,
  arrangeGeneration = 0,
  refreshGeneration = 0,
  onStageContextMenu,
  sidebarOpen = true,
  inspectorDocked = false,
  inspectorOpen = false,
  onInitialCardsMounted,
  initialScrollTop,
  onInitialScrollRestored,
  focalPoints = {},
  focalEditAssetId = null,
  onUpdateFocalPoint,
  onExitFocalEdit,
  assetNotes = {},
  onUpdateAssetNote,
  onCopyColor,
  cardFitModes = {},
  onColCountChange,
  onGridChange,
  viewportAssetReader,
  locateRequest = null,
  onLocateHandled
}: {
  assets: Asset[]
  viewKey: string
  layoutResetKey: string
  selectedPath?: string
  selectedPaths: Set<string>
  listView: boolean
  showCaptions: boolean
  cardDisplay?: PersistedCardDisplaySettings
  geminiSkin?: GeminiSkinId
  theme?: 'light' | 'dark'
  themeDecor?: ThemeDecorIntensity
  motionOff?: boolean
  scale: number
  section: string
  allowInternalReorder: boolean
  manualSlots?: import('../../utils/masonryEngine').ManualSlots
  zenMode: boolean
  cardSizes: Record<string, CardSizeOverride>
  mediaDims: Record<string, { w: number; h: number }>
  audioCovers: Record<string, string>
  audioMetadata?: Record<string, AudioMetaEntry>
  onRequestAudioMetadata?: (ids: number[]) => void
  playingAudioPath?: string
  audioPlaying?: boolean
  mediaPlayback: GalleryMediaPlayback
  inlineVideoPath?: string | null
  inlineVideoPlaying?: boolean
  userPausedVideos: RefObject<Set<number>>
  onBindInlineVideoMount: (assetId: number, node: HTMLSpanElement | null) => void
  scrollContainerRef: RefObject<HTMLDivElement | null>
  orbRef: RefObject<HTMLDivElement | null>
  toolbarCollapsed: boolean
  onOrbDropActiveChange: (active: boolean) => void
  onDropOnOrb: (asset: Asset) => void
  onDropImageOnAudio: (imageAsset: Asset, audioAsset: Asset) => void
  onQuickPlayAudio: (asset: Asset, startRatio?: number) => void
  onPlayInlineVideo: (asset: Asset, startRatio?: number) => void
  onReportMediaDims: (assetId: number, w: number, h: number) => void
  onExternalDragError: (msg: string) => void
  onSelect: (asset: Asset, additive?: boolean, inspect?: boolean) => void
  onMultiSelect: (paths: Set<string>) => void
  onOpen: (asset: Asset, originRect?: { left: number; top: number; width: number; height: number }) => void
  onMiddleClickOpen: (asset: Asset) => void
  onFavorite: (asset: Asset) => void
  onContext: (x: number, y: number, asset: Asset) => void
  onAddFolder: () => void
  onCommitSlotMap: (commit: BentoCommit) => void
  savedSlotMap?: SlotMap
  bentoSizes: BentoLayouts['sizes']
  bentoScope?: BentoScope
  sizeEdit?: { id: number; patch: CardSizeOverride | null; bentoSize?: BentoSize | null; widthPreset?: 1 | 2 }
  arrangeGeneration?: number
  refreshGeneration?: number
  onStageContextMenu?: (x: number, y: number) => void
  sidebarOpen?: boolean
  inspectorDocked?: boolean
  inspectorOpen?: boolean
  onInitialCardsMounted?: () => void
  initialScrollTop?: number | null
  onInitialScrollRestored?: () => void
  focalPoints?: Record<string, FocalPoint>
  focalEditAssetId?: number | null
  onUpdateFocalPoint?: (assetId: number, fp: FocalPoint | null) => void
  onExitFocalEdit?: () => void
  assetNotes?: Record<string, string>
  onUpdateAssetNote?: (assetId: number, text: string) => void
  onCopyColor?: (hex: string, label: string) => void
  cardFitModes?: Record<string, 'cover' | 'contain'>
  onColCountChange?: (colCount: number) => void
  onGridChange?: (grid: GridGeometry) => void
  viewportAssetReader?: RefObject<((top: number) => Asset | null) | null>
  locateRequest?: { assetPath: string; assetId: number; nonce: number } | null
  onLocateHandled?: (nonce: number) => void
} & GalleryListSorting) {
  useUiLocale()

  const stageRef = useRef<HTMLDivElement>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const hoverVideoRef = useRef<HTMLVideoElement>(null)

  const scopeKeyRef = useRef(layoutResetKey)
  scopeKeyRef.current = layoutResetKey
  const manualRef=useRef({bentoSizes,allowInternalReorder})
  manualRef.current={bentoSizes,allowInternalReorder}
  const onCommitSlotMapRef = useRef(onCommitSlotMap)
  onCommitSlotMapRef.current = onCommitSlotMap
  const pendingInitialScrollTopRef = useRef<number | null>(initialScrollTop ?? null)
  pendingInitialScrollTopRef.current = initialScrollTop ?? null
  const onInitialScrollRestoredRef = useRef(onInitialScrollRestored)
  onInitialScrollRestoredRef.current = onInitialScrollRestored
  const onDropOnOrbRef = useRef(onDropOnOrb)
  onDropOnOrbRef.current = onDropOnOrb
  const onDropImageOnAudioRef = useRef(onDropImageOnAudio)
  onDropImageOnAudioRef.current = onDropImageOnAudio
  const selectionRef=useRef(selectedPaths)
  selectionRef.current=selectedPaths
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const onOrbDropActiveRef = useRef(onOrbDropActiveChange)
  onOrbDropActiveRef.current = onOrbDropActiveChange
  const onExternalDragErrorRef = useRef(onExternalDragError)
  onExternalDragErrorRef.current = onExternalDragError
  const onMultiSelectRef = useRef(onMultiSelect)
  onMultiSelectRef.current = onMultiSelect
  const toolbarCollapsedRef = useRef(toolbarCollapsed)
  toolbarCollapsedRef.current = toolbarCollapsed

  const [stageWidth, setStageWidth] = useState(0)
  const [drawerWidths, setDrawerWidths] = useState<number[]>([])
  const drawerBucket = Number(sidebarOpen) + 2 * Number(inspectorDocked)
  const drawerBucketRef = useRef(drawerBucket)
  drawerBucketRef.current = drawerBucket
  const stageWidthRef = useRef(stageWidth)
  stageWidthRef.current = stageWidth
  const mountedPathsRef = useRef<ReadonlySet<string>>(new Set())
  const [reflowPaths, setReflowPaths] = useState<ReadonlySet<string> | null>(null)
  const [scrollFreezeHd, setScrollFreezeHd] = useState(false)
  const scrollFreezeRef = useRef(false)
  const hoverTilt = useMemo(createCardTiltController, [])
  useEffect(() => () => hoverTilt.dispose(), [hoverTilt])
  const [scrollWindow, setScrollWindow] = useState({ top: 0, height: 900, direction: 0 })
  const scrollWindowRef = useRef(scrollWindow)
  scrollWindowRef.current = scrollWindow
  const [layoutReady, setLayoutReady] = useState(false)
  const [ghost, setGhost] = useState<ActiveGhost | null>(null)
  const [draggingPath, setDraggingPath] = useState<string | null>(null)
  const [dragFrozenPaths, setDragFrozenPaths] = useState<ReadonlySet<string> | null>(null)
  const [dragPreview, setDragPreview] = useState<MasonryDropPlan | null>(null)
  const [frozenDragLayout, setFrozenDragLayout] = useState<MasonryLayoutResult | null>(null)
  const dragFlipFirstRef = useRef<Map<HTMLElement, { left: number; top: number }> | null>(null)
  const dragFlipAnimationsRef = useRef<Animation[]>([])
  const cancelDragFlipAnimations = useCallback(() => {
    for (const animation of dragFlipAnimationsRef.current) animation.cancel()
    dragFlipAnimationsRef.current = []
  }, [])
  const [rubberRect, setRubberRect] = useState<RubberRect | null>(null)
  const awake = useSurfaceAwake()
  const [hoverVideoPath, setHoverVideoPath] = useState<string | null>(null)
  const hoverVideoTimerRef = useRef<number | undefined>(undefined)
  const hoverVideoCandidateRef = useRef<string | null>(null)
  const clearHoverVideo = useCallback(() => {
    if (hoverVideoTimerRef.current !== undefined) {
      window.clearTimeout(hoverVideoTimerRef.current)
      hoverVideoTimerRef.current = undefined
    }
    hoverVideoCandidateRef.current = null
    forceReleaseVideoElement(hoverVideoRef.current)
    setHoverVideoPath(curr => (curr === null ? null : null))
  }, [])
  const [scrubState, setScrubState] = useState<{ path: string; ratio: number; duration: number } | null>(null)
  const [coverDropTargetPath, setCoverDropTargetPath] = useState<string | null>(null)
  const coverDropTargetRef = useRef<string | null>(null)
  const [liveResizeOverride, setLiveResizeOverride] = useState<LiveResizeState | null>(null)
  useLayoutEffect(() => {
    if (!awake) {
      cancelDragFlipAnimations()
      setScrubState(null)
    }
    if (!awake || draggingPath || liveResizeOverride) {
      hoverTilt.reset(true)
      clearHoverVideo()
    }
  }, [awake, draggingPath, liveResizeOverride, hoverTilt, clearHoverVideo, cancelDragFlipAnimations])
  useEffect(() => {
    if (inlineVideoPath && inlineVideoPlaying) clearHoverVideo()
  }, [inlineVideoPath, inlineVideoPlaying, clearHoverVideo])
  const resizeSource = useRef<MasonryLayoutResult | null>(null)
  const [flippedAudioIds, setFlippedAudioIds] = useState<Set<number>>(() => new Set())
  const [flippingIds, setFlippingIds] = useState<Set<number>>(() => new Set())
  const flipCleanupTimersRef = useRef<Map<number, number>>(new Map())
  const [locatedAssetId, setLocatedAssetId] = useState<number | null>(null)
  const [locatePinnedPath, setLocatePinnedPath] = useState<string | null>(null)
  const locatePulseTimerRef = useRef<number | undefined>(undefined)
  const locateArriveCleanupRef = useRef<(() => void) | null>(null)
  const handledLocateNonceRef = useRef<number>(0)
  const [staggerPaths, setStaggerPaths] = useState<ReadonlySet<string>>(() => new Set())
  const prevDrawerStateRef = useRef<{ sidebarOpen: boolean; inspectorDocked: boolean; inspectorOpen: boolean } | null>(null)
  const lastStageLeft = useRef<number | null>(null)
  const drawerCards = useRef<{ width: number; origin?: (id: string) => DOMRect | undefined; first: Map<HTMLElement, { left: number; top: number; right: number; bottom: number }> } | null>(null)
  const drawerAnimations = useRef<Animation[]>([])
  const cancelDrawerAnimations = () => {
    for (const animation of drawerAnimations.current) animation.cancel()
    drawerAnimations.current = []
  }
  const drawerMoving = useRef(false)
  // A cached layout still mounts a new set of thumbnails and creates the
  // first set of FLIP animations. Keep that work off the initial panel slide.
  const rightDockShown = useRef(inspectorDocked)
  const reflowTimerRef = useRef(0)
  const drawerReflowHoldTimerRef = useRef(0)
  const pendingScrollAnchorRef = useRef<{ assetId: number; deltaY: number } | null>(null)

  function projectedCardRect(box: { x: number; y: number; w: number; h: number }, stage: DOMRect) {
    const dpr = window.devicePixelRatio || 1
    const snap = (v: number) => Math.round(v * dpr) / dpr
    const left = stage.left + snap(box.x), top = stage.top + snap(box.y)
    const right = stage.left + snap(box.x + box.w), bottom = stage.top + snap(box.y + box.h)
    return { left, top, right, bottom, width: right - left, height: bottom - top }
  }

  const dockAnchor = useRef<{ id: number; top: number; view: string } | null>(null)
  const captureViewportAnchor = (target?: MasonryLayoutResult) => {
    const scroller = scrollContainerRef.current
    if (!scroller) return
    const top = scroller.scrollTop
    if (top <= 16) {
      dockAnchor.current = null
      pendingScrollAnchorRef.current = null
      return
    }
    const index = viewportIndexRef.current
    const threshold = top + 12
    const height = scroller.clientHeight
    const maxTop = target ? Math.max(0, target.totalHeight + scroller.scrollHeight - layout.totalHeight - height) : 0
    let best = Infinity
    const prior = dockAnchor.current
    pendingScrollAnchorRef.current = null
    for (let i = index.first(threshold); i < index.length; i++) {
      const item = index.at(i)
      if (item.box.y + item.box.h <= threshold) continue
      if (item.box.y >= top + height) break
      const id = item.asset.id
      const next = target?.positionsById.get(String(id))
      const deltaY = top - item.box.y
      const desired = (next?.y ?? 0) + deltaY
      const error = next ? Math.max(0, -desired, desired - maxTop) : 0
      // Retain the same visible identity on the return trip unless the user scrolled.
      const keep = prior?.id === id && prior.view === viewKey && Math.abs(prior.top - top) <= 1
      if (error < best || (keep && error === best)) {
        pendingScrollAnchorRef.current = { assetId: id, deltaY }
        best = error
      }
      if (!target || (keep && !error)) break
    }
  }

  const triggerReflowGuard = (mode: 'is-reflowing' | 'is-window-resizing', durationMs: number) => {
    const el = stageRef.current
    if (!el) return
    el.classList.toggle('is-reflowing', mode === 'is-reflowing')
    el.classList.toggle('is-window-resizing', mode === 'is-window-resizing')
    setReflowPaths(paths => paths ?? mountedPathsRef.current)
    if (reflowTimerRef.current) window.clearTimeout(reflowTimerRef.current)
    reflowTimerRef.current = window.setTimeout(() => {
      reflowTimerRef.current = 0
      stageRef.current?.classList.remove('is-reflowing', 'is-window-resizing')
      setReflowPaths(null)
    }, durationMs)
  }

  useEffect(() => () => {
    if (reflowTimerRef.current) window.clearTimeout(reflowTimerRef.current)
    if (drawerReflowHoldTimerRef.current) window.clearTimeout(drawerReflowHoldTimerRef.current)
    cancelDrawerAnimations()
    cancelDragFlipAnimations()
  }, [cancelDragFlipAnimations])

  // Synchronously reset scroll & view slice BEFORE browser paint on folder/section change (eliminates orphan card flash)
  useLayoutEffect(() => {
    const scroller = scrollContainerRef.current
    if (scroller && !(pendingInitialScrollTopRef.current && pendingInitialScrollTopRef.current > 0)) {
      scroller.scrollTop = 0
      setScrollWindow({ top: 0, height: scroller.clientHeight || window.innerHeight || 900, direction: 0 })
    }
    setDragPreview(null)
    setDraggingPath(null)
    setDragFrozenPaths(null)
    setFrozenDragLayout(null)
    dragFlipFirstRef.current = null
    cancelDragFlipAnimations()
    clearHoverVideo()
    setGhost(null)
    setLiveResizeOverride(null)
    resizeSource.current = null
    setFlippedAudioIds(new Set())
    setFlippingIds(new Set())
    flipCleanupTimersRef.current.forEach(t => window.clearTimeout(t))
    flipCleanupTimersRef.current.clear()
  }, [layoutResetKey, scrollContainerRef, cancelDragFlipAnimations, clearHoverVideo])

  useEffect(() => () => {
    flipCleanupTimersRef.current.forEach(t => window.clearTimeout(t))
    flipCleanupTimersRef.current.clear()
    locateArriveCleanupRef.current?.()
    locateArriveCleanupRef.current = null
    if (locatePulseTimerRef.current !== undefined) window.clearTimeout(locatePulseTimerRef.current)
    clearHoverVideo()
  }, [clearHoverVideo])

  // Trigger subtle 16ms staggered reveal (capped at 120ms) ONLY on view/folder switch or one-click arrange
  useEffect(() => {
    if (!surfaceAwake() || scrollFreezeRef.current) return
    setStaggerPaths(mountedPathsRef.current)
    const timer = window.setTimeout(() => setStaggerPaths(new Set()), 420)
    return () => window.clearTimeout(timer)
  }, [layoutResetKey, arrangeGeneration])

  const openCard = (asset: Asset) => {
    clearHoverVideo()
    onOpen(asset)
  }

  const suppressClickRef = useRef(false)
  const mediaPressRef = useRef<{ id: number; x: number; y: number } | null>(null)
  const mediaClick = useMediaClickDelay(layoutResetKey)
  const mediaPlaybackRef = useRef(mediaPlayback)
  mediaPlaybackRef.current = mediaPlayback
  const settleTimerRef = useRef<number | undefined>(undefined)

  // The workspace is the width source. A drawer only changes the gallery's
  // discrete footprint, so its movement does not feed back into this observer.
  useEffect(() => {
    if (listView) {
      setLayoutReady(false)
      return
    }
    const scroller = scrollContainerRef.current
    const workspace = scroller?.closest<HTMLElement>('.cs-workspace')
    if (!scroller || !workspace) return
    let frame = 0
    let candidate = 0
    let accepted = 0
    let settled = 0
    let nativeResize = false
    const measure = (initial = false) => {
      frame = 0
      const forced = nativeResize
      nativeResize = false
      const outer = workspace.clientWidth
      if (!outer || (!initial && !forced && Math.abs(outer - accepted) < 3)) return
      if (!initial && !forced && candidate !== outer) {
        candidate = outer
        frame = requestAnimationFrame(() => measure())
        return
      }
      accepted = outer
      candidate = 0
      const rootStyle = getComputedStyle(workspace)
      const style = getComputedStyle(scroller)
      const gap = parseFloat(rootStyle.getPropertyValue('--drawer-float-gap')) || 0
      const leftWidth = (parseFloat(rootStyle.getPropertyValue('--size-sidebar')) || 196) + gap
      const rightWidth = (parseFloat(rootStyle.getPropertyValue('--size-inspector')) || 256) + gap
      const regularRight = parseFloat(style.getPropertyValue('--gallery-pad-right')) || 42
      const dockedRight = parseFloat(style.getPropertyValue('--gallery-pad-right-docked')) || 28
      const activeRight = (drawerBucketRef.current & 2) ? dockedRight : regularRight
      const activeWidth = Math.max(1, scroller.clientWidth - horizontalPadding(scroller))
      const bucket = drawerBucketRef.current
      const grossWidth = activeWidth + activeRight + (bucket & 1 ? leftWidth : 0) + (bucket & 2 ? rightWidth : 0)
      const widths = [0, 1, 2, 3].map(key => Math.round(drawerTargetWidth({
        workspaceWidth: grossWidth, leftWidth, rightWidth, leftOpen: Boolean(key & 1),
        rightDocked: Boolean(key & 2), horizontalInset: key & 2 ? dockedRight : regularRight
      })))
      widths[bucket] = Math.round(activeWidth)
      setDrawerWidths(previous => previous.every((width, i) => width === widths[i]) && previous.length === widths.length
        ? previous : widths)
      if (widths[bucket] === stageWidthRef.current) return
      if (stageWidthRef.current > 0) {
        captureViewportAnchor()
        drawerCards.current = null
        cancelDrawerAnimations()
        triggerReflowGuard('is-window-resizing', 120)
      }
      setStageWidth(widths[bucket])
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(() => measure())
    }
    const onWindowResize = () => {
      nativeResize = true
      queue()
    }
    measure(true)
    // Returning from a sketchbook restores drawer CSS variables after mount.
    // The outer workspace stays fixed while the scroller's content box changes.
    // Reconcile once after motion, not on every frame of the drawer transition.
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === workspace) { queue(); continue }
        window.clearTimeout(settled)
        settled = window.setTimeout(() => {
          const actual = Math.round(scroller.clientWidth - horizontalPadding(scroller))
          // A dock change has its own width and scroll-anchor transaction.
          // Treating it as a resize builds the cold destination twice.
          if (!drawerMoving.current && actual > 0 && actual !== stageWidthRef.current) onWindowResize()
        }, DRAWER_TRAVEL_MS + 16)
      }
    })
    observer.observe(workspace)
    observer.observe(scroller)
    window.addEventListener('resize', onWindowResize, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.clearTimeout(settled)
      window.removeEventListener('resize', onWindowResize)
    }
  }, [listView, viewKey, scrollContainerRef])

  // Quantized Virtual Scroll window tracker (280px quantum + ±900px overscan + .is-scrolling class without React re-renders)
  useEffect(() => {
    const scroller = scrollContainerRef.current
    if (!scroller) return
    let rafId = 0
    let scrollIdleTimer = 0
    let lastTop = scroller.scrollTop

    const markScrolling = () => {
      stageRef.current?.classList.add('is-scrolling')
      if (!scrollFreezeRef.current) {
        scrollFreezeRef.current = true
        hoverTilt.reset(true)
        clearHoverVideo()
        setScrollFreezeHd(true)
        setStaggerPaths(paths => paths.size ? new Set() : paths)
      }
      if (scrollIdleTimer) window.clearTimeout(scrollIdleTimer)
      scrollIdleTimer = window.setTimeout(() => {
        scrollIdleTimer = 0
        stageRef.current?.classList.remove('is-scrolling')
        scrollFreezeRef.current = false
        setScrollFreezeHd(false)
      }, 120)
    }

    const sync = (force = false) => {
      rafId = 0
      const top = scroller.scrollTop
      const height = scroller.clientHeight || window.innerHeight || 900
      const previous = scrollWindowRef.current
      const direction = top === lastTop ? previous.direction : Math.sign(top - lastTop)
      lastTop = top
      if (previous.top === top && previous.height === height && previous.direction === direction) return
      if (!force && direction === previous.direction &&
          Math.abs(previous.top - top) < SCROLL_QUANTUM && Math.abs(previous.height - height) < 48) return
      const next = { top, height, direction }
      scrollWindowRef.current = next
      if (force) setScrollWindow(next)
      else startTransition(() => setScrollWindow(next))
    }
    sync(true)
    const onScroll = () => {
      markScrolling()
      if (!rafId) rafId = window.requestAnimationFrame(() => sync(false))
    }
    const ro = new ResizeObserver(() => {
      if (!rafId) rafId = window.requestAnimationFrame(() => sync(true))
    })
    ro.observe(scroller)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      if (scrollIdleTimer) window.clearTimeout(scrollIdleTimer)
      stageRef.current?.classList.remove('is-scrolling')
      scrollFreezeRef.current = false
      setScrollFreezeHd(false)
      ro.disconnect()
      scroller.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [scrollContainerRef, viewKey, listView, assets.length, hoverTilt, clearHoverVideo])

  // Silky rAF damped wheel scrolling ONLY for discrete mouse wheel ticks (precision touchpads stay 100% native)
  useEffect(() => {
    const scroller = scrollContainerRef.current
    if (!awake || !scroller) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let animId = 0
    let targetTop = scroller.scrollTop
    let currentTop = scroller.scrollTop
    let wheelAnimating = false

    const stopAnim = () => {
      wheelAnimating = false
      if (animId) {
        window.cancelAnimationFrame(animId)
        animId = 0
      }
    }

    const step = () => {
      animId = 0
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      targetTop = clamp(targetTop, 0, maxScroll)
      const diff = targetTop - currentTop
      if (Math.abs(diff) < 0.75) {
        scroller.scrollTop = targetTop
        currentTop = targetTop
        wheelAnimating = false
        return
      }
      currentTop += diff * 0.25
      scroller.scrollTop = currentTop
      animId = window.requestAnimationFrame(step)
    }

    const onWheel = (e: WheelEvent) => {
      if (reducedMotion.matches || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const target = e.target as HTMLElement | null
      if (target?.closest('.cs-card-lyric-scroll, .cs-context-menu, .cs-toolbar-popup')) return

      // Distinguish discrete stepped mouse wheels (deltaMode === 1 or |deltaY| >= 60) from smooth touchpads
      const isDiscreteWheel = e.deltaMode === 1 || (e.deltaMode === 0 && Math.abs(e.deltaY) >= 60)
      if (!isDiscreteWheel) {
        stopAnim()
        return
      }

      e.preventDefault()
      const linePx = e.deltaMode === 1 ? e.deltaY * 36 : e.deltaY
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      if (!wheelAnimating) {
        currentTop = scroller.scrollTop
        targetTop = currentTop
      } else if (Math.sign(linePx) !== Math.sign(targetTop - currentTop)) {
        // Immediate reversal stop for snappy, non-mushy response
        currentTop = scroller.scrollTop
        targetTop = currentTop
      }
      targetTop = clamp(targetTop + linePx * 1.05, 0, maxScroll)
      wheelAnimating = true
      if (!animId) animId = window.requestAnimationFrame(step)
    }

    const onManualScroll = () => {
      if (!wheelAnimating) {
        currentTop = scroller.scrollTop
        targetTop = currentTop
      }
    }

    scroller.addEventListener('wheel', onWheel, { passive: false })
    scroller.addEventListener('pointerdown', stopAnim, { passive: true })
    scroller.addEventListener('scroll', onManualScroll, { passive: true })
    return () => {
      stopAnim()
      scroller.removeEventListener('wheel', onWheel)
      scroller.removeEventListener('pointerdown', stopAnim)
      scroller.removeEventListener('scroll', onManualScroll)
    }
  }, [awake, scrollContainerRef, viewKey, listView])

  // Fallback width prevents 0-column / 0-mounted cards before first ResizeObserver tick
  const effectiveStageWidth = useMemo(() => {
    if (stageWidth > 0) return stageWidth
    const scrollerW = scrollContainerRef.current?.parentElement?.clientWidth ?? 0
    if (scrollerW > 48) return scrollerW - 40
    if (typeof window !== 'undefined' && window.innerWidth > 0) {
      return Math.max(520, window.innerWidth - 320)
    }
    return 960
  }, [stageWidth, scrollContainerRef])

  useEffect(() => {
    if (effectiveStageWidth <= 0 || listView) return
    const raf = window.requestAnimationFrame(() => setLayoutReady(true))
    return () => window.cancelAnimationFrame(raf)
  }, [effectiveStageWidth, listView])

  const pinnedDimensions = useMemo(() => new Map(), [viewKey, refreshGeneration, arrangeGeneration])
  const measuredDimensions = useRef(mediaDims)
  measuredDimensions.current = mediaDims
  const layoutAssets = useMemo(() => listView ? [] : pinLayoutAssets(assets, measuredDimensions.current, pinnedDimensions),
    [assets, listView, pinnedDimensions])
  const layoutCache = useMemo(() => {
    // Pack the active width before idle prefetch. Reset on workspace resize,
    // zoom or content changes, never on drawer toggles.
    const pack = (width: number) => computeGalleryLayout({
      assets: layoutAssets,
      stageWidth: width,
      scale,
      showCaptions,
      cardSizes,
      mediaDims: {},
      slotMap: allowInternalReorder && bentoScope===undefined ? savedSlotMap : undefined,
      bentoSizes,
      bentoScope: allowInternalReorder ? bentoScope : undefined,
      fillGaps: true, cardFitModes
    }, allowInternalReorder ? manualSlots : undefined)
    // One complete packing per destination. The four dock combinations share
    // the existing bounded LRU, including their spatial lookup indices.
    return createMasonryLayoutCache(width => {
      const layout = pack(width)
      const index = indexViewportItems(layout.ordered)
      return { layout, index, box: (id: string) => layout.positionsById.get(id) }
    })
  }, [drawerWidths, viewKey, layoutAssets, scale, showCaptions, cardSizes, allowInternalReorder, savedSlotMap, bentoSizes, bentoScope, manualSlots, cardFitModes])
  const cachedLayout = useMemo(() => layoutCache.warm(effectiveStageWidth), [layoutCache, effectiveStageWidth])
  const layout = cachedLayout.layout

  useEffect(() => {
    if (!awake || listView || !layoutReady || !layoutAssets.length || drawerWidths.length !== 4) return
    performance.clearMeasures('ir.drawer.layout.warm')
    // The common first interaction changes only the right dock bit.
    const here = drawerBucketRef.current
    const pending = [...new Set([2, 1, 3].map(mask => drawerWidths[here ^ mask]))]
      .filter(width => width !== stageWidthRef.current)
    let idle = 0
    let fallback = 0
    const queue = () => {
      if (!pending.length) return
      if (window.requestIdleCallback) idle = window.requestIdleCallback(warm, { timeout: 600 })
      else fallback = window.setTimeout(warm, 32)
    }
    function warm() {
      if (drawerMoving.current) { queue(); return }
      const width = pending.shift()
      if (width !== undefined) {
        const start = performance.now()
        layoutCache.warm(width)
        performance.measure('ir.drawer.layout.warm', { start, end: performance.now() })
      }
      queue()
    }
    queue()
    return () => {
      if (idle) window.cancelIdleCallback(idle)
      window.clearTimeout(fallback)
    }
  }, [awake, drawerWidths, layoutAssets.length, layoutCache, layoutReady, listView])

  useLayoutEffect(() => {
    const prev = prevDrawerStateRef.current
    prevDrawerStateRef.current = { sidebarOpen, inspectorDocked, inspectorOpen }
    const scroller = scrollContainerRef.current
    if (!prev || listView || !scroller || drawerWidths.length !== 4) return
    const changed = prev.sidebarOpen !== sidebarOpen || prev.inspectorDocked !== inspectorDocked || prev.inspectorOpen !== inspectorOpen
    const destination = drawerWidths[drawerBucket]
    if (destination === stageWidthRef.current || (!changed && !drawerMoving.current)) return
    const stage = stageRef.current
    const duration = document.documentElement.dataset.motionOff === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : DRAWER_TRAVEL_MS

    hoverTilt.reset(true)
    drawerMoving.current = true
    deferThumbnailOverscan(duration)
    if (duration) stage?.classList.add('is-reflowing')

    let settle=0
    const stop=()=>{
      drawerMoving.current=false
      stage?.classList.remove('is-reflowing')
    }
    let cancelCold: (()=>void) | undefined
    const captureDrawerFirstRects = (targetWidth: number) => {
      if (!duration || !stage) {
        cancelDrawerAnimations()
        drawerCards.current = null
        return
      }
      const currentStageRect = stage.getBoundingClientRect()
      const previousLeft = lastStageLeft.current
      // When the left drawer toggles, flex layout shifts .cs-stage immediately before this effect runs.
      // Compensate by the stage's instantaneous shift so FLIP starts from the exact pre-toggle visual position.
      // Vertical travel since the previous toggle belongs to the user's scroll.
      const shiftX = (previousLeft ?? currentStageRect.left) - currentStageRect.left
      const first = new Map<HTMLElement, { left: number; top: number; right: number; bottom: number }>()
      // Use the same device-pixel snapping as card rendering. An interrupted
      // animation or live resize still needs its exact in-flight DOM geometry.
      const settled = !drawerAnimations.current.length && !dragFlipAnimationsRef.current.length &&
        !resizeRef.current && !physicsRef.current.active && !stage.classList.contains('is-staggering')
      for (const card of stage.querySelectorAll<HTMLElement>('.cs-gallery-card')) {
        const box = settled && renderedLayoutRef.current === layoutRef.current ? cachedLayout.box(card.dataset.assetCardId ?? '') : undefined
        const rect = box ? projectedCardRect(box, currentStageRect) : card.getBoundingClientRect()
        const trueRect = {
          left: rect.left + shiftX,
          top: rect.top,
          right: rect.right + shiftX,
          bottom: rect.bottom
        }
        // A shrinking grid can bring overscan rows into view. Cull only after measuring both ends.
        first.set(card, trueRect)
      }
      cancelDrawerAnimations()
      // A wider layout can mount a card that was outside the old overscan.
      // It must enter from the old grid, not appear at its destination behind a moving panel.
      const origin = (id: string) => {
        const box = cachedLayout.box(id)
        if (!box) return
        const rect = projectedCardRect(box, currentStageRect)
        return new DOMRect(rect.left + shiftX, rect.top, rect.width, rect.height)
      }
      drawerCards.current = first.size > 0 ? { width: targetWidth, first, origin } : null
    }

    const commit = (cachedLayoutEntry: typeof cachedLayout) => {
      if (destination === stageWidthRef.current) return
      // The layout can arrive after an idle callback on a cold large grid.
      // Start the motion guard at commit, not at the original click.
      if(inspectorDocked)rightDockShown.current=true
      settle = window.setTimeout(stop, duration)
      deferThumbnailOverscan(duration)
      // Keep currently mounted cards alive through drawer width transition so virtualization
      // never briefly unmounts & remounts visible thumbnails back to grey placeholders.
      if (mountedPathsRef.current.size > 0) {
        const locked = new Set(mountedPathsRef.current)
        setReflowPaths(prev => (prev ? new Set([...prev, ...locked]) : locked))
        if (drawerReflowHoldTimerRef.current) window.clearTimeout(drawerReflowHoldTimerRef.current)
        drawerReflowHoldTimerRef.current = window.setTimeout(() => {
          drawerReflowHoldTimerRef.current = 0
          setReflowPaths(null)
        }, Math.max(120, duration + 90))
      }
  
      captureViewportAnchor(cachedLayoutEntry.layout)
      captureDrawerFirstRects(destination)
      // Synchronously align scroll anchor against the destination cached layout before mounting new width
      const anchor = pendingScrollAnchorRef.current
      if (anchor && cachedLayoutEntry) {
        const nextBox = cachedLayoutEntry.box(String(anchor.assetId))
        if (nextBox) {
          const nextTop = Math.max(0, Math.round(nextBox.y + anchor.deltaY))
          // Mount the destination range now. Apply scrollTop only once the new
          // stage height exists, otherwise the old scroll limit clips deep anchors.
          const height = scroller.clientHeight || window.innerHeight || 900
          const nextWin = { top: nextTop, height, direction: scrollWindowRef.current.direction }
          scrollWindowRef.current = nextWin
          setScrollWindow(nextWin)
        }
      }
      setStageWidth(destination)
    }
    if (destination !== stageWidthRef.current) {
      const start = performance.now()
      const cached = layoutCache.get(destination)
      const end = performance.now()
      const measure = cached ? 'ir.drawer.layout.hit' : 'ir.drawer.layout.miss'
      performance.clearMeasures(measure)
      performance.measure(measure, { start, end })
      const ready = cached ?? (layoutAssets.length <= 512 ? layoutCache.warm(destination) : undefined)
      const firstDock = inspectorDocked && !rightDockShown.current && layoutAssets.length > 512 && duration > 0
      if (ready && !firstDock) commit(ready)
      else {
        // A first click before idle warmup must never build a 20k-item layout inside the input event.
        const finish = () => {
          const started = performance.now()
          const built = ready ?? layoutCache.warm(destination)
          const name=ready?'ir.drawer.layout.activate':'ir.drawer.layout.build'
          performance.clearMeasures(name)
          performance.measure(name,{start:started,end:performance.now()})
          commit(built)
        }
        // requestIdleCallback can run inside the compositor transition.
        // Let the shell finish travel before packing a large cold grid.
        cancelCold=drawerGate.after(finish)
      }
    }
    return () => {
      cancelCold?.()
      window.clearTimeout(settle)
      stop()
    }
  }, [sidebarOpen, inspectorDocked, inspectorOpen, drawerBucket, drawerWidths, layoutCache, listView, scrollContainerRef, hoverTilt])

  const resizeTarget = liveResizeOverride?.target
  const resizingId = liveResizeOverride?.assetId
  const resizePreview = useMemo(() => resizeSource.current && resizeTarget && resizingId != null
    ? previewMasonryResize(resizeSource.current, String(resizingId), resizeTarget)
    : null, [resizeTarget, resizingId])
  const renderedLayout = resizePreview ?? dragPreview ?? frozenDragLayout ?? layout

  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const renderedLayoutRef = useRef(renderedLayout)
  renderedLayoutRef.current = renderedLayout

  const viewportIndex = useMemo(() => {
    const raw = renderedLayout === layout ? cachedLayout.index : indexViewportItems(renderedLayout.ordered)
    return {
      base: cachedLayout,
      length: raw.items.length,
      first: (y: number) => firstViewportItem(raw.bottoms, y),
      at: (i: number) => raw.items[i],
      path: (path: string) => raw.byPath.get(path),
      top: (y: number) => viewportTopAsset(raw, y)
    }
  }, [cachedLayout, layout, renderedLayout])
  const viewportIndexRef = useRef(viewportIndex)
  viewportIndexRef.current = viewportIndex
  useLayoutEffect(() => {
    if (!viewportAssetReader) return
    const read = (top: number) => {
      if (listView) return assets[clamp(Math.floor((top - LIST_HEADER_H) / LIST_ROW_H), 0, assets.length - 1)] ?? null
      return viewportIndex.top(top)
    }
    viewportAssetReader.current = read
    return () => { if (viewportAssetReader.current === read) viewportAssetReader.current = null }
  }, [assets, listView, viewportAssetReader, viewportIndex])
  useEffect(() => {
    if (layout.colCount > 0) {
      onColCountChange?.(layout.colCount)
      onGridChange?.({
        colCount: layout.colCount,
        colWidth: layout.colWidth,
        rowUnit: layout.rowUnit,
        gap: layout.gap
      })
    }
  }, [layout.colCount, layout.colWidth, layout.rowUnit, layout.gap, onColCountChange, onGridChange])
  const consumedSizeEdit = useRef<typeof sizeEdit>(undefined)
  useLayoutEffect(() => {
    if (!sizeEdit || consumedSizeEdit.current === sizeEdit || listView) return
    consumedSizeEdit.current = sizeEdit
    const id = String(sizeEdit.id)
    const box = layout.positionsById.get(id)
    const asset = assets.find(item => item.id === sizeEdit.id)
    if (!box || !asset) return
    const size = sizeEdit.widthPreset
      ? cardWidthPreset(asset, sizeEdit.widthPreset, layout, mediaDims[id], showCaptions ? CAPTION_HEIGHT : 0)
      : sizeEdit.bentoSize !== undefined
      ? (sizeEdit.bentoSize
          ? {
              colSpan: clamp(Math.round(sizeEdit.bentoSize.colSpan), 1, layout.colCount),
              rowSpan: clamp(Math.round(sizeEdit.bentoSize.rowSpan), 2, MAX_MANUAL_ROW_SPAN)
            }
          : null)
      : (sizeEdit.patch ? sizeFromEdit(box, sizeEdit.patch, layout, showCaptions ? CAPTION_HEIGHT : 0) : null)
    const reset = inferBentoSize(asset, scale, null, mediaDims[id], undefined, layout.gap, layout, showCaptions ? CAPTION_HEIGHT : 0)
    const colSpan = Math.min(layout.colCount, size?.colSpan ?? reset.colSpan)
    const target = { col: Math.min(box.col, layout.colCount - colSpan), row: box.row,
      colSpan, rowSpan: size?.rowSpan ?? reset.rowSpan }
    const plan = previewMasonryResize(layout, id, target)
    if (plan) {
      if (sizeEdit.widthPreset && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const viewport = scrollContainerRef.current?.getBoundingClientRect()
        if (viewport && stageRef.current && !drawerMoving.current) {
          const first = new Map<HTMLElement, { left: number; top: number; right: number; bottom: number }>()
          for (const card of stageRef.current.querySelectorAll<HTMLElement>('.cs-gallery-card')) {
            const rect = card.getBoundingClientRect()
            if (intersectsDrawerViewport(rect, viewport)) first.set(card, rect)
          }
          cancelDrawerAnimations()
          drawerCards.current = { width: stageWidth, first }
        }
      }
      onCommitSlotMapRef.current({ size: { id, value: size } })
    }
  }, [sizeEdit, layout, assets, listView, showCaptions, scale, mediaDims, scrollContainerRef, stageWidth])

  // Restore persisted startup scroll position once before paint when the gallery stage height is ready
  useLayoutEffect(() => {
    if (initialScrollTop == null || initialScrollTop <= 0) return
    const scroller = scrollContainerRef.current
    if (!scroller) return
    if (assets.length === 0) {
      onInitialScrollRestoredRef.current?.()
      return
    }
    if (!listView && (stageWidth <= 0 || layout.totalHeight <= 0)) return
    const viewportHeight = scroller.clientHeight || window.innerHeight || 900
    const contentHeight = listView ? LIST_HEADER_H + assets.length * LIST_ROW_H : layout.totalHeight
    const maxScroll = Math.max(0, Math.max(scroller.scrollHeight, contentHeight) - viewportHeight)
    const applied = Math.max(0, Math.min(Math.round(initialScrollTop), maxScroll))
    scroller.scrollTop = applied
    setScrollWindow({ top: applied, height: viewportHeight, direction: 0 })
    onInitialScrollRestoredRef.current?.()
  }, [initialScrollTop, listView, layout.totalHeight, assets.length, stageWidth, scrollContainerRef])

  // Synchronously align viewport scrollTop to the anchored visible card BEFORE browser paint (zero row jump!)
  useLayoutEffect(() => {
    if (frozenDragLayout) return
    const anchor = pendingScrollAnchorRef.current
    if (!anchor || listView) return
    const scroller = scrollContainerRef.current
    if (!scroller) return
    const newBox = cachedLayout.box(String(anchor.assetId))
    pendingScrollAnchorRef.current = null
    if (!newBox) return
    const nextTop = Math.max(0, Math.round(newBox.y + anchor.deltaY))
    scroller.scrollTop = nextTop
    const height = scroller.clientHeight || window.innerHeight || 900
    const applied = scroller.scrollTop
    dockAnchor.current = { id: anchor.assetId, top: applied, view: viewKey }
    setScrollWindow(previous => previous.top === applied && previous.height === height
      ? previous : { ...previous, top: applied, height })
  }, [layout, listView, scrollContainerRef, frozenDragLayout])
  useLayoutEffect(() => {
    const stageRect = stageRef.current?.getBoundingClientRect()
    const pending = drawerCards.current
    if (pending && pending.width === stageWidth) {
      drawerCards.current = null
      const viewport = scrollContainerRef.current?.getBoundingClientRect()
      if (viewport) {
        if (pending.origin && stageRef.current) {
          for (const card of stageRef.current.querySelectorAll<HTMLElement>('.cs-gallery-card')) {
            if (pending.first.has(card)) continue
            const rect = pending.origin(card.dataset.assetCardId ?? '')
            if (rect) pending.first.set(card, rect)
          }
        }
        const moves = Array.from(pending.first).flatMap(([card, first]) => {
          if (!card.isConnected) return []
          const box = stageRect && drawerMoving.current && renderedLayoutRef.current === layout
            ? cachedLayout.box(card.dataset.assetCardId ?? '') : undefined
          const last = box && stageRect ? projectedCardRect(box, stageRect) : card.getBoundingClientRect()
          if (!intersectsDrawerViewport(first, viewport) && !intersectsDrawerViewport(last, viewport)) return []
          const { x, y } = drawerCardOffset(first, last)
          if (!last.width || !last.height) return []
          const sx = (first.right - first.left) / last.width
          const sy = (first.bottom - first.top) / last.height
          return Math.abs(x) > 0.5 || Math.abs(y) > 0.5 || sx !== 1 || sy !== 1 ? [{ card, x, y, sx, sy }] : []
        })
        drawerAnimations.current = moves.map(({ card, x, y, sx, sy }) => {
          const targetTransform = card.style.transform || 'none'
          const animation = card.animate([
            { transformOrigin: "0 0", transform: `translate3d(${x}px, ${y}px, 0) ${targetTransform} scale(${sx}, ${sy})` },
            { transformOrigin: "0 0", transform: `translate3d(0px, 0px, 0) ${targetTransform} scale(1, 1)` }
          ], { duration: DRAWER_TRAVEL_MS, easing: DRAWER_TRAVEL_EASE, fill: 'backwards' })
          animation.onfinish = () => {
            const idx = drawerAnimations.current.indexOf(animation)
            if (idx >= 0) drawerAnimations.current.splice(idx, 1)
          }
          return animation
        })
      }
    }
    if (stageRect) lastStageLeft.current = stageRect.left
  }, [stageWidth, layout, sidebarOpen, inspectorDocked, inspectorOpen, scrollContainerRef])

  // Mount the directional prefetch range plus one quantization step.
  const activeMasonry = useMemo(() => {
    if (listView) return { items: [], visible: new Set<string>() }
    const ahead = scrollWindow.height * THUMBNAIL_PREFETCH_SCREENS + SCROLL_QUANTUM
    const minY = scrollWindow.top - (scrollWindow.direction <= 0 ? ahead : SCROLL_QUANTUM)
    const maxY = scrollWindow.top + scrollWindow.height + (scrollWindow.direction >= 0 ? ahead : SCROLL_QUANTUM)
    const visible = new Set<string>()
    const items = []
    for (let i = viewportIndex.first(minY); i < viewportIndex.length; i++) {
      const item = viewportIndex.at(i)
      if (item.box.y > maxY) break
      if (item.box.y + item.box.h <= minY) continue
      items.push(item)
      visible.add(item.asset.path)
    }
    const additionallyMounted = new Set(reflowPaths)
    if (dragFrozenPaths) {
      for (const path of dragFrozenPaths) additionallyMounted.add(path)
    }
    if (draggingPath) additionallyMounted.add(draggingPath)
    if (locatePinnedPath) additionallyMounted.add(locatePinnedPath)
    for (const path of additionallyMounted) {
      if (visible.has(path)) continue
      const item = viewportIndex.path(path)
      if (item) items.push(item)
    }
    // Keep DOM child order strictly deterministic by asset.id so preview/reorder updates
    // only change GPU transforms and never trigger React insertBefore() node moves or image flashes.
    items.sort((a, b) => a.asset.id - b.asset.id)
    return { items, visible }
  }, [viewportIndex, scrollWindow.top, scrollWindow.height, scrollWindow.direction, listView, draggingPath, dragFrozenPaths, reflowPaths, locatePinnedPath])

  // Gentle 360ms GPU-only WAAPI FLIP for sibling cards making way during drag reordering
  useLayoutEffect(() => {
    const firstMap = dragFlipFirstRef.current
    if (!firstMap) return
    dragFlipFirstRef.current = null
    if (
      document.documentElement.dataset.motionOff === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }
    const nextAnimations: Animation[] = []
    // Read sibling geometry before starting any animation that invalidates style.
    const positions = Array.from(firstMap).flatMap(([card, first]) =>
      card.isConnected && !card.classList.contains('dragging-slot')
        ? [{ card, first, last: card.getBoundingClientRect() }] : [])
    for (const { card, first, last } of positions) {
      const dx = first.left - last.left
      const dy = first.top - last.top
      if (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75) continue
      const targetTransform = card.style.transform || 'none'
      const animation = card.animate(
        [
          { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) ${targetTransform}` },
          { transform: `translate3d(0px, 0px, 0) ${targetTransform}` }
        ],
        { duration: DRAG_FLIP_DURATION_MS, easing: DRAG_FLIP_EASE }
      )
      animation.onfinish = () => {
        const idx = dragFlipAnimationsRef.current.indexOf(animation)
        if (idx >= 0) dragFlipAnimationsRef.current.splice(idx, 1)
      }
      nextAnimations.push(animation)
    }
    dragFlipAnimationsRef.current = nextAnimations
  }, [dragPreview, layout])

  // Smoothly scroll to center the currently inspected asset & trigger a subtle 1.2s highlight pulse
  useEffect(() => {
    if (!locateRequest || locateRequest.nonce === handledLocateNonceRef.current) return
    const scroller = scrollContainerRef.current
    if (!scroller) return

    let targetTop: number | null = null
    let targetPath = locateRequest.assetPath
    let targetId = locateRequest.assetId

    if (listView) {
      const idx = assets.findIndex(a => a.path === locateRequest.assetPath || a.id === locateRequest.assetId)
      if (idx < 0) return
      const viewportH = scroller.clientHeight || window.innerHeight || 800
      const maxScroll = Math.max(0, Math.max(scroller.scrollHeight, LIST_HEADER_H + assets.length * LIST_ROW_H) - viewportH)
      const y = LIST_HEADER_H + idx * LIST_ROW_H
      targetTop = Math.max(0, Math.min(maxScroll, Math.round(y - (viewportH - LIST_ROW_H) / 2)))
      targetPath = assets[idx].path
      targetId = assets[idx].id
    } else {
      const box =
        layout.positions.get(locateRequest.assetPath) ??
        layout.positionsById.get(String(locateRequest.assetId))
      if (!box) return
      const viewportH = scroller.clientHeight || window.innerHeight || 800
      const contentH = Math.max(scroller.scrollHeight, layout.totalHeight)
      const maxScroll = Math.max(0, contentH - viewportH)
      targetTop = Math.max(0, Math.min(maxScroll, Math.round(box.y - (viewportH - box.h) / 2)))
    }

    handledLocateNonceRef.current = locateRequest.nonce
    onLocateHandled?.(locateRequest.nonce)

    const reducedMotion =
      document.documentElement.dataset.motionOff === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    locateArriveCleanupRef.current?.()
    locateArriveCleanupRef.current = null
    if (locatePulseTimerRef.current !== undefined) {
      window.clearTimeout(locatePulseTimerRef.current)
      locatePulseTimerRef.current = undefined
    }

    setLocatePinnedPath(targetPath)
    setLocatedAssetId(null)

    const startPulse = () => {
      locateArriveCleanupRef.current?.()
      locateArriveCleanupRef.current = null
      window.requestAnimationFrame(() => setLocatedAssetId(targetId))
      if (locatePulseTimerRef.current !== undefined) window.clearTimeout(locatePulseTimerRef.current)
      locatePulseTimerRef.current = window.setTimeout(() => {
        locatePulseTimerRef.current = undefined
        setLocatedAssetId(curr => (curr === targetId ? null : curr))
        setLocatePinnedPath(curr => (curr === targetPath ? null : curr))
      }, 1280)
    }

    const scrollDist = Math.abs(targetTop - scroller.scrollTop)
    const viewportH = scroller.clientHeight || window.innerHeight || 800
    const nextQuantized = Math.floor(targetTop / SCROLL_QUANTUM) * SCROLL_QUANTUM
    setScrollWindow(prev => ({
      top: nextQuantized,
      height: viewportH,
      direction: targetTop! >= prev.top ? 1 : -1
    }))

    if (reducedMotion || scrollDist <= 480) {
      scroller.scrollTo({ top: targetTop, behavior: reducedMotion ? 'auto' : 'smooth' })
      startPulse()
    } else {
      let fired = false
      const onArrive = () => {
        if (fired) return
        fired = true
        startPulse()
      }
      const onScrollProgress = () => {
        if (Math.abs(scroller.scrollTop - targetTop!) <= 120) onArrive()
      }
      const fallbackMs = Math.min(680, Math.max(180, Math.round(scrollDist / 16)))
      const arriveTimer = window.setTimeout(onArrive, fallbackMs)
      scroller.addEventListener('scroll', onScrollProgress, { passive: true })
      scroller.addEventListener('scrollend', onArrive, { once: true })
      locateArriveCleanupRef.current = () => {
        window.clearTimeout(arriveTimer)
        scroller.removeEventListener('scroll', onScrollProgress)
        scroller.removeEventListener('scrollend', onArrive)
      }
      scroller.scrollTo({ top: targetTop, behavior: 'smooth' })
    }
  }, [locateRequest, listView, assets, layout, scrollContainerRef, onLocateHandled])
  useLayoutEffect(() => { mountedPathsRef.current = activeMasonry.visible }, [activeMasonry.visible])
  useEffect(() => {
    if (assets.length > 0 && (listView || (stageWidth > 0 && activeMasonry.items.length > 0))) onInitialCardsMounted?.()
  }, [assets.length, listView, stageWidth, activeMasonry.items.length, onInitialCardsMounted])
  const visibleMasonryItems = activeMasonry.items
  // Virtualized List slice: only mount visible rows
  const listKind = useMemo(() => listView ? galleryListKind(assets) : 'visual', [assets, listView])
  const visibleListSlice = useMemo(() => {
    if (!listView) return { start: 0, items: [] as Asset[] }
    const ahead = scrollWindow.height * THUMBNAIL_PREFETCH_SCREENS + SCROLL_QUANTUM
    const before = scrollWindow.direction <= 0 ? ahead : SCROLL_QUANTUM
    const after = scrollWindow.direction >= 0 ? ahead : SCROLL_QUANTUM
    const start = Math.max(0, Math.floor((scrollWindow.top - LIST_HEADER_H - before) / LIST_ROW_H))
    const end = Math.min(assets.length, Math.ceil((scrollWindow.top - LIST_HEADER_H + scrollWindow.height + after) / LIST_ROW_H))
    return { start, items: assets.slice(start, end) }
  }, [assets, scrollWindow.top, scrollWindow.height, scrollWindow.direction, listView])

  // Limit artwork discovery to the mounted window, including the normal overscan.
  // Rapid scrolling discards intermediate windows before asking the host to read tags.
  useEffect(() => {
    if (!onRequestAudioMetadata || scrollFreezeHd) return
    const ids: number[] = []
    if (listView) {
      for (const asset of visibleListSlice.items) if (asset.kind === 'audio') ids.push(asset.id)
    } else {
      for (const { asset } of visibleMasonryItems) if (asset.kind === 'audio') ids.push(asset.id)
    }
    if (!ids.length) return
    const timer = window.setTimeout(() => onRequestAudioMetadata(ids), 60)
    return () => window.clearTimeout(timer)
  }, [listView, visibleListSlice, visibleMasonryItems, scrollFreezeHd, onRequestAudioMetadata])

  useEffect(() => {
    scheduleThumbnailViewportScan(scrollContainerRef.current)
  }, [layoutResetKey, viewKey, listView, renderedLayout, scrollContainerRef])
  const videoMetaSeen = useRef(new Set<string>())
  const [videoDuration, setVideoDuration] = useState<Record<string, number>>({})
  const videoMetaReporter = useRef(onReportMediaDims)
  videoMetaReporter.current = onReportMediaDims
  useEffect(() => {
    if (listView || scrollFreezeHd) return
    let disposed = false
    const timer = window.setTimeout(async () => {
      for (const { asset, box } of visibleMasonryItems) {
        if (disposed || scrollFreezeRef.current) break
        if (box.y + box.h < scrollWindow.top || box.y > scrollWindow.top + scrollWindow.height || asset.kind !== 'video') continue
        const key = asset.thumbUrl ?? asset.path
        if (videoMetaSeen.current.has(key)) continue
        videoMetaSeen.current.add(key)
        try {
          const meta = await invoke<{ width: number; height: number; seconds: number } | null>('videoCardMetadata', { id: asset.id })
          if (meta?.width && meta.height && (meta.width !== asset.width || meta.height !== asset.height)) {
            videoMetaReporter.current(asset.id, meta.width, meta.height)
          }
          if (meta?.seconds) setVideoDuration(old => ({ ...old, [key]: meta.seconds }))
        } catch { /* unsupported files keep their poster and metadata fallback */ }
      }
    }, 150)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [listView, scrollFreezeHd, scrollWindow, visibleMasonryItems])

  // Mutable frozen-column 3D drag + external drag handoff state
  const physicsRef = useRef<{
    active: boolean
    started: boolean
    pointerId: number
    asset: Asset | null
    previewSrc?: string
    fitMode: 'cover' | 'contain'
    focalPoint?: FocalPoint
    startX: number
    startY: number
    offsetX: number
    offsetY: number
    width: number
    height: number
    targetX: number
    targetY: number
    overOrb: boolean
    dragStartSnapshot: DragStartSnapshot | null
    committedTargetKey?: string
    pendingHitKey?: string
    pendingTargetKey?: string
    dwellTimer: number
    preview: MasonryDropPlan | null
    rafId: number
  }>({
    active: false, started: false, pointerId: -1, asset: null,
    previewSrc: undefined, fitMode: 'cover', focalPoint: undefined,
    startX: 0, startY: 0, offsetX: 0, offsetY: 0, width: 0, height: 0,
    targetX: 0, targetY: 0,
    overOrb: false, dragStartSnapshot: null, dwellTimer: 0, preview: null, rafId: 0
  })

  const resizeRef = useRef<{
    pointerId: number; assetId: number; mode: ResizeHandle; startX: number; startY: number
    source: CardBox; scope: string; aspect?: number; latest?: LiveResizeState
  } | null>(null)

  useEffect(() => {
    let frame = 0
    const update = (e: PointerEvent) => {
      const r = resizeRef.current
      const frozen = resizeSource.current
      if (!r || !frozen || e.pointerId !== r.pointerId) return
      const metrics = computeResizeMetrics(frozen, r.source, r.mode, e.clientX - r.startX, e.clientY - r.startY,
        e.shiftKey ? r.aspect : undefined)
      const prev = r.latest?.target
      const next = metrics.target
      const target = prev && prev.col === next.col && prev.row === next.row && prev.colSpan === next.colSpan &&
        prev.rowSpan === next.rowSpan ? prev : next
      r.latest = { ...metrics, assetId: r.assetId, target,
        hud: { x: e.clientX + 16, y: e.clientY - 14, text: target.colSpan + ' × ' + target.rowSpan + ui(" 格") } }
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        setLiveResizeOverride(resizeRef.current?.latest ?? null)
      })
    }
    const finish = (commit: boolean) => {
      const r = resizeRef.current
      const frozen = resizeSource.current
      if (!r) return
      resizeRef.current = null
      resizeSource.current = null
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      setLiveResizeOverride(null)
      const next = r.latest?.target
      if (commit && frozen && next && r.scope === scopeKeyRef.current &&
          frozen.colCount === layoutRef.current.colCount && frozen.colWidth === layoutRef.current.colWidth &&
          (next.row !== r.source.row || next.col !== r.source.col ||
           next.colSpan !== r.source.colSpan || next.rowSpan !== r.source.rowSpan)) {
        const id = String(r.assetId)
        const plan = previewMasonryResize(frozen, id, next)
        if (plan) onCommitSlotMapRef.current({ size: { id, value: { colSpan: next.colSpan, rowSpan: next.rowSpan } } })
      }
      window.setTimeout(() => { suppressClickRef.current = false }, 50)
    }
    const up = (e: PointerEvent) => {
      if (resizeRef.current?.pointerId !== e.pointerId || e.button !== 0) return
      update(e)
      finish(true)
    }
    const cancel = () => finish(false)
    window.addEventListener('pointermove', update, { passive: true })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', update)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [])

  // Rubber-band multi-select on blank canvas space
  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container || listView) return

    let active = false
    let startX = 0
    let startY = 0
    let pointerId = -1
    let selectionLayout: typeof cachedLayout | undefined
    let select: ReturnType<typeof createGalleryRubberSelection> | undefined

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return
      const target = e.target as HTMLElement
      if (target.closest('.cs-gallery-card, button, input, .cs-floating-bar, .cs-subfolder-bar')) return
      active = true
      pointerId = e.pointerId
      startX = e.clientX
      startY = e.clientY
    }

    const onMove = (e: PointerEvent) => {
      if (!active || e.pointerId !== pointerId) return
      if ((e.buttons & 1) === 0) { finish(); return }
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      if (Math.hypot(dx, dy) < 6) return

      const left = Math.min(startX, e.clientX)
      const top = Math.min(startY, e.clientY)
      const width = Math.abs(dx)
      const height = Math.abs(dy)
      const rect = { left, top, width, height }
      setRubberRect(rect)

      const stageEl = stageRef.current
      if (!stageEl) return
      const base = viewportIndexRef.current.base
      if (!select || selectionLayout !== base) {
        selectionLayout = base
        select = createGalleryRubberSelection(base)
      }
      onMultiSelectRef.current(select(rect, stageEl.getBoundingClientRect()))
    }

    const finish = () => {
      if (!active) return
      active = false
      pointerId = -1
      selectionLayout = undefined
      select = undefined
      setRubberRect(null)
    }

    container.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    return () => {
      container.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
    }
  }, [scrollContainerRef, listView])

  // Internal layout preview and the existing window-edge external drag handoff.
  useEffect(() => {
    let pendingPointer: PointerEvent | null = null
    const cancelPreviewFrame = () => {
      pendingPointer = null
      if (physicsRef.current.rafId) {
        window.cancelAnimationFrame(physicsRef.current.rafId)
        physicsRef.current.rafId = 0
      }
    }

    const clearDwellTimer = () => {
      const p = physicsRef.current
      if (p.dwellTimer) {
        window.clearTimeout(p.dwellTimer)
        p.dwellTimer = 0
      }
      p.pendingHitKey = undefined
      p.pendingTargetKey = undefined
    }

    const captureSiblingFlipPositions = (draggedAssetId: number) => {
      const stageEl = stageRef.current
      if (!stageEl) return
      const first = new Map<HTMLElement, { left: number; top: number }>()
      // Measure live visual positions BEFORE canceling in-flight WAAPI animations so
      // mid-flight cards seamlessly re-target without snapping.
      for (const card of stageEl.querySelectorAll<HTMLElement>('.cs-gallery-card')) {
        if (card.dataset.assetCardId === String(draggedAssetId)) continue
        const rect = card.getBoundingClientRect()
        first.set(card, { left: rect.left, top: rect.top })
      }
      cancelDragFlipAnimations()
      dragFlipFirstRef.current = first.size > 0 ? first : null
    }

    const triggerExternalDrag = (asset: Asset) => {
      cancelPreviewFrame()
      clearDwellTimer()
      cancelDragFlipAnimations()
      dragFlipFirstRef.current = null
      physicsRef.current.active = false
      physicsRef.current.started = false
      physicsRef.current.pointerId = -1
      physicsRef.current.asset = null
      physicsRef.current.overOrb = false
      physicsRef.current.dragStartSnapshot = null
      physicsRef.current.committedTargetKey = undefined
      physicsRef.current.preview = null
      onOrbDropActiveRef.current(false)
      setGhost(null)
      setDraggingPath(null)
      setDragFrozenPaths(null)
      setFrozenDragLayout(null)
      setDragPreview(null)
      suppressClickRef.current = true

      const ids=selectionRef.current.has(asset.path)
        ?assetsRef.current.filter(a=>selectionRef.current.has(a.path)).map(a=>a.id):[asset.id]
      void invoke('beginExternalFileDrag', { assetId: asset.id, ids })
        .catch(error => onExternalDragErrorRef.current(error instanceof Error ? error.message : ui("无法开始外部文件拖拽")))
        .finally(() => {
          window.setTimeout(() => { suppressClickRef.current = false }, 420)
        })
    }

    const paintGhost = (x: number, y: number, overOrb: boolean) => {
      const ghost = ghostRef.current
      if (ghost) {
        ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${overOrb ? 0.56 : 1})`
      }
    }

    const finalizeDrag = (commit: boolean) => {
      const p = physicsRef.current
      if (!p.active) return

      cancelPreviewFrame()
      clearDwellTimer()
      const wasStarted = p.started
      const draggedAsset = p.asset
      const droppedOnOrb = p.overOrb
      const snap = p.dragStartSnapshot
      commit = commit && (!snap || snap.scopeKey === scopeKeyRef.current)
      // Preview already runs planLiveMasonryDrop (unified preview === commit).
      // Never run a second conflicting compaction pass on drop!
      const finalPreview = commit && snap && p.preview && snap.grid.layout.colWidth === layoutRef.current.colWidth &&
        snap.grid.layout.colCount === layoutRef.current.colCount ? p.preview : null
      if (wasStarted && draggedAsset) {
        captureSiblingFlipPositions(draggedAsset.id)
      } else {
        cancelDragFlipAnimations()
        dragFlipFirstRef.current = null
      }
      setFrozenDragLayout(null)

      p.active = false
      p.started = false
      p.pointerId = -1
      p.asset = null
      p.overOrb = false
      p.dragStartSnapshot = null
      p.committedTargetKey = undefined
      p.preview = null
      onOrbDropActiveRef.current(false)

      if (!wasStarted || !draggedAsset) {
        setDragFrozenPaths(null)
        return
      }

      if (commit && droppedOnOrb) {
        onDropOnOrbRef.current(draggedAsset)
        setGhost(null)
        setDraggingPath(null)
        setDragFrozenPaths(null)
        setDragPreview(null)
        setCoverDropTargetPath(null)
        coverDropTargetRef.current = null
        window.setTimeout(() => { suppressClickRef.current = false }, 40)
        return
      }

      // Drop image card onto an audio card -> assign custom audio cover
      if (commit && draggedAsset.kind === 'image' && coverDropTargetRef.current) {
        const audioTarget = assetsRef.current.find(a => a.path === coverDropTargetRef.current && a.kind === 'audio')
        setCoverDropTargetPath(null)
        coverDropTargetRef.current = null
        if (audioTarget) {
          onDropImageOnAudioRef.current(draggedAsset, audioTarget)
          setGhost(null)
          setDraggingPath(null)
          setDragFrozenPaths(null)
          setDragPreview(null)
          window.setTimeout(() => { suppressClickRef.current = false }, 40)
          return
        }
      }
      setCoverDropTargetPath(null)
      coverDropTargetRef.current = null

      const targetBox = finalPreview?.placeholder ?? layoutRef.current.positions.get(draggedAsset.path)
      if (finalPreview && snap && finalPreview.ordered !== snap.grid.layout.ordered) {
        const {bentoSizes,allowInternalReorder}=manualRef.current
        const exchange=finalPreview.swapId
          ?exchangeSlots(snap.grid.layout,snap.grid.id,finalPreview.swapId,bentoSizes)
          :moveToFreeSlot(snap.grid.layout,snap.grid.id,finalPreview.placeholder)
        onCommitSlotMapRef.current({exchange,keepSaved:allowInternalReorder})
      }
      setDragPreview(null)

      const stageEl = stageRef.current
      const ghostEl = ghostRef.current

      if (stageEl && targetBox && ghostEl) {
        const stageRect = stageEl.getBoundingClientRect()
        const targetX = stageRect.left + targetBox.x
        const targetY = stageRect.top + targetBox.y
        setGhost(curr => (curr ? { ...curr, settling: true } : null))
        window.requestAnimationFrame(() => {
          if (ghostRef.current) {
            const el=ghostRef.current
            const sx=targetBox.w/(el.offsetWidth||targetBox.w)
            const sy=targetBox.h/(el.offsetHeight||targetBox.h)
            el.style.transformOrigin='0 0'
            el.style.transform='translate3d('+targetX+'px, '+targetY+'px, 0) rotate(0deg) scale('+sx+', '+sy+')'
            ghostRef.current.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.24)'
          }
        })
        if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current)
        settleTimerRef.current = window.setTimeout(() => {
          setGhost(null)
          setDraggingPath(null)
          setDragFrozenPaths(null)
          setDragPreview(null)
          suppressClickRef.current = false
        }, 235)
      } else {
        setGhost(null)
        setDraggingPath(null)
        setDragFrozenPaths(null)
        setDragPreview(null)
        window.setTimeout(() => { suppressClickRef.current = false }, 40)
      }
    }

    const updateDrag = (e: PointerEvent, releasing = false) => {
      const p = physicsRef.current
      if (!p.active || e.pointerId !== p.pointerId || !p.asset) return

      if (!releasing && (e.buttons & 1) === 0 && p.started) {
        finalizeDrag(false)
        return
      }

      const dx = e.clientX - p.startX
      const dy = e.clientY - p.startY

      if (!p.started) {
        if (releasing || Math.hypot(dx, dy) < DRAG_THRESHOLD) return

        // Immediately freeze hover tilt & force-release any hover video decoder before dragging
        p.started = true
        suppressClickRef.current = true
        clearHoverVideo()
        setScrubState(null)

        p.targetX = e.clientX - p.offsetX
        p.targetY = e.clientY - p.offsetY
        clearDwellTimer()
        p.overOrb = false

        const currentLayout = layoutRef.current
        const grid = startMasonryDrag(currentLayout, String(p.asset.id))
        if (grid) {
          p.dragStartSnapshot = { scopeKey: scopeKeyRef.current, grid }
          p.committedTargetKey = `${grid.source.col}:${grid.source.row}`
          setFrozenDragLayout(currentLayout)
        } else {
          p.committedTargetKey = undefined
        }

        // Freeze currently mounted cards for the entire drag session so sibling cards
        // never unmount/remount or reset thumbnail readiness while making way.
        const frozenPaths = new Set<string>(mountedPathsRef.current)
        if (stageRef.current) {
          for (const el of stageRef.current.querySelectorAll<HTMLElement>('.cs-gallery-card[data-asset-path]')) {
            const path = el.dataset.assetPath
            if (path) frozenPaths.add(path)
          }
        }
        frozenPaths.add(p.asset.path)
        setDragFrozenPaths(frozenPaths)

        let livePreviewSrc = p.previewSrc
        const liveCardEl = stageRef.current?.querySelector<HTMLElement>(`.cs-gallery-card[data-asset-card-id="${p.asset.id}"]`)
        if (liveCardEl) {
          const readyImg =
            liveCardEl.querySelector<HTMLImageElement>('img[data-thumb-ready="1"]') ??
            liveCardEl.querySelector<HTMLImageElement>('.cs-video-fallback-poster img') ??
            liveCardEl.querySelector<HTMLImageElement>('img')
          const resolved = readyImg?.currentSrc || readyImg?.getAttribute('src') || undefined
          if (resolved && (!readyImg || readyImg.complete || readyImg.naturalWidth > 0)) {
            livePreviewSrc = resolved
          }
        }
        if (!livePreviewSrc && p.asset.kind !== 'audio' && p.asset.thumbUrl) {
          const dprNow = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1)
          const canonical = viewportThumbnailUrl(
            p.asset.thumbUrl,
            p.asset.kind === 'image' || p.asset.kind === 'video' ? Math.max(p.width, p.height) : 0,
            dprNow,
            p.asset.sizeBytes
          )
          livePreviewSrc = getVerifiedThumbnail(canonical) ?? canonical
        }

        setDraggingPath(p.asset.path)
        setGhost({
          asset: p.asset,
          previewSrc: livePreviewSrc,
          fitMode: p.fitMode,
          focalPoint: p.focalPoint,
          width: p.width,
          height: p.height,
          initX: p.targetX,
          initY: p.targetY,
          settling: false
        })
      }

      // Dragging outside window edges seamlessly hands off to native Windows Copy-only FileDrop
      if (!releasing && (e.clientX <= 4 || e.clientY <= 4 || e.clientX >= window.innerWidth - 4 || e.clientY >= window.innerHeight - 4)) {
        triggerExternalDrag(p.asset)
        return
      }

      p.targetX = e.clientX - p.offsetX
      p.targetY = e.clientY - p.offsetY

      if (toolbarCollapsedRef.current && orbRef.current) {
        const oRect = orbRef.current.getBoundingClientRect()
        const pad = 20
        const hitOrb =
          e.clientX >= oRect.left - pad &&
          e.clientX <= oRect.right + pad &&
          e.clientY >= oRect.top - pad &&
          e.clientY <= oRect.bottom + pad
        if (hitOrb !== p.overOrb) {
          paintGhost(p.targetX, p.targetY, hitOrb)
          p.overOrb = hitOrb
          onOrbDropActiveRef.current(hitOrb)
        }
        if (hitOrb) {
          clearDwellTimer()
          p.committedTargetKey = undefined
          p.preview = null
          setDragPreview(null)
          return
        }
      } else if (p.overOrb) {
        p.overOrb = false
        paintGhost(p.targetX, p.targetY, false)
        onOrbDropActiveRef.current(false)
      }

      const snap = p.dragStartSnapshot
      const stageEl = stageRef.current
      if (!snap || !stageEl) return

      const stageRect = stageEl.getBoundingClientRect()
      // Use live pointer coordinates inside stage for crisp, accurate multi-column hit testing
      const pointerRelX = e.clientX - stageRect.left
      const pointerRelY = e.clientY - stageRect.top

      // Detect dragging an image card over an audio card to assign custom cover
      if (p.asset.kind === 'image' && e.altKey) {
        let hitAudioPath: string | null = null
        const curPos = snap.grid.layout.positions
        for (const item of assetsRef.current) {
          if (item.kind !== 'audio') continue
          const ab = curPos.get(item.path)
          if (!ab) continue
          if (
            pointerRelX >= ab.x &&
            pointerRelX <= ab.x + ab.w &&
            pointerRelY >= ab.y &&
            pointerRelY <= ab.y + ab.h
          ) {
            hitAudioPath = item.path
            break
          }
        }
        if (hitAudioPath !== coverDropTargetRef.current) {
          coverDropTargetRef.current = hitAudioPath
          setCoverDropTargetPath(hitAudioPath)
        }
        if (hitAudioPath) {
          clearDwellTimer()
          p.committedTargetKey = undefined
          p.preview = null
          setDragPreview(null)
          return
        }
      } else if (coverDropTargetRef.current) {
        coverDropTargetRef.current = null
        setCoverDropTargetPath(null)
      }

      const ghostLeft = pointerRelX - p.offsetX
      const ghostTop = pointerRelY - p.offsetY
      const coreHit = pickMasonryDragTarget(snap.grid, ghostLeft, ghostTop, pointerRelX, pointerRelY, true)
      // Returning to the source cancels a swap even after a preview.
      if(!coreHit||coreHit.hitId==='origin'){
        clearDwellTimer()
        if(p.preview){
          captureSiblingFlipPositions(p.asset.id)
          p.preview=null
          p.committedTargetKey=undefined
          setDragPreview(null)
        }
        return
      }

      // On pointer release, honor the live pointer target immediately if it has moved to a valid new slot
      // so fast drag-and-drop gestures never discard the user's final drop intent.
      if (releasing) {
        clearDwellTimer()
        if (coreHit.target.key !== p.committedTargetKey) {
          p.committedTargetKey = coreHit.target.key
          p.preview = planLiveMasonryDrop(snap.grid, coreHit.target, coreHit.pointerRow)
        }
        return
      }

      if (coreHit.target.key === p.committedTargetKey) {
        clearDwellTimer()
        return
      }

      const hitKey = `${coreHit.target.key}:${coreHit.hitId}`
      if (hitKey === p.pendingHitKey) return

      clearDwellTimer()
      p.pendingHitKey = hitKey
      p.pendingTargetKey = coreHit.target.key
      const target = coreHit.target
      const pointerRow = coreHit.pointerRow
      const draggedId = p.asset.id

      p.dwellTimer = window.setTimeout(() => {
        const cur = physicsRef.current
        if (
          !cur.active ||
          !cur.started ||
          cur.pendingHitKey !== hitKey ||
          cur.dragStartSnapshot !== snap ||
          cur.overOrb ||
          coverDropTargetRef.current
        ) {
          return
        }
        cur.dwellTimer = 0
        cur.pendingHitKey = undefined
        cur.pendingTargetKey = undefined
        cur.committedTargetKey = target.key
        captureSiblingFlipPositions(draggedId)
        const plan = planLiveMasonryDrop(snap.grid, target, pointerRow)
        cur.preview = plan
        setDragPreview(plan)
      }, DRAG_DWELL_MS)
    }

    const onWindowPointerMove = (e: PointerEvent) => {
      const p = physicsRef.current
      if (!p.active || e.pointerId !== p.pointerId) return
      if (p.started) paintGhost(e.clientX - p.offsetX, e.clientY - p.offsetY, p.overOrb)
      pendingPointer = e
      if (p.rafId) return
      p.rafId = window.requestAnimationFrame(() => {
        p.rafId = 0
        const latest = pendingPointer
        pendingPointer = null
        if (latest) updateDrag(latest)
      })
    }
    const onWindowPointerUp = (e: PointerEvent) => {
      if (!physicsRef.current.active || e.pointerId !== physicsRef.current.pointerId || e.button !== 0) return
      cancelPreviewFrame()
      updateDrag(e, true)
      finalizeDrag(true)
    }
    const cancelDrag = () => finalizeDrag(false)
    const cancelWithEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !physicsRef.current.started) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancelDrag()
    }

    window.addEventListener('keydown', cancelWithEscape, true)
    window.addEventListener('pointermove', onWindowPointerMove, { passive: true })
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', cancelDrag)
    window.addEventListener('blur', cancelDrag)
    return () => {
      cancelPreviewFrame()
      clearDwellTimer()
      cancelDragFlipAnimations()
      if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current)
      window.removeEventListener('keydown', cancelWithEscape, true)
      window.removeEventListener('pointermove', onWindowPointerMove)
      window.removeEventListener('pointerup', onWindowPointerUp)
      window.removeEventListener('pointercancel', cancelDrag)
      window.removeEventListener('blur', cancelDrag)
    }
  }, [orbRef])

  const handleCardFocalPointerDown = (e: ReactPointerEvent<HTMLDivElement>, asset: Asset) => {
    if (e.button !== 0 || !onUpdateFocalPoint) return
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    e.stopPropagation()

    const host = e.currentTarget
    const rect = host.getBoundingClientRect()
    if (rect.width <= 1 || rect.height <= 1) return

    let startX = 50
    let startY = 50
    const existing = focalPoints[String(asset.id)]
    if (existing) {
      startX = existing.x
      startY = existing.y
    } else {
      const imgEl = host.parentElement?.querySelector('img')
      if (imgEl) {
        const computedPos = window.getComputedStyle(imgEl).objectPosition
        const parts = computedPos.trim().split(/\s+/)
        const px = parseFloat(parts[0] ?? '')
        const py = parseFloat(parts[1] ?? '')
        if (parts[0]?.endsWith('%') && Number.isFinite(px)) startX = px
        if (parts[1]?.endsWith('%') && Number.isFinite(py)) startY = py
      }
    }

    const downX = e.clientX
    const downY = e.clientY
    const pointerId = e.pointerId
    host.classList.add('is-dragging')
    try { host.setPointerCapture(pointerId) } catch { /* ignore */ }

    const applyMove = (clientX: number, clientY: number) => {
      const dxPct = ((clientX - downX) / rect.width) * 100
      const dyPct = ((clientY - downY) / rect.height) * 100
      const nextX = Math.max(0, Math.min(100, Number((startX - dxPct).toFixed(1))))
      const nextY = Math.max(0, Math.min(100, Number((startY - dyPct).toFixed(1))))
      onUpdateFocalPoint(asset.id, { x: nextX, y: nextY })
    }

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      applyMove(ev.clientX, ev.clientY)
    }
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      host.classList.remove('is-dragging')
      try { host.releasePointerCapture(pointerId) } catch { /* ignore */ }
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const handleCardPointerDown = (e: ReactPointerEvent<HTMLElement>, asset: Asset) => {
    if (e.button !== 0 || !e.isPrimary) return
    if (focalEditAssetId === asset.id) return
    mediaPressRef.current = null
    if ((e.target as HTMLElement).closest('button, [data-card-control], [data-resize-handle], .cs-focal-card-editor')) return
    mediaClick.cancel()
    const withinVideo = asset.kind === 'video' && isMediaCenter(e.currentTarget, e.clientX, e.clientY)
    if (withinVideo || (asset.kind === 'audio' && isMediaCenter(e.currentTarget, e.clientX, e.clientY))) {
      mediaPressRef.current = { id: asset.id, x: e.clientX, y: e.clientY }
    }

    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = undefined
    }

    const stageEl = stageRef.current
    const logicalBox = !listView ? layoutRef.current.positions.get(asset.path) : undefined
    let left: number
    let top: number
    let width: number
    let height: number
    if (stageEl && logicalBox) {
      const stageRect = stageEl.getBoundingClientRect()
      left = stageRect.left + logicalBox.x
      top = stageRect.top + logicalBox.y
      width = logicalBox.w
      height = logicalBox.h
    } else {
      const rect = e.currentTarget.getBoundingClientRect()
      left = rect.left
      top = rect.top
      width = rect.width
      height = rect.height
    }

    const readyImg =
      e.currentTarget.querySelector<HTMLImageElement>('img[data-thumb-ready="1"]') ??
      e.currentTarget.querySelector<HTMLImageElement>('.cs-video-fallback-poster img') ??
      e.currentTarget.querySelector<HTMLImageElement>('img')
    const thumb = asset.kind === 'audio'
      ? audioCoverUrl(asset.thumbUrl, audioMetadata?.[asset.id], audioCovers[asset.id])
      : asset.thumbUrl
    const customCover = thumb !== asset.thumbUrl
    const dprNow = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1)
    const fallbackThumb = thumb
      ? viewportThumbnailUrl(
          thumb,
          asset.kind === 'image' || asset.kind === 'video' || customCover ? Math.max(width, height) : 0,
          dprNow,
          customCover ? undefined : asset.sizeBytes
        )
      : undefined
    const capturedSrc =
      (readyImg && (readyImg.currentSrc || readyImg.getAttribute('src')) && (readyImg.complete || readyImg.naturalWidth > 0)
        ? (readyImg.currentSrc || readyImg.getAttribute('src') || undefined)
        : undefined) ??
      (fallbackThumb ? (getVerifiedThumbnail(fallbackThumb) ?? fallbackThumb) : undefined) ??
      thumb

    const p = physicsRef.current
    p.active = true
    p.started = false
    p.pointerId = e.pointerId
    p.asset = asset
    p.previewSrc = capturedSrc
    p.fitMode = cardFitModes[String(asset.id)] ?? 'cover'
    p.focalPoint = asset.kind === 'image' ? focalPoints[String(asset.id)] : undefined
    p.startX = e.clientX
    p.startY = e.clientY
    p.offsetX = e.clientX - left
    p.offsetY = e.clientY - top
    p.width = width
    p.height = height
  }

  const handleResizePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    asset: Asset,
    box: CardBox,
    mode: ResizeHandle
  ) => {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0 || !e.isPrimary) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    suppressClickRef.current = true

    const current = layoutRef.current
    const dimensions = mediaDims[String(asset.id)]
    const width = asset.width || dimensions?.w || box.w
    const height = asset.height || dimensions?.h || box.h
    resizeSource.current = current
    const { col, row, colSpan, rowSpan } = box
    setLiveResizeOverride({ assetId: asset.id, liveW: box.w, liveH: box.h, liveX: box.x, liveY: box.y,
      target: { col, row, colSpan, rowSpan } })
    resizeRef.current = { pointerId: e.pointerId, assetId: asset.id, mode, startX: e.clientX, startY: e.clientY,
      source: box, aspect: width / height, scope: scopeKeyRef.current }
  }

  const isHoverBlockedByInline = useCallback((assetPath: string) => (
    inlineVideoPath === assetPath || (Boolean(inlineVideoPath) && inlineVideoPlaying)
  ), [inlineVideoPath, inlineVideoPlaying])

  const scheduleHoverVideo = (asset: Asset) => {
    if (
      asset.kind !== 'video' ||
      isHoverBlockedByInline(asset.path) ||
      userPausedVideos.current.has(asset.id) ||
      hoverVideoPath === asset.path ||
      scrollFreezeRef.current ||
      drawerMoving.current ||
      physicsRef.current.started ||
      resizeRef.current !== null
    ) {
      return
    }
    if (hoverVideoCandidateRef.current !== asset.path) {
      if (hoverVideoTimerRef.current !== undefined) {
        window.clearTimeout(hoverVideoTimerRef.current)
        hoverVideoTimerRef.current = undefined
      }
      // Release any previous card's hover decoder immediately so global active <video> stays <= 1
      if (hoverVideoPath && hoverVideoPath !== asset.path) {
        forceReleaseVideoElement(hoverVideoRef.current)
        setHoverVideoPath(null)
      }
      hoverVideoCandidateRef.current = asset.path
      const targetPath = asset.path
      hoverVideoTimerRef.current = window.setTimeout(() => {
        hoverVideoTimerRef.current = undefined
        if (
          !surfaceAwake() || hoverVideoCandidateRef.current !== targetPath ||
          scrollFreezeRef.current ||
          drawerMoving.current ||
          physicsRef.current.started ||
          resizeRef.current !== null
        ) {
          return
        }
        setHoverVideoPath(targetPath)
      }, HOVER_VIDEO_DELAY_MS)
    }
  }

  const handleCardMouseEnter = (asset: Asset) => {
    if (!surfaceAwake()) return
    if (drawerMoving.current || scrollFreezeRef.current || draggingPath || resizeRef.current || physicsRef.current.started) return
    scheduleHoverVideo(asset)
  }

  const handleCardMouseMove = (e: ReactMouseEvent<HTMLElement>, asset: Asset) => {
    if (!surfaceAwake()) return
    if (drawerMoving.current || scrollFreezeRef.current || draggingPath || resizeRef.current) return
    e.currentTarget.classList.toggle('is-center-hover', asset.kind !== 'image'
      && !physicsRef.current.started && resizeRef.current === null
      && Boolean(isMediaCenter(e.currentTarget, e.clientX, e.clientY)))
    if (physicsRef.current.started) return
    const surface = e.currentTarget.querySelector<HTMLElement>('.cs-card-tilt')
    if (surface) hoverTilt.move(e.currentTarget, surface, e.clientX, e.clientY)
    scheduleHoverVideo(asset)
  }

  const handleCardMouseLeave = (e: ReactMouseEvent<HTMLElement>, asset: Asset) => {
    hoverTilt.leave(e.currentTarget.querySelector<HTMLElement>('.cs-card-tilt'))
    e.currentTarget.classList.remove('is-center-hover')
    if (asset.kind === 'video') userPausedVideos.current.delete(asset.id)
    if (hoverVideoCandidateRef.current === asset.path || hoverVideoPath === asset.path) {
      clearHoverVideo()
    }
    if (scrubState?.path === asset.path) setScrubState(null)
  }

  const handleScrubZoneMove = (e: ReactMouseEvent<HTMLDivElement>, asset: Asset) => {
    if (!surfaceAwake()) return
    if (physicsRef.current.started || draggingPath) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)

    // Entering or scrubbing the bottom progress bar is an explicit preview gesture:
    // immediately activate this card's single HoverPreviewVideo (releasing any other card's decoder first).
    if (asset.kind === 'video' && !isHoverBlockedByInline(asset.path) && !scrollFreezeRef.current) {
      if (hoverVideoTimerRef.current !== undefined) {
        window.clearTimeout(hoverVideoTimerRef.current)
        hoverVideoTimerRef.current = undefined
      }
      hoverVideoCandidateRef.current = asset.path
      if (hoverVideoPath !== asset.path) {
        if (hoverVideoPath) forceReleaseVideoElement(hoverVideoRef.current)
        setHoverVideoPath(asset.path)
      }
    }

    const vid = hoverVideoPath === asset.path ? hoverVideoRef.current : null
    const liveDuration =
      asset.kind === 'video' && vid && Number.isFinite(vid.duration) && vid.duration > 0
        ? vid.duration
        : (asset.kind === 'video' ? (videoDuration[asset.thumbUrl ?? asset.path] ?? 0) : 0)

    setScrubState(prev => {
      if (prev && prev.path === asset.path && Math.abs(prev.ratio - ratio) < 0.002 && prev.duration === liveDuration) {
        return prev
      }
      return { path: asset.path, ratio, duration: liveDuration }
    })
  }

  const handleScrubZoneClick = (e: ReactMouseEvent<HTMLDivElement>, asset: Asset) => {
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : 0
    if (asset.kind === 'audio') {
      onQuickPlayAudio(asset, ratio)
    } else if (asset.kind === 'video') {
      // Play video inline WITH sound directly inside the gallery card + summon bottom pill player!
      onPlayInlineVideo(asset, ratio)
    }
  }

  if (!assets.length) {
    return (
      <div key={`${viewKey}-empty`} className={`cs-state-box cs-view-enter gm-state-borderless gm-state-skin-${geminiSkin}`}>
        <ThemeEmptyStateOrnament skin={geminiSkin} theme={theme} decor={themeDecor} paused={motionOff} />
        <h2>{section === 'trash' ? ui("回收站是空的") : section === 'private' ? ui("私密相册为空") : section === 'music' ? ui("这里还没有曲目") : ui("这里还没有素材")}</h2>
        <p>
          {section === 'trash'
            ? ui("移除的素材会安全保留在这里，原始文件不会被删除。")
            : section === 'private'
              ? ui("右键任意素材选择「隐藏到私密相册」，即可将其从主画廊隐藏并集中收纳于此。")
              : section === 'music'
                ? ui("可在音频视图右键归入音乐，再将曲目添加到专辑或歌手。")
                : ui("添加本地文件夹后，IR 会建立索引和缩略图，不会移动原文件。")}
        </p>
        {section !== 'trash' && section !== 'private' && section !== 'music' && (
          <button className="cs-primary-btn" style={{ height: 34, padding: '0 14px' }} onClick={onAddFolder}>
            <Upload size={15} />{ui("添加素材文件夹")}
          </button>
        )}
      </div>
    )
  }

  if (listView) {
    return (
      <div
        key={`${viewKey}-list`}
        className="cs-virtual-list cs-view-enter cs-track-list"
        data-list-kind={listKind}
        data-motion-off={motionOff || undefined}
        style={{ height: `${Math.max(LIST_HEADER_H + assets.length * LIST_ROW_H + 16, scrollWindow.height)}px` }}
      >
        <GalleryListHeader kind={listKind} sortMode={sortMode} sortDirection={sortDirection}
          onSelectSortMode={onSelectSortMode} onSelectSortDirection={onSelectSortDirection} />
        {visibleListSlice.items.map((asset, offset) => {
          const idx = visibleListSlice.start + offset
          const selected = selectedPath === asset.path || selectedPaths.has(asset.path)
          const isAudio = asset.kind === 'audio'
          const isPlayingThisAudio = isAudio && playingAudioPath === asset.path
          const rowTop = LIST_HEADER_H + idx * LIST_ROW_H
          return (
            <div
              key={asset.id}
              data-asset-card-id={String(asset.id)}
              data-asset-path={asset.path}
              data-locate-pulse={locatedAssetId === asset.id ? '1' : undefined}
              className={`cs-list-row ${isAudio ? 'is-audio' : ''} ${selected ? 'selected' : ''} ${isPlayingThisAudio ? 'is-playing' : ''} ${locatedAssetId === asset.id ? 'cs-locate-pulse' : ''}`}
              style={{ height: LIST_ROW_H, transform: `translate3d(0, ${rowTop}px, 0)` }}
              onPointerDown={e => handleCardPointerDown(e, asset)}
              onMouseDown={e => { if (e.button === 1) e.preventDefault() }}
              onAuxClick={e => {
                if (e.button === 1) {
                  e.preventDefault()
                  onMiddleClickOpen(asset)
                }
              }}
              onClick={e => {
                if (suppressClickRef.current) return
                onSelect(asset, e.ctrlKey || e.metaKey)
              }}
              onDoubleClick={() => {
                if (suppressClickRef.current) return
                onOpen(asset)
              }}
              onContextMenu={e => {
                e.preventDefault()
                onContext(e.clientX, e.clientY, asset)
              }}
              onDragStart={e => e.preventDefault()}
            >
              <GalleryListCells
                asset={asset}
                index={idx}
                kind={listKind}
                audioMetadata={audioMetadata}
                audioCover={audioCovers[String(asset.id)]}
                current={isPlayingThisAudio}
                playing={isPlayingThisAudio && audioPlaying}
                focalPoint={focalPoints[String(asset.id)]}
                visible={rowTop + LIST_ROW_H > scrollWindow.top && rowTop < scrollWindow.top + scrollWindow.height}
                onToggleAudio={item => toggleCardPlayback(item, mediaPlaybackRef.current)}
                onFavorite={onFavorite}
              />
            </div>
          )
        })}
      </div>
    )
  }

  const lastDock = prevDrawerStateRef.current
  const measuringDrawer = !!lastDock && drawerWidths.length === 4 &&
    (lastDock.sidebarOpen !== sidebarOpen || lastDock.inspectorDocked !== inspectorDocked) &&
    drawerWidths[drawerBucket] !== stageWidth && renderedLayout === layout &&
    (layoutAssets.length <= 512 || (inspectorDocked && !rightDockShown.current) || !!layoutCache.get(drawerWidths[drawerBucket]))
  const stageHeight = Math.max(renderedLayout.totalHeight, scrollWindow.height)
  const placeholder = resizePreview?.placeholder ?? (draggingPath ? dragPreview?.placeholder : undefined)

  return (
    <>
      <div
        key={`${layoutResetKey}-masonry`}
        ref={stageRef}
        className={`cs-masonry-stage cs-view-enter ${layoutReady ? 'ready' : ''} ${draggingPath ? 'is-dragging' : ''} ${staggerPaths.size ? 'is-staggering' : ''} ${scrollFreezeHd ? 'is-scrolling' : ''}`}
        style={{ height: `${stageHeight}px` }}
        onContextMenu={e => {
          if ((e.target as HTMLElement).closest('.cs-gallery-card')) return
          if (!onStageContextMenu) return
          e.preventDefault()
          onStageContextMenu(e.clientX, e.clientY)
        }}
      >
        {placeholder && (
          <div
            className="cs-drop-placeholder"
            aria-hidden="true"
            style={{
              width: placeholder.w,
              height: placeholder.h,
              transform: `translate3d(${placeholder.x}px, ${placeholder.y}px, 0)`
            }}
          />
        )}

        <DrawerCardBatch measuring={measuringDrawer}>{() => visibleMasonryItems.map(({ asset, box }, visibleIdx) => {
          const isSelected = selectedPath === asset.path || selectedPaths.has(asset.path)
          const isDraggingSlot = draggingPath === asset.path
          const isLiveResizing = liveResizeOverride?.assetId === asset.id
          const isFocalEditing = asset.kind === 'image' && focalEditAssetId === asset.id
          const assetFocalPoint = asset.kind === 'image' || asset.kind === 'video' ? focalPoints[String(asset.id)] : undefined
          const videoCustomObjPos = assetFocalPoint ? `${assetFocalPoint.x.toFixed(1)}% ${assetFocalPoint.y.toFixed(1)}%` : undefined
          const isAudioCard = asset.kind === 'audio'
          const isImageCard = asset.kind === 'image'
          const isFlippableCard = isAudioCard || (isImageCard && Boolean(onUpdateAssetNote))
          const isCardFlipped = isFlippableCard && flippedAudioIds.has(asset.id)
          const mountFlipLayers = isFlippableCard && (isCardFlipped || flippingIds.has(asset.id))
          const assetNoteText = readAssetNote(assetNotes, asset)
          const hasNote = isImageCard && assetNoteText.trim().length > 0
          const toggleCardFlip = () => {
            const id = asset.id
            const prevTimer = flipCleanupTimersRef.current.get(id)
            if (prevTimer) {
              window.clearTimeout(prevTimer)
              flipCleanupTimersRef.current.delete(id)
            }
            if (flippedAudioIds.has(id)) {
              setFlippingIds(prev => (prev.has(id) ? prev : new Set(prev).add(id)))
              setFlippedAudioIds(prev => {
                const next = new Set(prev)
                next.delete(id)
                return next
              })
              const t = window.setTimeout(() => {
                flipCleanupTimersRef.current.delete(id)
                setFlippingIds(prev => {
                  if (!prev.has(id)) return prev
                  const next = new Set(prev)
                  next.delete(id)
                  return next
                })
              }, 390)
              flipCleanupTimersRef.current.set(id, t)
            } else {
              setFlippingIds(prev => (prev.has(id) ? prev : new Set(prev).add(id)))
              window.requestAnimationFrame(() => {
                setFlippedAudioIds(prev => (prev.has(id) ? prev : new Set(prev).add(id)))
              })
            }
          }
          const staggerCard = staggerPaths.has(asset.path)
          const staggerDelayMs = staggerCard ? Math.min(120, visibleIdx * 16) : 0
          const showTypeBadge = asset.kind !== 'image' && cardDisplay.showMediaBadges
          const extLower = asset.extension.toLowerCase()
          const isAnimatedImage =
            asset.kind === 'image' &&
            (extLower === '.gif' || extLower === '.apng')
          const animatedBadgeLabel = extLower === '.gif' ? 'GIF' : ui("动图")

          const effectiveCoverUrl = asset.kind === 'audio'
            ? audioCoverUrl(asset.thumbUrl, audioMetadata?.[asset.id], audioCovers[asset.id])
            : asset.thumbUrl
          const showThumb = Boolean(effectiveCoverUrl)

          const isInlinePlayingVideo = asset.kind === 'video' && inlineVideoPath === asset.path
          const isScrubbing = !draggingPath && scrubState?.path === asset.path
          // Strictly allow at most 1 active hover <video> globally, and NEVER while an inline video is actively playing.
          // Scrubbing on the bottom rail activates preview even if the user previously paused inline playback.
          const isVideoHover =
            !draggingPath &&
            !scrollFreezeHd &&
            !isHoverBlockedByInline(asset.path) &&
            !isInlinePlayingVideo &&
            asset.kind === 'video' &&
            hoverVideoPath === asset.path &&
            (isScrubbing || !userPausedVideos.current.has(asset.id))
          const isPlayingThisAudio = asset.kind === 'audio' && playingAudioPath === asset.path && audioPlaying
          const isCoverDropTarget = coverDropTargetPath === asset.path
          const scrubRatio = isScrubbing ? scrubState.ratio : 0
          const scrubDuration = isScrubbing ? scrubState.duration : 0
          const rawMediaUrl = isVideoHover ? toVideoHoverUrl(asset.thumbUrl) : undefined
          const dpr = window.devicePixelRatio || 1
          const snap = (value: number) => Math.round(value * dpr) / dpr
          const posX = isLiveResizing ? liveResizeOverride.liveX : snap(box.x)
          const posY = isLiveResizing ? liveResizeOverride.liveY : snap(box.y)
          const cardWidth = isLiveResizing && liveResizeOverride.liveW ? liveResizeOverride.liveW : snap(box.x + box.w) - posX
          const cardHeight = isLiveResizing && liveResizeOverride.liveH ? liveResizeOverride.liveH : snap(box.y + box.h) - posY

          const coverPlaceholder = asset.kind === 'audio' ? (
            <div className={`cs-audio-art-card ${isPlayingThisAudio ? 'playing' : ''}`}>
              <div className="cs-audio-vinyl"><AudioLines size={24} /></div>
              <div className="cs-audio-eq-mini" aria-hidden="true"><span /><span /><span /><span /><span /></div>
            </div>
          ) : asset.kind === 'video' ? <Film size={28} /> : <FileImage size={28} />

          const cardFrontSurface = (
              <div className="cs-card-tilt">
              <div className="cs-card-surface">
                <div className="cs-card-media">
                  {showThumb && effectiveCoverUrl ? <AdaptiveCardImage
                    asset={asset}
                    baseUrl={effectiveCoverUrl}
                    cardWidth={box.w}
                    cardHeight={showCaptions ? box.h - CAPTION_HEIGHT : box.h}
                    mediaDims={mediaDims[String(asset.id)]}
                    focalPoint={assetFocalPoint}
                    fitMode={cardFitModes[String(asset.id)] ?? 'cover'}
                    viewportTier={box.y + box.h > scrollWindow.top && box.y < scrollWindow.top + scrollWindow.height + SCROLL_QUANTUM ? 'visible' : 'overscan'}
                    fallback={coverPlaceholder}
                  /> : coverPlaceholder}
                  {asset.kind === 'video' && <InlineVideoMount id={asset.id} objectPosition={videoCustomObjPos} bind={onBindInlineVideoMount} />}
                  {rawMediaUrl ? (
                    <HoverPreviewVideo
                      key={`hover-${asset.id}`}
                      src={rawMediaUrl}
                      poster={asset.thumbUrl}
                      objectPosition={videoCustomObjPos}
                      videoRef={hoverVideoRef}
                      scrubbing={isScrubbing}
                      scrubRatio={isScrubbing ? scrubRatio : null}
                      onDimensions={(w, h) => {
                        if (!asset.width || !asset.height) onReportMediaDims(asset.id, w, h)
                      }}
                      onDuration={dur => {
                        setScrubState(prev => (prev && prev.path === asset.path && prev.duration !== dur ? { ...prev, duration: dur } : prev))
                      }}
                      onAbort={clearHoverVideo}
                    />
                  ) : null}


                  <div className="cs-card-sheen" />
                  {asset.kind !== 'image' && (
                    <GalleryMediaControls
                      asset={asset}
                      playback={mediaPlayback}
                      flipped={isCardFlipped}
                      onToggleFlip={isAudioCard ? toggleCardFlip : undefined}
                      onSelect={() => onSelect(asset, false, false)}
                      onOpen={() => openCard(asset)}
                    />
                  )}

                  {/* Image card hover-only minimal 3D flip memo trigger (bottom-right) */}
                  {isImageCard && onUpdateAssetNote && !isCardFlipped && !isFocalEditing && !draggingPath && (
                    <button
                      type="button"
                      className={`cs-card-flip-trigger ${hasNote ? 'has-note' : ''}`}
                      aria-label={hasNote ? ui("查看或编辑便签备注") : ui("翻转记录便签")}
                      aria-expanded={false}
                      data-tip={hasNote ? ui("查看便签备注") : ui("翻转记便签")}
                      onPointerDown={e => e.stopPropagation()}
                      onClick={e => {
                        e.stopPropagation()
                        toggleCardFlip()
                      }}
                      onDoubleClick={e => e.stopPropagation()}
                    >
                      <StickyNote size={13} strokeWidth={1.75} />
                    </button>
                  )}

                  {/* Subtle top-right dog-ear / dot indicator when image has a saved memo */}
                  {hasNote && !isCardFlipped && !isFocalEditing && (
                    <span className="cs-card-note-pip" aria-hidden="true" title={ui("已写便签备注")} />
                  )}

                  {/* Independent 24px bottom seek-and-play hot zone for Video & Audio cards */}
                  {(asset.kind === 'video' || asset.kind === 'audio') && !draggingPath && !isCardFlipped && (
                    <div
                      className={`cs-card-scrub-zone ${isScrubbing ? 'active' : ''}`}
                      onPointerDown={e => e.stopPropagation()}
                      onMouseEnter={e => handleScrubZoneMove(e, asset)}
                      onMouseMove={e => handleScrubZoneMove(e, asset)}
                      onMouseLeave={() => { if (scrubState?.path === asset.path) setScrubState(null) }}
                      onClick={e => handleScrubZoneClick(e, asset)}
                    >
                      {isScrubbing && (
                        <span
                          className="cs-scrub-timecode"
                          style={{ left: `${clamp(scrubRatio * 100, 18, 82).toFixed(1)}%` }}
                        >
                          {scrubDuration > 0
                            ? `${formatDuration(scrubRatio * scrubDuration)} / ${formatDuration(scrubDuration)}`
                            : ui("{}% · 点击播放", Math.round(scrubRatio * 100))}
                        </span>
                      )}
                      <div className="cs-video-scrub-track">
                        <div className="cs-video-scrub-fill" style={{ width: `${(isScrubbing ? scrubRatio * 100 : 0).toFixed(1)}%` }} />
                      </div>
                    </div>
                  )}

                  {(showTypeBadge || asset.hasAi || isAnimatedImage) && (
                    <div className="cs-card-badges">
                      {isAnimatedImage && (
                        <span className="cs-badge">{animatedBadgeLabel}</span>
                      )}
                      {showTypeBadge && (
                        <span className="cs-badge">
                          {asset.kind === 'video' ? <Film size={10} /> : <AudioLines size={10} />}
                          {asset.kind === 'video' ? [
                            videoResolutionLabel(asset.width || mediaDims[String(asset.id)]?.w, asset.height || mediaDims[String(asset.id)]?.h),
                            videoDuration[asset.thumbUrl ?? asset.path] ? formatDuration(videoDuration[asset.thumbUrl ?? asset.path]) : undefined
                          ].filter(Boolean).join(' · ') || asset.extension.slice(1).toUpperCase()
                            : asset.extension.slice(1).toUpperCase()}
                        </span>
                      )}
                      {asset.hasAi && (
                        <span className="cs-badge ai">
                          <Sparkles size={10} />AI
                        </span>
                      )}
                    </div>
                  )}

                  <button
                    className={`cs-card-fav ${asset.favorite ? 'on' : ''}`}
                    aria-pressed={!!asset.favorite}
                    aria-label={asset.favorite ? ui("取消收藏") : ui("收藏")}
                    data-tip={asset.favorite ? ui("取消收藏") : ui("收藏")}
                    onClick={e => {
                      e.stopPropagation()
                      onFavorite(asset)
                    }}
                  >
                    <Heart size={14} fill={asset.favorite ? 'currentColor' : 'none'} />
                  </button>

                  {isSelected && !isDraggingSlot && (
                    <span className="cs-selected-badge" aria-hidden="true">
                      <Check size={12} strokeWidth={2.6} />
                    </span>
                  )}

                  {isFocalEditing && (
                    <div
                      className="cs-focal-card-editor"
                      onPointerDown={e => handleCardFocalPointerDown(e, asset)}
                      onClick={e => e.stopPropagation()}
                      onDoubleClick={e => e.stopPropagation()}
                    >
                      <div className="cs-focal-card-grid" aria-hidden="true" />
                      <span
                        className="cs-focal-card-dot"
                        style={{
                          left: `${assetFocalPoint ? assetFocalPoint.x : 50}%`,
                          top: `${assetFocalPoint ? assetFocalPoint.y : 50}%`
                        }}
                        aria-hidden="true"
                      />
                      <div className="cs-focal-card-actions" onPointerDown={e => e.stopPropagation()}>
                        {assetFocalPoint && onUpdateFocalPoint && (
                          <button
                            type="button"
                            className="cs-focal-card-btn"
                            title={ui("恢复默认构图")}
                            onClick={e => {
                              e.stopPropagation()
                              onUpdateFocalPoint(asset.id, null)
                            }}
                          >
                            <RotateCcw size={11} />{ui("重置")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="cs-focal-card-btn primary"
                          onClick={e => {
                            e.stopPropagation()
                            onExitFocalEdit?.()
                          }}
                        >
                          <Check size={11} />{ui("完成")}
                        </button>
                      </div>
                      <span className="cs-focal-card-hint" aria-hidden="true">{ui("拖动调整取景 · Enter/Esc 退出")}</span>
                    </div>
                  )}

                  {!showCaptions && !isFocalEditing && shouldShowCardHoverInfo(asset.kind, cardDisplay) && (
                    <div className="cs-card-hover-caption">
                      <strong>{asset.name}</strong>
                      <span>
                        {asset.kind === 'video'
                          ? [
                              (asset.width || mediaDims[String(asset.id)]?.w) && (asset.height || mediaDims[String(asset.id)]?.h)
                                ? `${asset.width || mediaDims[String(asset.id)]?.w} × ${asset.height || mediaDims[String(asset.id)]?.h}`
                                : null,
                              videoDuration[asset.thumbUrl ?? asset.path]
                                ? formatDuration(videoDuration[asset.thumbUrl ?? asset.path])
                                : null,
                              formatBytes(asset.sizeBytes)
                            ].filter(Boolean).join(' · ')
                          : `${asset.width && asset.height ? `${asset.width} × ${asset.height} · ` : ''}${formatBytes(asset.sizeBytes)}`}
                      </span>
                    </div>
                  )}
                </div>

                {showCaptions && (
                  <div className="cs-card-static-caption">
                    <strong>{asset.name}</strong>
                    <span>
                      {asset.width && asset.height ? `${asset.width} × ${asset.height} · ` : ''}
                      {formatBytes(asset.sizeBytes)}
                    </span>
                  </div>
                )}
              </div>
              </div>
          )

          return (
            <article
              key={asset.id}
              data-asset-card-id={String(asset.id)}
              data-asset-path={asset.path}
              data-media-kind={asset.kind}
              data-locate-pulse={locatedAssetId === asset.id ? '1' : undefined}
              data-box-y={Math.round(box.y)}
              data-box-h={Math.round(box.h)}
              data-col={box.col}
              data-index={box.row}
              className={`cs-gallery-card ${staggerCard ? 'stagger-enter' : ''} ${mountFlipLayers ? 'cs-audio-flip-card' : ''} ${isCardFlipped ? 'is-flipped' : ''} ${isFocalEditing ? 'is-focal-editing' : ''} ${zenMode ? 'zen-tilt' : ''} ${isScrubbing ? 'scrubbing' : ''} ${isSelected && !isDraggingSlot ? 'selected' : ''} ${locatedAssetId === asset.id ? 'cs-locate-pulse' : ''} ${isDraggingSlot ? 'dragging-slot' : ''} ${isLiveResizing ? 'resizing-live' : ''} ${isCoverDropTarget ? 'cover-drop-target' : ''} ${isInlinePlayingVideo ? 'inline-playing' : ''}`}
              style={{
                width: cardWidth,
                height: cardHeight,
                transform: `translate3d(${posX}px, ${posY}px, 0)`,
                '--stagger-delay': `${staggerDelayMs}ms`
              } as CSSProperties}
              onPointerDown={e => handleCardPointerDown(e, asset)}
              onMouseDown={e => { if (e.button === 1) e.preventDefault() }}
              onAuxClick={e => {
                if (e.button === 1) {
                  e.preventDefault()
                  onMiddleClickOpen(asset)
                }
              }}
              onPointerMoveCapture={e => {
                const press = mediaPressRef.current
                if (press && !isStationaryMediaPress(press, e.clientX, e.clientY)) mediaPressRef.current = null
              }}
              onPointerCancel={() => { mediaPressRef.current = null; mediaClick.cancel() }}
              onMouseEnter={() => { if (!isCardFlipped && !isFocalEditing) handleCardMouseEnter(asset) }}
              onMouseMove={e => { if (!isCardFlipped && !isFocalEditing) handleCardMouseMove(e, asset) }}
              onMouseLeave={e => handleCardMouseLeave(e, asset)}
              onDragStart={e => e.preventDefault()}
              onClick={e => {
                if (suppressClickRef.current || isFocalEditing) return
                const press = mediaPressRef.current
                mediaPressRef.current = null
                const additive = e.ctrlKey || e.metaKey
                const isMediaClick = asset.kind !== 'image' && press?.id === asset.id && !additive
                  && isStationaryMediaPress(press, e.clientX, e.clientY)
                onSelect(asset, additive, !isMediaClick)
                if (!isMediaClick) return
                if (asset.kind === 'video') {
                  if (e.detail <= 1) toggleCardPlayback(asset, mediaPlaybackRef.current)
                } else {
                  mediaClick.schedule(e.detail, () => toggleCardPlayback(asset, mediaPlaybackRef.current))
                }
              }}
              onDoubleClick={e => {
                mediaClick.cancel()
                if (suppressClickRef.current || isCardFlipped || isFocalEditing) return
                openCard(asset)
              }}
              onContextMenu={e => {
                e.preventDefault()
                onContext(e.clientX, e.clientY, asset)
              }}
            >
              {mountFlipLayers && isAudioCard ? (
                <div className="cs-audio-flip-inner">
                  <div className="cs-audio-flip-front">
                    {cardFrontSurface}
                  </div>
                  <AudioLyricBackFace
                    asset={asset}
                    playback={mediaPlayback}
                    flipped={isCardFlipped}
                    coverUrl={effectiveCoverUrl}
                    onFlipBack={toggleCardFlip}
                  />
                </div>
              ) : mountFlipLayers && isImageCard && onUpdateAssetNote ? (
                <div className="cs-audio-flip-inner">
                  <div className="cs-audio-flip-front">
                    {cardFrontSurface}
                  </div>
                  <ImageNoteBackFace
                    asset={asset}
                    flipped={isCardFlipped}
                    coverUrl={effectiveCoverUrl}
                    note={assetNoteText}
                    onChangeNote={text => onUpdateAssetNote(asset.id, text)}
                    onCopyColor={onCopyColor}
                    onFlipBack={toggleCardFlip}
                  />
                </div>
              ) : (
                cardFrontSurface
              )}

              {/* 3-way high-priority resize handles (visible on hover OR selected; z-index: 60 above scrub bar) */}
              {!isDraggingSlot && !draggingPath && !isFocalEditing && !isCardFlipped && (
                resizeHandles.map(direction => (
                  <div
                    key={direction}
                    className={`cs-card-resize-handle resize-${direction}`}
                    data-resize-handle={direction}
                    onMouseDown={e => { e.stopPropagation(); e.preventDefault() }}
                    onPointerDown={e => handleResizePointerDown(e, asset, box, direction)}
                  />
                ))
              )}
            </article>
          )
        })}</DrawerCardBatch>
      </div>

      {/* Cursor-following frosted size HUD while resizing */}
      {liveResizeOverride?.hud && (
        <div
          className="cs-resize-hud"
          style={{
            left: liveResizeOverride.hud.x,
            top: liveResizeOverride.hud.y
          }}
        >
          {liveResizeOverride.hud.text}
        </div>
      )}

      {rubberRect && (
        <div
          className="cs-rubber-band"
          style={{
            left: rubberRect.left,
            top: rubberRect.top,
            width: rubberRect.width,
            height: rubberRect.height
          }}
        />
      )}

      {/* Lightweight static-cover drag ghost mounted via Portal with inherited decoded image frame */}
      {ghost && typeof document !== 'undefined' && createPortal(
        <div
          ref={ghostRef}
          className={`cs-drag-ghost ${ghost.settling ? 'settling' : ''}`}
          data-drag-ghost="true"
          style={{
            width: ghost.width,
            height: ghost.height,
            transform: `translate3d(${ghost.initX}px, ${ghost.initY}px, 0) scale(1)`
          }}
        >
          <div className="cs-card-media" style={{ width: '100%', height: '100%' }}>
            {ghost.previewSrc ? (
              <img
                src={ghost.previewSrc}
                alt={ghost.asset.name}
                loading="eager"
                decoding="sync"
                draggable={false}
                data-drag-ghost-img="1"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: ghost.fitMode,
                  objectPosition:
                    ghost.fitMode === 'cover' && ghost.focalPoint
                      ? `${ghost.focalPoint.x.toFixed(1)}% ${ghost.focalPoint.y.toFixed(1)}%`
                      : undefined,
                  display: 'block'
                }}
              />
            ) : (
              ghost.asset.kind === 'video' ? <Film size={28} /> : ghost.asset.kind === 'audio' ? <AudioLines size={28} /> : <FileImage size={28} />
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
})
