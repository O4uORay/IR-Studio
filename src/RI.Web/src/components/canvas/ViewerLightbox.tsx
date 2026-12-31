import {invoke as editMedia} from '../../bridge'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { ViewerModeButtons } from './ViewerModeButtons'
import { copyAssetImage } from '../../bridge'
import { supportsImageEditing } from '../../utils/imageEditing'
import type { PrismHandoffDraft } from '../../utils/prismHandoff'
import { useViewerQuickEdit } from '../../hooks/useViewerQuickEdit'
import { ViewerQuickCropOverlay, ViewerQuickEditBar } from './ViewerQuickEditBar'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { VideoSeekPreview } from './VideoSeekPreview'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent
} from 'react'
import {
  AppWindow, AudioLines, Camera, ChevronLeft, ChevronRight, ExternalLink, Film, Image as ImageIcon,
  ImagePlus, ListVideo, Pause, Play, Repeat, RotateCcw,
  SkipBack, SkipForward, SlidersHorizontal, Sparkles, Subtitles, Volume2, VolumeX, X, ZoomIn, ZoomOut
} from 'lucide-react'
import type { AssetDetail, ComfyWorkflowAnalysis } from '../../types'
import { formatBytes } from '../../utils/formatBytes'
import { extractDominantPalette, formatDuration, toRawMediaUrl, toVideoPlaybackUrl } from '../../utils/colorAndMedia'
import type { EpisodeQueueItem } from '../../utils/videoEpisodeQueue'
import { bypassHotkey, DEFAULT_HOTKEY_SETTINGS, matchesHotkey, type HotkeyAction, type HotkeySettings } from '../../utils/hotkeyRegistry'
import { VIDEO_SPEED_OPTIONS } from '../../utils/videoPlaybackMemory'
import { isViewerDragControl, useNativeViewerDrag, useViewerWindowPresentation } from '../../hooks/useViewerWindowPresentation'
import { releaseVideoElementDecoder, useVideoPlayerSession } from '../../hooks/useVideoPlayerSession'
import { ComfyParamsPanel } from './InspectorDrawer'
import { hasComfyInfo } from '../../utils/comfyVisibility'
import { VideoEpisodeDrawer,markWatched } from './VideoEpisodeDrawer'
import { VideoGifClipBar } from './VideoGifClipBar'
import {
  useExternalSubtitle,
  VideoSettingsPopover,
  VideoSubtitleOverlay,
  VideoSubtitlePopover,
  type VideoLoopMode
} from './VideoPlayerPopovers'
import { clampViewerDragOffset, computeViewerFramePlacement, type DragOffset } from '../../utils/viewerFrameGeometry'
import type { GlobalAudioController } from './GlobalAudioDock'
import '../../styles/video-player-stage.css'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
export function ViewerLightbox({
  hotkeys = DEFAULT_HOTKEY_SETTINGS,
  viewer,
  analysis,
  analysisLoading = false,
  analysisError = '',
  hasPrev,
  hasNext,
  episodeQueue = [],
  audio,
  customCoverUrl,
  onPrev,
  onNext,
  onSelectEpisode,
  onSyncMediaPlayer,
  onExportedAsset,
  onClose,
  onPopoutStandalone,
  onOpenDefault,
  onPickAudioCover,
  onCopy,
  onSetBackground,
  onFilterLora,
  onOpenInPrism,
  onToast
}: {
  hotkeys?: HotkeySettings
  viewer?: AssetDetail
  analysis?: ComfyWorkflowAnalysis
  analysisLoading?: boolean
  analysisError?: string
  hasPrev: boolean
  hasNext: boolean
  episodeQueue?: readonly EpisodeQueueItem[]
  audio: GlobalAudioController
  customCoverUrl?: string
  onPrev: () => void
  onNext: () => void
  onSelectEpisode?: (path: string) => void
  onSyncMediaPlayer?: (next: { volume: number; muted: boolean }) => void
  onExportedAsset?: (kind: 'screenshot' | 'gif', assetId: number) => void
  onClose: () => void
  onPopoutStandalone?: (asset: AssetDetail) => void
  onOpenDefault: (asset: AssetDetail) => void
  onPickAudioCover?: (asset: AssetDetail) => void
  onCopy: (val: string, label: string) => void
  onSetBackground: () => void
  onFilterLora: (loraName: string) => void
  onOpenInPrism?: (asset: AssetDetail, handoff?: PrismHandoffDraft) => void
  onToast?: (msg: string) => void
}) {
  useUiLocale()

  const [paramsOpen, setParamsOpen] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)
  const [hudNotice, setHudNotice] = useState<string | null>(null)

  // ImageGlass zoom & pan state
  const [imgScale, setImgScale] = useState(1)
  const [imgPan, setImgPan] = useState({ x: 0, y: 0 })
  const [imgPanning, setImgPanning] = useState(false)
  const [rawDecodedPath, setRawDecodedPath] = useState<string | null>(null)
  const [originalLoading, setOriginalLoading] = useState(false)
  const imgPanRef = useRef({ active: false, pointerId: -1, startX: 0, startY: 0, initX: 0, initY: 0 })

  // PotPlayer-style movable theater frame state (GPU translate3d, viewport-clamped)
  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800
  }))
  const [naturalDims, setNaturalDims] = useState<{ path: string; w: number; h: number } | null>(null)
  const [dragOffset, setDragOffset] = useState<DragOffset>({ x: 0, y: 0 })
  const [frameDragging, setFrameDragging] = useState(false)
  const frameDragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    initX: 0,
    initY: 0
  })

  // PotPlayer custom video state (ZERO native <video controls>)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoStageRef = useRef<HTMLDivElement>(null)
  const mediaViewportRef = useRef<HTMLDivElement>(null)
  const seekBarRef = useRef<HTMLDivElement>(null)
  const [vidPlaying, setVidPlaying] = useState(false)
  const [vidTime, setVidTime] = useState(0)
  const [vidDuration, setVidDuration] = useState(0)
  const userPausedRef = useRef(false)
  const [vidError, setVidError] = useState(false)
  const [vidMetaReady, setVidMetaReady] = useState(false)
  const [vidErrorHint, setVidErrorHint] = useState('')
  const [vidRetryNonce, setVidRetryNonce] = useState(0)
  const [hoverSeekRatio, setHoverSeekRatio] = useState<number | null>(null)
  const [draggingSeek, setDraggingSeek] = useState(false)
  const [draggingAbHandle, setDraggingAbHandle] = useState<'a' | 'b' | null>(null)
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false)
  const [subtitlePopoverOpen, setSubtitlePopoverOpen] = useState(false)
  const [settingsPopoverOpen, setSettingsPopoverOpen] = useState(false)
  const subtitleBtnRef = useRef<HTMLButtonElement>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [singleLoop, setSingleLoop] = useState(false)
  const [episodeDrawerOpen, setEpisodeDrawerOpen] = useState(false)
  const [episodeDrawerHoverOnly, setEpisodeDrawerHoverOnly] = useState(false)
  const vidLoadGuardRef = useRef<number | undefined>(undefined)

  // Ambient audio glow palette
  const [ambientColors, setAmbientColors] = useState<string[]>([])
  const audioSeekRef = useRef<HTMLDivElement>(null)
  const [audioHoverRatio, setAudioHoverRatio] = useState<number | null>(null)
  const [audioDraggingSeek, setAudioDraggingSeek] = useState(false)

  const idleTimerRef = useRef<number | null>(null)
  const noticeTimerRef = useRef<number | null>(null)
  const [hudPinnedHover, setHudPinnedHover] = useState(false)

  const isOpen = Boolean(viewer)
  const {
    fullscreen: vidFullscreen,
    pureScreen,
    isMaximized,
    nativeMaximized,
    toggle: toggleVideoFullscreen,
    togglePure,
    toggleMaximize,
    handleModeKey
  } = useViewerWindowPresentation(isOpen, true)
  const immersive = vidFullscreen || pureScreen
  const nativeDrag = useNativeViewerDrag()
  const backdropDrag = useNativeViewerDrag()
  const frameMaximized = vidFullscreen || pureScreen || isMaximized
  const isMounted = !!viewer
  const active = viewer
  const activeAnalysis = active?.comfyAnalysis === undefined ? analysis : active.comfyAnalysis ?? undefined
  const showParams = active?.kind === 'image' && hasComfyInfo(active, activeAnalysis)
  const rawUrl = active?.kind === 'video' ? toVideoPlaybackUrl(active.previewUrl ?? active.thumbUrl)
    : toRawMediaUrl(active?.previewUrl ?? active?.thumbUrl)
  const isImage = active?.kind === 'image'
  const isVideo = active?.kind === 'video'
  const isAudio = active?.kind === 'audio'
  const activeImagePath = isImage ? active?.path : undefined
  const imagePlaceholderUrl = isImage && active?.thumbUrl && rawUrl && active.thumbUrl !== rawUrl
    ? active.thumbUrl
    : undefined
  const effectiveImageSrc = isImage
    ? (imagePlaceholderUrl && rawDecodedPath !== activeImagePath ? imagePlaceholderUrl : (rawUrl ?? imagePlaceholderUrl))
    : undefined
  const canQuickEdit = Boolean(isImage && active && supportsImageEditing(active.extension))
  const quickEdit = useViewerQuickEdit({
    asset: active,
    imageSrc: rawUrl ?? effectiveImageSrc,
    isImage: canQuickEdit,
    onToast
  })

  const handleOpenInPrism = useCallback(() => {
    if (!active || !canQuickEdit || !onOpenInPrism) return
    const draft = quickEdit.buildHandoffDraft('viewer')
    onOpenInPrism(active, draft)
  }, [active, canQuickEdit, onOpenInPrism, quickEdit])

  // Keep viewport metrics reactive for theater frame sizing & drag clamping
  useEffect(() => {
    if (!isMounted) return
    const onResize = () => {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight })
    }
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [isMounted])

  const effectiveMediaWidth = useMemo(() => {
    if (active?.width && active.width > 0) return active.width
    if (naturalDims && active && naturalDims.path === active.path && naturalDims.w > 0) return naturalDims.w
    return 0
  }, [active, naturalDims])

  const effectiveMediaHeight = useMemo(() => {
    if (active?.height && active.height > 0) return active.height
    if (naturalDims && active && naturalDims.path === active.path && naturalDims.h > 0) return naturalDims.h
    return 0
  }, [active, naturalDims])

  const dockedSidePanelWidth = useMemo(() => {
    if (immersive) return 0
    if (isVideo && episodeDrawerOpen && episodeQueue.length > 0) return 296
    if (showParams && paramsOpen) return 330
    return 0
  }, [episodeDrawerOpen, episodeQueue.length, showParams, isVideo, paramsOpen, immersive])

  const framePlacement = useMemo(
    () => computeViewerFramePlacement({
      viewportWidth: viewportSize.w,
      viewportHeight: viewportSize.h,
      mediaWidth: effectiveMediaWidth,
      mediaHeight: effectiveMediaHeight,
      isVideo,
      isAudio,
      sidePanelWidth: dockedSidePanelWidth,
      maximized: frameMaximized
    }, dragOffset),
    [viewportSize.w, viewportSize.h, effectiveMediaWidth, effectiveMediaHeight, isVideo, isAudio, dockedSidePanelWidth, frameMaximized, dragOffset]
  )

  // Re-clamp drag offset whenever main viewport size or window size changes so titlebar never escapes screen
  useEffect(() => {
    if (frameMaximized) return
    setDragOffset(prev => {
      if (prev.x === 0 && prev.y === 0) return prev
      const clamped = clampViewerDragOffset(prev, framePlacement.mainWidth, framePlacement.height, viewportSize.w, viewportSize.h)
      return clamped.x === prev.x && clamped.y === prev.y ? prev : clamped
    })
  }, [frameMaximized, framePlacement.mainWidth, framePlacement.height, viewportSize.w, viewportSize.h])

  const handleTopbarPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isViewerDragControl(e.target)) return
    if (vidFullscreen || (nativeMaximized && !isMaximized && !pureScreen)) {
      nativeDrag.down(e)
      return
    }
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    // Anchor drag start from current rendered visual offset relative to main-centered base
    const baseLeft = Math.round((viewportSize.w - framePlacement.mainWidth) * 0.5)
    const baseTop = Math.round((viewportSize.h - framePlacement.height) * 0.5)
    frameDragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initX: framePlacement.left - baseLeft,
      initY: framePlacement.top - baseTop
    }
    setFrameDragging(true)
  }, [framePlacement.height, framePlacement.left, framePlacement.mainWidth, framePlacement.top,
    nativeDrag.down, nativeMaximized, vidFullscreen, isMaximized, pureScreen, viewportSize.h, viewportSize.w])

  const handleTopbarPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const drag = frameDragRef.current
    if (!drag.active || e.pointerId !== drag.pointerId) {
      nativeDrag.move(e)
      return
    }
    if ((isMaximized || pureScreen) && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) >= 4) {
      if (pureScreen) togglePure()
      if (isMaximized) toggleMaximize()
      drag.initX = drag.initY = 0
    }
    const raw = {
      x: drag.initX + (e.clientX - drag.startX),
      y: drag.initY + (e.clientY - drag.startY)
    }
    const clamped = clampViewerDragOffset(raw, framePlacement.mainWidth, framePlacement.height, viewportSize.w, viewportSize.h)
    setDragOffset(clamped)
  }, [framePlacement.height, framePlacement.mainWidth, isMaximized, pureScreen, toggleMaximize, togglePure, nativeDrag.move, viewportSize.h, viewportSize.w])

  const handleTopbarPointerUp = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (!frameDragRef.current.active) {
      nativeDrag.clear(e)
      return
    }
    frameDragRef.current.active = false
    setFrameDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }, [nativeDrag.clear])

  const subtitle = useExternalSubtitle(active?.path, isVideo ? active?.id : undefined)

  const flashNotice = useCallback((text: string) => {
    setHudNotice(text)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setHudNotice(null), 1100)
  }, [])

  const videoSession = useVideoPlayerSession({
    active,
    isVideo,
    videoRef,
    durationSec: vidDuration,
    initialMediaPlayer: { volume: audio.volume, muted: audio.muted },
    onMediaPlayerChange: onSyncMediaPlayer,
    onExportedAsset,
    onToast,
    onFlashNotice: flashNotice
  })
  const vidRate = videoSession.playbackRate
  const vidVolume = videoSession.volume
  const vidMuted = videoSession.muted
  const loopMode: VideoLoopMode = singleLoop ? 'single' : (videoSession.autoPlayNext ? 'autoNext' : 'stop')

  const handleSelectLoopMode = useCallback((mode: VideoLoopMode) => {
    if (mode === 'single') {
      setSingleLoop(true)
      videoSession.setAutoPlayNext(false, false)
      flashNotice(ui("循环模式：单集循环"))
    } else if (mode === 'autoNext') {
      setSingleLoop(false)
      videoSession.setAutoPlayNext(true, false)
      flashNotice(ui("循环模式：自动连播"))
    } else {
      setSingleLoop(false)
      videoSession.setAutoPlayNext(false, false)
      flashNotice(ui("循环模式：播完停止"))
    }
  }, [flashNotice, videoSession])

  const handleToggleAutoPlayNext = useCallback(() => {
    setSingleLoop(false)
    videoSession.toggleAutoPlayNext()
  }, [videoSession])

  const handlePickSubtitleFile = useCallback((file: File) => {
    void subtitle.loadFile(file).then(res => {
      if (!res) return
      if (res.ok) {
        flashNotice(ui("已加载字幕 · {} 条", res.count))
        onToast?.(ui("已加载外置字幕：{}", res.fileName))
      } else {
        onToast?.(ui("未能从 {} 解析到有效字幕", res.fileName))
      }
    }).catch(() => {
      onToast?.(ui("读取外置字幕失败"))
    })
  }, [flashNotice, onToast, subtitle])

  const attemptAutoPlay = useCallback((video: HTMLVideoElement | null) => {
    if (!video || !isOpen || userPausedRef.current) return
    if (!video.paused) {
      setVidPlaying(true)
      return
    }
    const playPromise = video.play()
    if (playPromise && typeof playPromise.then === 'function') {
      void playPromise
        .then(() => { if (videoRef.current === video) setVidPlaying(!video.paused) })
        .catch(() => { if (videoRef.current === video) setVidPlaying(!video.paused) })
    } else {
      setVidPlaying(!video.paused)
    }
  }, [isOpen])

  const episodeIndex = isVideo && active
    ? episodeQueue.findIndex(ep => ep.path.toLowerCase() === active.path.toLowerCase())
    : -1
  const hasPrevEpisode = episodeIndex > 0
  const hasNextEpisode = episodeIndex >= 0 && episodeIndex < episodeQueue.length - 1

  const flushAndReleaseBeforeSwitch = useCallback(() => {
    const v = videoRef.current
    if (isVideo && active?.path && v && Number.isFinite(v.duration) && v.duration > 0) {
      videoSession.commitProgress(active.path, v.currentTime, v.duration, true)
    }
    releaseVideoElementDecoder(v)
  }, [active?.path, isVideo, videoSession])

  const switchToEpisode = useCallback((target: EpisodeQueueItem | undefined) => {
    if (!target || !onSelectEpisode) return
    if (active && target.path.toLowerCase() === active.path.toLowerCase()) return
    flushAndReleaseBeforeSwitch()
    onSelectEpisode(target.path)
  }, [active, flushAndReleaseBeforeSwitch, onSelectEpisode])

  const handleCloseViewer = useCallback(() => {
    if (!viewer) return
    flushAndReleaseBeforeSwitch()
    setEpisodeDrawerOpen(false)
    setSpeedMenuOpen(false)
    setSubtitlePopoverOpen(false)
    setSettingsPopoverOpen(false)
    onClose()
  }, [flushAndReleaseBeforeSwitch, onClose, viewer])

  const handlePopoutStandalone = useCallback(() => {
    if (!active || !onPopoutStandalone) return
    flushAndReleaseBeforeSwitch()
    setEpisodeDrawerOpen(false)
    setSpeedMenuOpen(false)
    setSubtitlePopoverOpen(false)
    setSettingsPopoverOpen(false)
    onPopoutStandalone(active)
  }, [active, flushAndReleaseBeforeSwitch, onPopoutStandalone])

  const handlePrevNav = useCallback(() => {
    if (isVideo && hasPrevEpisode) {
      switchToEpisode(episodeQueue[episodeIndex - 1])
      return
    }
    flushAndReleaseBeforeSwitch()
    onPrev()
  }, [episodeIndex, episodeQueue, flushAndReleaseBeforeSwitch, hasPrevEpisode, isVideo, onPrev, switchToEpisode])

  const handleNextNav = useCallback(() => {
    if (isVideo && hasNextEpisode) {
      switchToEpisode(episodeQueue[episodeIndex + 1])
      return
    }
    flushAndReleaseBeforeSwitch()
    onNext()
  }, [episodeIndex, episodeQueue, flushAndReleaseBeforeSwitch, hasNextEpisode, isVideo, onNext, switchToEpisode])

  const bumpHud = useCallback(() => {
    setHudVisible(true)
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current)
    idleTimerRef.current = window.setTimeout(() => {
      setHudVisible(false)
    }, 1800)
  }, [])

  useEffect(() => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    if (immersive) {
      setHudPinnedHover(false)
      setHudVisible(false)
    } else {
      setHudVisible(true)
    }
  }, [immersive])

  useEffect(() => {
    if (!isOpen) return
    bumpHud()
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current)
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    }
  }, [isOpen, bumpHud])

  const lastOpenedPathRef = useRef<string | null>(null)

  // Reset per-asset state ONLY when opening a new viewer session or switching to a different file path
  // (NEVER reset dragOffset / zoom / playback state when background detail hydration updates the same path!)
  useEffect(() => {
    if (!viewer) {
      lastOpenedPathRef.current = null
      return
    }
    if (lastOpenedPathRef.current === viewer.path) {
      return
    }
    lastOpenedPathRef.current = viewer.path
    setParamsOpen(viewer.hasAi)
    setImgScale(1)
    setImgPan({ x: 0, y: 0 })
    setRawDecodedPath(null)
    setOriginalLoading(false)
    setDragOffset({ x: 0, y: 0 })
    setNaturalDims(null)
    setVidError(false)
    setVidErrorHint('')
    setVidMetaReady(false)
    userPausedRef.current = false
    setVidTime(0)
    setVidDuration(0)
    setVidPlaying(false)
    setSpeedMenuOpen(false)
    setSubtitlePopoverOpen(false)
    setSettingsPopoverOpen(false)
    bumpHud()

    // Sync global single audio engine when opening an audio asset in Lightbox
    if (viewer.kind === 'audio') {
      if (audio.track?.path !== viewer.path) {
        audio.playTrack(viewer)
      }
    }
  }, [viewer, analysis, bumpHud]) // eslint-disable-line react-hooks/exhaustive-deps

  // Instant placeholder first, then stream & decode full lossless original in background; release on switch/close
  useEffect(() => {
    if (!isOpen || !isImage || !activeImagePath || !rawUrl) {
      setOriginalLoading(false)
      return
    }
    if (!imagePlaceholderUrl || rawDecodedPath === activeImagePath) {
      setOriginalLoading(false)
      return
    }
    let activeFlag = true
    const badgeTimer = window.setTimeout(() => {
      if (activeFlag) setOriginalLoading(true)
    }, 160)
    const preloader = new Image()
    preloader.decoding = 'async'
    const finishReady = () => {
      if (!activeFlag) return
      window.clearTimeout(badgeTimer)
      setOriginalLoading(false)
      setRawDecodedPath(activeImagePath)
    }
    preloader.onload = () => {
      if (!activeFlag) return
      if (typeof preloader.decode === 'function') {
        void preloader.decode().then(finishReady, finishReady)
      } else {
        finishReady()
      }
    }
    preloader.onerror = () => {
      if (!activeFlag) return
      window.clearTimeout(badgeTimer)
      setOriginalLoading(false)
    }
    preloader.src = rawUrl
    return () => {
      activeFlag = false
      window.clearTimeout(badgeTimer)
      preloader.onload = null
      preloader.onerror = null
      preloader.removeAttribute('src')
    }
  }, [isOpen, isImage, activeImagePath, rawUrl, imagePlaceholderUrl, rawDecodedPath])

  // Force-release hardware video decoder handle whenever Lightbox closes, switches asset, or unmounts
  useEffect(() => {
    const v = videoRef.current
    if (!isOpen && v) {
      releaseVideoElementDecoder(v)
    }
    return () => {
      if (vidLoadGuardRef.current !== undefined) {
        window.clearTimeout(vidLoadGuardRef.current)
        vidLoadGuardRef.current = undefined
      }
      if (v) {
        releaseVideoElementDecoder(v)
      }
    }
  }, [isOpen, active?.path, vidRetryNonce])

  // Timeout guard if a 4K/HEVC video fails to emit metadata within 12s so it never stalls at 00:00 / 00:00
  useEffect(() => {
    if (!isOpen || !isVideo || !rawUrl || vidError || vidMetaReady) return
    if (vidLoadGuardRef.current !== undefined) window.clearTimeout(vidLoadGuardRef.current)
    vidLoadGuardRef.current = window.setTimeout(() => {
      vidLoadGuardRef.current = undefined
      const v = videoRef.current
      if (!v || (v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Number.isFinite(v.duration) && v.duration > 0)) return
      try { v.pause() } catch { /* ignore */ }
      v.removeAttribute('src')
      try { v.load() } catch { /* ignore */ }
      setVidErrorHint(ui("视频加载超时或编码暂不支持内置解码，已安全释放解码器。"))
      setVidError(true)
    }, 12_000)
    return () => {
      if (vidLoadGuardRef.current !== undefined) {
        window.clearTimeout(vidLoadGuardRef.current)
        vidLoadGuardRef.current = undefined
      }
    }
  }, [isOpen, isVideo, rawUrl, vidError, vidMetaReady, vidRetryNonce])

  // Extract cover dominant colors for ambient audio glow
  const effectiveAudioCover = active?.kind === 'audio' ? customCoverUrl : undefined
  useEffect(() => {
    let alive = true
    if (!isAudio || !effectiveAudioCover) {
      setAmbientColors([])
      return
    }
    void extractDominantPalette(effectiveAudioCover).then(cols => {
      if (alive) setAmbientColors(cols)
    })
    return () => { alive = false }
  }, [isAudio, effectiveAudioCover])

  // Sync video volume & playbackRate
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.volume = vidVolume
    v.muted = vidMuted
  }, [vidVolume, vidMuted])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.playbackRate = vidRate
  }, [vidRate])

  const toggleVideoPlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      userPausedRef.current = false
      void v.play()
        .then(() => { if (videoRef.current === v) setVidPlaying(!v.paused) })
        .catch(() => { if (videoRef.current === v) setVidPlaying(!v.paused) })
      flashNotice(ui("播放"))
    } else {
      userPausedRef.current = true
      v.pause()
      setVidPlaying(false)
      flashNotice(ui("暂停"))
    }
  }, [flashNotice])


  const seekVideoBy = useCallback((deltaSec: number) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(v.duration)) return
    const next = clamp(v.currentTime + deltaSec, 0, v.duration)
    v.currentTime = next
    setVidTime(next)
    flashNotice(`${deltaSec > 0 ? '+' : ''}${deltaSec}s · ${formatDuration(next)}`)
  }, [flashNotice])

  const stepVideoFrame = useCallback((dir: -1 | 1) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(v.duration)) return
    userPausedRef.current = true
    v.pause()
    setVidPlaying(false)
    const next = clamp(v.currentTime + dir * (1 / 30), 0, v.duration)
    v.currentTime = next
    setVidTime(next)
    flashNotice(dir > 0 ? ui("步进 +1 帧") : ui("步退 -1 帧"))
  }, [flashNotice])

  const captureVideoFrame = useCallback(() => {
    void videoSession.captureInstantScreenshot()
  }, [videoSession])

  // Each viewer claims its own shortcuts before the gallery can handle them.
  useEffect(() => {
    if (!isOpen || !active) return
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null
      const inTextInput = Boolean(targetEl?.closest?.('textarea, select, [contenteditable]:not([contenteditable="false"]), [data-hotkey-recorder], input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"])'))
      if (canQuickEdit && onOpenInPrism && !e.defaultPrevented && !e.isComposing && !inTextInput && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleOpenInPrism()
        return
      }
      if (bypassHotkey(e)) return
      if (handleModeKey(e)) return
      const match = (action: HotkeyAction) => matchesHotkey(hotkeys, action, e)
      const consume = (action: () => void, updateHud = false) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        action()
        if (updateHud) bumpHud()
      }
      if (e.key === 'Escape' || match('dismiss')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (subtitlePopoverOpen) { setSubtitlePopoverOpen(false); return }
        if (settingsPopoverOpen) { setSettingsPopoverOpen(false); return }
        if (speedMenuOpen) { setSpeedMenuOpen(false); return }
        if (videoSession.gifModeOpen) { videoSession.setGifModeOpen(false); return }
        if (quickEdit.cropMode) { quickEdit.setCropMode(false); return }
        if (quickEdit.open) { quickEdit.setOpen(false); return }
        handleCloseViewer()
        return
      }
      if (isVideo) {
        if (match('playPause') && !e.repeat) consume(toggleVideoPlay, true)
        else if (match('seekBackward')) consume(() => seekVideoBy(-5), true)
        else if (match('seekForward')) consume(() => seekVideoBy(5), true)
        else if (match('screenshot') && !e.repeat) consume(captureVideoFrame, true)
        else if (match('episodePrevious') && hasPrevEpisode && !e.repeat) consume(() => switchToEpisode(episodeQueue[episodeIndex - 1]), true)
        else if (match('episodeNext') && hasNextEpisode && !e.repeat) consume(() => switchToEpisode(episodeQueue[episodeIndex + 1]), true)
        else if (match('speedReset')) consume(() => videoSession.setPlaybackRate(1), true)
        else if (match('speedDown')) consume(() => videoSession.setPlaybackRate(clamp(Number((vidRate - 0.25).toFixed(2)), 0.25, 4)), true)
        else if (match('speedUp')) consume(() => videoSession.setPlaybackRate(clamp(Number((vidRate + 0.25).toFixed(2)), 0.25, 4)), true)
        else if (match('frameBackward')) consume(() => stepVideoFrame(-1), true)
        else if (match('frameForward')) consume(() => stepVideoFrame(1), true)
        return
      }
      if (isAudio && match('playPause')) consume(audio.togglePlay)
      else if (isAudio && match('previousTrack')) consume(audio.playPrev)
      else if (isAudio && match('nextTrack')) consume(audio.playNext)
      else if (match('imagePrevious')) consume(onPrev)
      else if (match('imageNext')) consume(onNext)
      else if (isImage && match('imageCloseSpace')) consume(handleCloseViewer)
      else if (isImage && match('copyImage') && !window.getSelection()?.toString()) {
        consume(() => { void copyAssetImage(active!.id).then(() => onToast?.(ui("已复制图片"))).catch(() => onToast?.(ui("复制图片失败"))) })
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [hotkeys, isVideo, isAudio, isImage, subtitlePopoverOpen, settingsPopoverOpen, speedMenuOpen,
    toggleVideoPlay, seekVideoBy, stepVideoFrame, bumpHud, captureVideoFrame, videoSession, vidRate,
    hasPrevEpisode, hasNextEpisode, episodeQueue, episodeIndex, switchToEpisode, isOpen, active, handleCloseViewer, audio, onPrev, onNext, onToast, vidFullscreen, handleModeKey, canQuickEdit, onOpenInPrism, handleOpenInPrism, quickEdit])

  // Cursor-centered smooth wheel zoom (ImageGlass) / wheel volume (PotPlayer)
  const handleStageWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (target?.closest('.cs-ep-drawer, .cs-episode-drawer, .cs-gif-clip-bar, .cs-speed-popover, .cs-vid-popover, .cs-viewer-drawer')) {
      return
    }
    bumpHud()
    if (isImage) {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16
      setImgScale(prev => {
        const next = clamp(Number((prev * factor).toFixed(3)), 0.25, 8)
        if (Math.abs(next - prev) < 0.001) return prev
        const rect = mediaViewportRef.current?.getBoundingClientRect()
        const cx = rect ? rect.left + rect.width * 0.5 : window.innerWidth * 0.5
        const cy = rect ? rect.top + rect.height * 0.5 : window.innerHeight * 0.5
        const dx = e.clientX - cx
        const dy = e.clientY - cy
        const ratio = next / prev
        if (next <= 1.02) {
          setImgPan({ x: 0, y: 0 })
        } else {
          setImgPan(p => ({
            x: dx - (dx - p.x) * ratio,
            y: dy - (dy - p.y) * ratio
          }))
        }
        return next
      })
    } else if (isVideo) {
      e.preventDefault()
      const delta = e.deltaY < 0 ? 0.05 : -0.05
      const updated = videoSession.setVolume(clamp(Number((vidVolume + delta).toFixed(2)), 0, 1), true)
      flashNotice(ui("音量 {}%", Math.round(updated.volume * 100)))
    }
  }

  // Image pan drag when zoomed
  const handleImagePointerDown = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (e.button !== 0 || imgScale <= 1.01) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    imgPanRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initX: imgPan.x,
      initY: imgPan.y
    }
    setImgPanning(true)
  }

  const handleImagePointerMove = (e: ReactPointerEvent<HTMLImageElement>) => {
    const p = imgPanRef.current
    if (!p.active || e.pointerId !== p.pointerId) return
    setImgPan({
      x: p.initX + (e.clientX - p.startX),
      y: p.initY + (e.clientY - p.startY)
    })
  }

  const handleImagePointerUp = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (!imgPanRef.current.active) return
    imgPanRef.current.active = false
    setImgPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handleBackdropDoubleClick = (e: ReactMouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement
    if (
      target.closest(
        'img, video, button, input, .cs-viewer-topbar, .cs-viewer-bottom-hud, .cs-viewer-nav, .cs-viewer-drawer, .cs-ep-drawer, .cs-gif-clip-bar, .cs-resume-banner, .cs-viewer-audio-card, .cs-viewer-fallback'
      )
    ) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    handleCloseViewer()
  }

  const vidProgress = vidDuration > 0 ? clamp(vidTime / vidDuration, 0, 1) : 0
  const isCurrentAudio = Boolean(active && isAudio && audio.track?.path === active.path)
  const audioProgress = isCurrentAudio && audio.duration > 0 ? clamp(audio.currentTime / audio.duration, 0, 1) : 0
  const showHudNow = hudVisible || hudPinnedHover || isAudio || (isVideo && ((!vidPlaying && !immersive) || videoSession.gifModeOpen || speedMenuOpen || subtitlePopoverOpen || settingsPopoverOpen || episodeDrawerOpen || draggingSeek || Boolean(draggingAbHandle)))

  const backdrop = useBackdropDismissal(handleCloseViewer)
  const glowColorA = ambientColors[0] ?? 'var(--accent)'
  const glowColorB = ambientColors[1] ?? 'rgba(120, 96, 180, 0.5)'

  return (
    <div
      className={isOpen?'cs-viewer-shade mounted open':'cs-viewer-shade'}
      data-viewer-phase={isOpen?'open':'closed'}
      role="dialog"
      aria-modal={isOpen}
      aria-hidden={!isOpen}
      aria-label={ui("一体式媒体查看器")}
      {...backdrop}
      onDoubleClick={handleBackdropDoubleClick}
    >
      {isOpen && !vidFullscreen && (
        <div className="cs-viewer-window-drag-strip" aria-hidden="true"
          onPointerDown={backdropDrag.down} onPointerMove={backdropDrag.move}
          onPointerUp={backdropDrag.clear} onPointerCancel={backdropDrag.clear}
          onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} />
      )}
      {isMounted && active && (
        <div
          className="cs-viewer-motion-shell"
        >
          <div
            className={`cs-viewer-frame ${frameMaximized ? 'is-maximized' : ''} ${immersive ? 'is-immersive' : ''} ${pureScreen ? 'is-pure-screen' : ''} ${framePlacement.isPortrait ? 'is-portrait' : ''} ${frameDragging ? 'is-dragging' : ''} ${isVideo ? 'is-video-frame' : isImage ? 'is-image-frame' : 'is-audio-frame'}`}
            data-viewer-frame="true"
            data-viewer-maximized={frameMaximized ? 'true' : 'false'}
            data-viewer-pure-mode={pureScreen ? 'true' : 'false'}
            data-viewer-portrait={framePlacement.isPortrait ? 'true' : 'false'}
            onClick={e => e.stopPropagation()}
            onMouseMove={bumpHud}
            onMouseLeave={() => {
              if (!immersive) return
              if (idleTimerRef.current) {
                window.clearTimeout(idleTimerRef.current)
                idleTimerRef.current = null
              }
              setHudPinnedHover(false)
              setHudVisible(false)
            }}
            style={{
              width: `${framePlacement.width}px`,
              height: `${framePlacement.height}px`,
              transform: `translate3d(${framePlacement.left}px, ${framePlacement.top}px, 0px)`
            }}
          >
            {/* Dedicated docked top titlebar (floats & auto-hides in pure-screen / true-fullscreen) */}
            <header
              className={`cs-viewer-topbar is-docked-topbar ${immersive ? 'immersive-bar' : ''} ${!immersive || showHudNow ? 'visible' : 'idle'} ${frameDragging ? 'is-dragging' : ''}`}
              data-viewer-topbar="true"
              onMouseEnter={() => setHudPinnedHover(true)}
              onMouseLeave={() => { setHudPinnedHover(false); bumpHud() }}
              onPointerDown={handleTopbarPointerDown}
              onPointerMove={handleTopbarPointerMove}
              onPointerUp={handleTopbarPointerUp}
              onPointerCancel={handleTopbarPointerUp}
              onDoubleClick={e => {
                if (isViewerDragControl(e.target)) return
                e.stopPropagation()
                toggleMaximize()
              }}
            >
              <div className="cs-viewer-title">
                <span className="cs-viewer-title-name" title={active.name}>{active.name}</span>
                <span className="cs-viewer-title-meta cs-num">
                  {effectiveMediaWidth && effectiveMediaHeight ? `${effectiveMediaWidth} × ${effectiveMediaHeight} · ` : ''}
                  {formatBytes(active.sizeBytes)}
                </span>
                {isImage && originalLoading && (
                  <span className="cs-viewer-orig-badge" data-viewer-original-loading="true" role="status">
                    {ui("原图加载中")}
                  </span>
                )}
              </div>
              <div className="cs-viewer-controls">
                {onPopoutStandalone && (
                  <button
                    type="button"
                    className="cs-viewer-btn"
                    data-viewer-popout="true"
                    aria-label={ui("独立窗口打开")}
                    data-tip={ui("在独立窗口中打开")}
                    onClick={handlePopoutStandalone}
                  >
                    <AppWindow size={13} />
                    <span>{ui("独立窗口")}</span>
                  </button>
                )}
                {!canQuickEdit&&<button type="button" className="cs-viewer-btn" onClick={()=>{
                  videoRef.current?.pause()
                  if(isCurrentAudio&&audio.playing)audio.togglePlay()
                  void editMedia('editLocalMedia',{path:active.path,seconds:isVideo?vidTime:isCurrentAudio?audio.currentTime:0}).catch(err=>onToast?.(String(err)))
                }}>{ui('编辑')}</button>}
                <button
                  type="button"
                  className="cs-viewer-btn"
                  data-tip={ui("用其他软件打开")}
                  onClick={() => onOpenDefault(active)}
                >
                  <ExternalLink size={13} />
                  <span>{ui("其他软件")}</span>
                </button>
                {(isImage || isVideo) && (
                  <button type="button" className="cs-viewer-btn" data-tip={ui("设为全屏背景")} onClick={onSetBackground}>
                    <ImageIcon size={13} />
                    <span>{ui("设为背景")}</span>
                  </button>
                )}
                {isImage && (
                  <button
                    type="button"
                    className="cs-viewer-btn"
                    data-tip={ui("切换 1:1 原尺寸 / 适应窗口")}
                    onClick={() => {
                      if (imgScale > 1.05) {
                        setImgScale(1)
                        setImgPan({ x: 0, y: 0 })
                        flashNotice(ui("适应窗口"))
                      } else {
                        setImgScale(2)
                        setImgPan({ x: 0, y: 0 })
                        flashNotice(ui("1:1 原尺寸"))
                      }
                    }}
                  >
                    {imgScale > 1.05 ? <ZoomOut size={13} /> : <ZoomIn size={13} />}
                    <span>{imgScale > 1.05 ? ui("适应") : '1:1'}</span>
                  </button>
                )}
                {canQuickEdit && (
                  <button
                    type="button"
                    className={`cs-viewer-btn ${quickEdit.open ? 'active' : ''}`}
                    data-viewer-quick-edit-toggle="true"
                    data-tip={ui("调色")}
                    onClick={() => quickEdit.setOpen(v => !v)}
                  >
                    <SlidersHorizontal size={13} />
                    <span>{ui("调色")}</span>
                  </button>
                )}
                {canQuickEdit && onOpenInPrism && (
                  <button
                    type="button"
                    className="cs-viewer-btn"
                    data-viewer-open-prism="true"
                    data-tip={ui("在 IR Prism 中无损继续精修 · E")}
                    onClick={handleOpenInPrism}
                  >
                    <Sparkles size={13} />
                    <span>IR Prism</span>
                  </button>
                )}
                {showParams && (
                  <button
                    type="button"
                    className={`cs-viewer-btn ${paramsOpen ? 'active' : ''}`}
                    data-tip={ui("AI 参数速览")}
                    onClick={() => setParamsOpen(v => !v)}
                  >
                    <Sparkles size={13} />
                    <span>{ui("参数")}</span>
                  </button>
                )}
                <ViewerModeButtons
                  className="cs-viewer-btn icon-only"
                  pureScreen={pureScreen}
                  isMaximized={isMaximized}
                  fullscreen={vidFullscreen}
                  togglePure={togglePure}
                  toggleMaximize={toggleMaximize}
                  toggle={toggleVideoFullscreen}
                />
                <button type="button" className="cs-viewer-btn icon-only danger" data-tip={ui("关闭 · Esc")} onClick={handleCloseViewer} aria-label={ui("关闭查看器")}>
                  <X size={14} />
                </button>
              </div>
            </header>

            {/* PotPlayer-style strict middle partition: Left Pure Media Column + Right External Docked Panel */}
            <div className="cs-viewer-body">
              <div
                ref={videoStageRef}
                className={`cs-viewer-main-col ${immersive ? 'is-fullscreen-col' : ''} ${immersive && !showHudNow ? 'hud-hidden' : 'hud-visible'}`}
                onMouseMove={bumpHud}
              >
                <div
                  ref={mediaViewportRef}
                  className={`cs-viewer-stage is-docked-viewport ${isVideo ? 'is-video-stage' : ''} ${isImage ? 'is-image-stage' : ''} ${showHudNow ? 'hud-visible' : 'hud-hidden'}`}
                  data-viewer-media-viewport="true"
                  onWheel={handleStageWheel}
                >
                  {isVideo && immersive && (
                    <div className={`cs-video-hud-scrim ${showHudNow ? 'visible' : ''}`} aria-hidden="true" />
                  )}

                  <button
                    type="button"
                    className={`cs-viewer-nav prev ${showHudNow ? 'visible' : ''}`}
                    disabled={isVideo ? (!hasPrevEpisode && !hasPrev) : !hasPrev}
                    onClick={handlePrevNav}
                    data-tip={isVideo && hasPrevEpisode ? ui("上一集 · [") : ui("上一项 · ←")}
                  >
                    <ChevronLeft size={19} />
                  </button>

                  {/* Center HUD feedback badge (speed / volume / zoom / frame step) */}
                  {hudNotice && <div className="cs-viewer-hud-toast">{hudNotice}</div>}

                  {/* 1ms screenshot shutter micro-feedback */}
                  {isVideo && videoSession.shutterFlash && <div className="cs-video-shutter-flash" aria-hidden="true" />}

                  {/* Frosted resume playback banner */}
                  {isVideo && videoSession.resumePrompt && videoSession.resumePrompt.path === active.path && (
                    <div className="cs-resume-banner" role="status" onClick={e => e.stopPropagation()}>
                      <span className="cs-num">{ui("已从")} {formatDuration(videoSession.resumePrompt.positionSec)} {ui("继续播放")}</span>
                      <button type="button" className="cs-resume-restart-btn" onClick={videoSession.restartFromBeginning}>
                        <RotateCcw size={12} />{ui("重新开始")}
                      </button>
                    </div>
                  )}

                  {/* Frosted screenshot / GIF export toast with optional thumbnail preview */}
                  {isVideo && videoSession.shotToast && (
                    <div className="cs-shot-toast" role="status" onClick={e => e.stopPropagation()}>
                      {videoSession.shotToast.previewDataUrl && (
                        <img className="cs-shot-toast-thumb" src={videoSession.shotToast.previewDataUrl} alt={ui("截图缩略图")} />
                      )}
                      <div className="cs-shot-toast-text">
                        <strong>{videoSession.shotToast.message}</strong>
                        {videoSession.shotToast.fileName && <span className="cs-num">{videoSession.shotToast.fileName}</span>}
                      </div>
                    </div>
                  )}

                  {/* Pure unobstructed Video Canvas */}
                  {isVideo && rawUrl ? (
                    vidError ? (
                      <div className="cs-viewer-fallback">
                        <p>{vidErrorHint || ui("当前视频编码暂不被内置播放器直接解码（如 MKV / HEVC），可一键交由系统默认播放器播放。")}</p>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            className="cs-ghost-btn"
                            onClick={() => {
                              setVidError(false)
                              setVidErrorHint('')
                              setVidMetaReady(false)
                              setVidRetryNonce(n => n + 1)
                            }}
                          >
                            {ui("重新尝试")}
                          </button>
                          <button className="cs-primary-btn" onClick={() => onOpenDefault(active)}>
                            <ExternalLink size={14} />{ui("用其他软件打开")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <video
                          crossOrigin="anonymous"
                          ref={videoRef}
                          key={`${active.path}:${vidRetryNonce}`}
                          className="cs-viewer-video"
                          src={isOpen ? rawUrl : undefined}
                          poster={active.thumbUrl}
                          autoPlay={isOpen}
                          playsInline
                          preload="metadata"
                          onClick={e => { e.stopPropagation(); if (e.detail <= 1) toggleVideoPlay() }}
                          draggable={false}
                          onDoubleClick={e => {
                            e.stopPropagation()
                            toggleVideoFullscreen()
                          }}
                          onLoadedMetadata={e => {
                            if (vidLoadGuardRef.current !== undefined) {
                              window.clearTimeout(vidLoadGuardRef.current)
                              vidLoadGuardRef.current = undefined
                            }
                            const v = e.currentTarget
                            if (v.videoWidth > 0 && v.videoHeight > 0) {
                              setNaturalDims({ path: active.path, w: v.videoWidth, h: v.videoHeight })
                            }
                            const dur = Number.isFinite(v.duration) ? v.duration : 0
                            setVidDuration(dur)
                            setVidMetaReady(dur > 0)
                            v.volume = vidVolume
                            v.muted = vidMuted
                            if (dur > 0) {
                              videoSession.applyMetadataMemory(v, active.path, dur)
                            }
                            setVidPlaying(!v.paused)
                            attemptAutoPlay(v)
                          }}
                          onCanPlay={e => {
                            setVidPlaying(!e.currentTarget.paused)
                            attemptAutoPlay(e.currentTarget)
                          }}
                          onTimeUpdate={e => {
                            videoSession.handleTimeTickLoopPreview(e.currentTarget)
                            if (!draggingSeek) setVidTime(e.currentTarget.currentTime)
                            if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                              videoSession.commitProgress(active.path, e.currentTarget.currentTime, e.currentTarget.duration, false)
                            }
                          }}
                          onPlay={e => setVidPlaying(!e.currentTarget.paused)}
                          onPlaying={e => setVidPlaying(!e.currentTarget.paused)}
                          onPause={e => {
                            setVidPlaying(false)
                            if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                              videoSession.commitProgress(active.path, e.currentTarget.currentTime, e.currentTarget.duration, true)
                            }
                          }}
                          onEnded={e => {
                            if (singleLoop) {
                              e.currentTarget.currentTime = 0
                              setVidTime(0)
                              void e.currentTarget.play()
                                .then(() => { if (videoRef.current === e.currentTarget) setVidPlaying(!e.currentTarget.paused) })
                                .catch(() => { if (videoRef.current === e.currentTarget) setVidPlaying(!e.currentTarget.paused) })
                              return
                            }
                            setVidPlaying(false)
                            markWatched(active.path);videoSession.clearProgressFor(active.path, true)
                            if (videoSession.autoPlayNext && hasNextEpisode) {
                              switchToEpisode(episodeQueue[episodeIndex + 1])
                            }
                          }}
                          onStalled={() => {
                            const v = videoRef.current
                            if (!v || v.paused || v.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return
                            if (vidLoadGuardRef.current !== undefined) window.clearTimeout(vidLoadGuardRef.current)
                            vidLoadGuardRef.current = window.setTimeout(() => {
                              vidLoadGuardRef.current = undefined
                              const cur = videoRef.current
                              if (!cur || cur.paused || cur.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return
                              try { cur.pause() } catch { /* ignore */ }
                              cur.removeAttribute('src')
                              try { cur.load() } catch { /* ignore */ }
                              setVidErrorHint(ui("视频缓冲停滞，已安全释放解码器，可尝试重播或用其他软件打开。"))
                              setVidError(true)
                            }, 8500)
                          }}
                          onError={() => {
                            const v = videoRef.current
                            if (v) {
                              try { v.pause() } catch { /* ignore */ }
                              v.removeAttribute('src')
                              try { v.load() } catch { /* ignore */ }
                            }
                            setVidError(true)
                          }}
                        />

                        {/* Synchronized external subtitle overlay inside pure media viewport, strictly above docked bottom bar */}
                        <VideoSubtitleOverlay
                          cues={subtitle.cues}
                          currentTimeSec={vidTime}
                          enabled={subtitle.enabled}
                          size={subtitle.size}
                          offsetSec={subtitle.offsetSec}
                          hudVisible={immersive && showHudNow}
                        />
                      </>
                    )
                  ) : isAudio && rawUrl ? (
                    /* Ambient Glow Audio Player (ZERO native controls, synced with Global Audio Engine) */
                    <div className="cs-viewer-audio-card">
                      <div
                        className="cs-audio-ambient-glow"
                        style={{
                          background: `radial-gradient(circle at 30% 25%, ${glowColorA}, transparent 62%), radial-gradient(circle at 75% 75%, ${glowColorB}, transparent 62%)`
                        }}
                      />
                      <div className={`cs-viewer-audio-art ${isCurrentAudio && audio.playing ? 'playing' : ''}`}>
                        {effectiveAudioCover ? (
                          <img src={effectiveAudioCover} alt={active.name} />
                        ) : (
                          <AudioLines size={54} style={{ color: 'var(--accent)' }} />
                        )}
                      </div>

                      <div className="cs-viewer-audio-info">
                        <strong>{active.name}</strong>
                        <span className="cs-num">
                          {active.extension.replace(/^\./, '').toUpperCase()} · {formatBytes(active.sizeBytes)}
                        </span>
                      </div>

                      <div className={`cs-ambient-eq ${isCurrentAudio && audio.playing ? 'playing' : ''}`} aria-hidden="true">
                        {Array.from({ length: 16 }).map((_, idx) => (
                          <span key={idx} style={{ animationDelay: `${(idx * 0.08).toFixed(2)}s` }} />
                        ))}
                      </div>

                      <div
                        ref={audioSeekRef}
                        className="cs-pot-seek-wrap"
                        style={{ width: '100%' }}
                        onPointerDown={e => {
                          e.preventDefault()
                          e.currentTarget.setPointerCapture(e.pointerId)
                          setAudioDraggingSeek(true)
                          const rect = audioSeekRef.current?.getBoundingClientRect()
                          if (rect && rect.width > 0) {
                            const r = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                            setAudioHoverRatio(r)
                            if (!isCurrentAudio) audio.playTrack(active, r)
                            else audio.seekRatio(r)
                          }
                        }}
                        onPointerMove={e => {
                          const rect = audioSeekRef.current?.getBoundingClientRect()
                          if (!rect || rect.width <= 0) return
                          const r = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                          setAudioHoverRatio(r)
                          if (audioDraggingSeek) audio.seekRatio(r)
                        }}
                        onPointerUp={e => {
                          if (audioDraggingSeek) {
                            setAudioDraggingSeek(false)
                            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                          }
                        }}
                        onPointerLeave={() => { if (!audioDraggingSeek) setAudioHoverRatio(null) }}
                      >
                        {audioHoverRatio !== null && audio.duration > 0 && (
                          <span
                            className="cs-seek-bubble"
                            style={{ left: `${clamp(audioHoverRatio * 100, 6, 94).toFixed(1)}%` }}
                          >
                            {formatDuration(audioHoverRatio * audio.duration)}
                          </span>
                        )}
                        <div className="cs-pot-seek-rail">
                          <div className="cs-pot-seek-fill" style={{ width: `${(audioProgress * 100).toFixed(2)}%` }} />
                          <span className="cs-pot-seek-thumb" style={{ left: `${(audioProgress * 100).toFixed(2)}%` }} />
                        </div>
                      </div>

                      <div className="cs-audio-time-row cs-num">
                        <span>{formatDuration(isCurrentAudio ? audio.currentTime : 0)}</span>
                        <span>{formatDuration(isCurrentAudio ? audio.duration : 0)}</span>
                      </div>

                      <div className="cs-audio-transport-row">
                        <button
                          type="button"
                          className={`cs-viewer-btn ${audio.loop ? 'active' : ''}`}
                          data-tip={audio.loop ? ui("单曲循环已开启") : ui("单曲循环")}
                          onClick={audio.toggleLoop}
                        >
                          <Repeat size={14} />
                        </button>
                        <button type="button" className="cs-viewer-btn" data-tip={ui("上一首")} onClick={audio.playPrev}>
                          <SkipBack size={16} />
                        </button>
                        <button
                          type="button"
                          className="cs-audio-main-play"
                          data-tip={isCurrentAudio && audio.playing ? ui("暂停 · Space") : ui("播放 · Space")}
                          onClick={() => {
                            if (!isCurrentAudio) audio.playTrack(active)
                            else audio.togglePlay()
                          }}
                        >
                          {isCurrentAudio && audio.playing ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: 2 }} />}
                        </button>
                        <button type="button" className="cs-viewer-btn" data-tip={ui("下一首")} onClick={audio.playNext}>
                          <SkipForward size={16} />
                        </button>
                        {onPickAudioCover && (
                          <button
                            type="button"
                            className="cs-viewer-btn"
                            data-tip={ui("自定义封面")}
                            onClick={() => onPickAudioCover(active)}
                          >
                            <ImagePlus size={14} />
                          </button>
                        )}
                      </div>

                      <div className="cs-audio-vol-row">
                        <button type="button" className="cs-viewer-btn" data-tip={audio.muted ? ui("取消静音") : ui("静音")} onClick={audio.toggleMute}>
                          {audio.muted || audio.volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                        </button>
                        <input
                          type="range"
                          className="cs-mini-volume"
                          style={{ width: 112 }}
                          min={0}
                          max={1}
                          step={0.02}
                          value={audio.muted ? 0 : audio.volume}
                          onChange={e => audio.setVolume(Number(e.target.value))}
                          aria-label={ui("音频音量")}
                        />
                      </div>
                    </div>
                  ) : (
                    /* Pure Unobstructed Zoomable Image Viewport (+ Optional Quick Edit Overlay) */
                    <div className="vqe-img-wrap">
                      <canvas ref={quickEdit.previewCanvas} className="iv-edit-canvas" aria-hidden="true"
                  hidden={!quickEdit.previewWidth} style={{transform: `translate3d(${imgPan.x.toFixed(1)}px, ${imgPan.y.toFixed(1)}px, 0) scale(${imgScale})`}}/>
                <img
                        className={`cs-viewer-img ${imgScale > 1.02 ? 'can-pan' : ''} ${imgPanning ? 'panning' : ''}`}
                        src={effectiveImageSrc}
                        alt={active.name}
                        draggable={false}
                        onLoad={e => {
                          const im = e.currentTarget
                          if (im.naturalWidth > 0 && im.naturalHeight > 0) {
                            setNaturalDims({ path: active.path, w: im.naturalWidth, h: im.naturalHeight })
                          }
                        }}
                        style={{
                          transform: `translate3d(${imgPan.x.toFixed(1)}px, ${imgPan.y.toFixed(1)}px, 0) scale(${imgScale})`,opacity:quickEdit.previewWidth?0:1
                        }}
                        onPointerDown={handleImagePointerDown}
                        onPointerMove={handleImagePointerMove}
                        onPointerUp={handleImagePointerUp}
                        onPointerCancel={handleImagePointerUp}
                        onDoubleClick={e => {
                          e.stopPropagation()
                          if (imgScale > 1.05) {
                            setImgScale(1)
                            setImgPan({ x: 0, y: 0 })
                          flashNotice(ui("适应窗口"))
                        } else {
                          setImgScale(2)
                          setImgPan({ x: 0, y: 0 })
                        }
                      }}
                    />
                      {canQuickEdit && quickEdit.cropMode && (
                        <ViewerQuickCropOverlay
                          crop={quickEdit.normalizedCrop}
                          aspect={quickEdit.cropAspect}
                          onChange={quickEdit.setNormalizedCrop}
                        />
                      )}
                    </div>
                  )}
                  {canQuickEdit && quickEdit.open && (
                    <ViewerQuickEditBar
                      cropMode={quickEdit.cropMode}
                      cropAspect={quickEdit.cropAspect}
                      normalizedCrop={quickEdit.normalizedCrop}
                      color={quickEdit.color}
                      hasChanges={quickEdit.hasChanges}
                      savingCopy={quickEdit.savingCopy}
                      onToggleCropMode={() => quickEdit.setCropMode(v => !v)}
                      onChangeCropAspect={quickEdit.setCropAspect}
                      onChangeCrop={quickEdit.setNormalizedCrop}
                      onRotateCcw={quickEdit.rotateCcw}
                      onRotateCw={quickEdit.rotateCw}
                      onFlipX={quickEdit.toggleFlipX}
                      onFlipY={quickEdit.toggleFlipY}
                      onChangeColor={patch => quickEdit.setColor(prev => ({ ...prev, ...patch }))}
                      onReset={quickEdit.resetAll}
                      onSaveCopy={() => void quickEdit.saveCopyAsync()}
                      onOpenInPrism={handleOpenInPrism}
                    />
                  )}

                  <button
                    type="button"
                    className={`cs-viewer-nav next ${showHudNow ? 'visible' : ''}`}
                    disabled={isVideo ? (!hasNextEpisode && !hasNext) : !hasNext}
                    onClick={handleNextNav}
                    data-tip={isVideo && hasNextEpisode ? ui("下一集 · ]") : ui("下一项 · →")}
                  >
                    <ChevronRight size={19} />
                  </button>

                  {/* Fullscreen / pure-screen floating episode drawer fallback */}
                  {isVideo && immersive && episodeQueue.length > 0 && (
                    <VideoEpisodeDrawer
                      open={episodeDrawerOpen}
                      docked={false}
                      episodes={episodeQueue}
                      currentPath={active.path}
                      progressByKey={videoSession.progressByKey}
                      onSelectEpisode={ep => switchToEpisode(ep)}
                      onClose={() => {
                        setEpisodeDrawerOpen(false)
                        setEpisodeDrawerHoverOnly(false)
                      }}
                      onEdgeHoverOpen={() => {
                        setEpisodeDrawerHoverOnly(true)
                        setEpisodeDrawerOpen(true)
                      }}
                      onDrawerMouseLeave={() => {
                        if (episodeDrawerHoverOnly) {
                          setEpisodeDrawerOpen(false)
                          setEpisodeDrawerHoverOnly(false)
                        }
                      }}
                    />
                  )}
                </div>

                {/* Dedicated docked bottom video control bar (strictly BELOW media viewport; floats in pure/fullscreen) */}
                {isVideo && rawUrl && !vidError && (
                  <footer
                    className={`cs-viewer-bottom-hud cs-video-dock-bar ${immersive ? 'is-fullscreen-hud' : ''} ${!immersive || showHudNow ? 'visible' : ''}`}
                    data-video-control-capsule="true"
                    data-video-dock-bar="true"
                    onMouseEnter={() => setHudPinnedHover(true)}
                    onMouseLeave={() => { setHudPinnedHover(false); bumpHud() }}
                  >
                    <VideoGifClipBar
                      open={videoSession.gifModeOpen}
                      durationSec={vidDuration}
                      currentTimeSec={vidTime}
                      pointA={videoSession.pointA}
                      pointB={videoSession.pointB}
                      loopPreview={videoSession.loopPreview}
                      exporting={videoSession.gifExporting}
                      outputDir={videoSession.gifExportDir}
                      onSetPointA={videoSession.updatePointA}
                      onSetPointB={videoSession.updatePointB}
                      onNudgeA={videoSession.nudgePointA}
                      onNudgeB={videoSession.nudgePointB}
                      onToggleLoopPreview={videoSession.toggleLoopPreview}
                      onJumpTo={sec => {
                        if (videoRef.current && vidDuration > 0) {
                          videoRef.current.currentTime = clamp(sec, 0, vidDuration)
                          setVidTime(clamp(sec, 0, vidDuration))
                        }
                      }}
                      onPickOutputDir={() => void videoSession.handlePickGifDir()}
                      onExport={() => void videoSession.handleExportGif()}
                      onCancelExport={videoSession.handleCancelGifExport}
                      onClose={() => videoSession.setGifModeOpen(false)}
                    />
                    <div
                      ref={seekBarRef}
                      className={`cs-pot-seek-wrap ${draggingSeek ? 'is-dragging' : ''}`}
                      onPointerDown={e => {
                        e.preventDefault()
                        e.currentTarget.setPointerCapture(e.pointerId)
                        const rect = seekBarRef.current?.getBoundingClientRect()
                        const r = rect && rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : 0
                        const target = e.target as HTMLElement
                        const abRole = target.dataset.abHandle as 'a' | 'b' | undefined
                        if (abRole && videoSession.gifModeOpen && vidDuration > 0) {
                          setDraggingAbHandle(abRole)
                          if (abRole === 'a') videoSession.updatePointA(r * vidDuration)
                          else videoSession.updatePointB(r * vidDuration)
                          return
                        }
                        setDraggingSeek(true)
                        if (rect && rect.width > 0 && videoRef.current && vidDuration > 0) {
                          setHoverSeekRatio(r)
                          videoRef.current.currentTime = r * vidDuration
                          setVidTime(r * vidDuration)
                        }
                      }}
                      onPointerMove={e => {
                        const rect = seekBarRef.current?.getBoundingClientRect()
                        if (!rect || rect.width <= 0) return
                        const r = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                        setHoverSeekRatio(r)
                        if (draggingAbHandle && vidDuration > 0) {
                          if (draggingAbHandle === 'a') videoSession.updatePointA(r * vidDuration)
                          else videoSession.updatePointB(r * vidDuration)
                          return
                        }
                        if (draggingSeek && videoRef.current && vidDuration > 0) {
                          videoRef.current.currentTime = r * vidDuration
                          setVidTime(r * vidDuration)
                        }
                      }}
                      onPointerUp={e => {
                        if (draggingAbHandle) {
                          setDraggingAbHandle(null)
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                        }
                        if (draggingSeek) {
                          setDraggingSeek(false)
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                          if (videoRef.current && vidDuration > 0) {
                            videoSession.commitProgress(active.path, videoRef.current.currentTime, vidDuration, true)
                          }
                        }
                      }}
                      onPointerLeave={() => { if (!draggingSeek && !draggingAbHandle) setHoverSeekRatio(null) }}
                    >
                      {isOpen && rawUrl && vidMetaReady && vidDuration > 0 && !vidError ? (
                        <VideoSeekPreview key={rawUrl} src={rawUrl} ratio={hoverSeekRatio} duration={vidDuration} ready={vidMetaReady} />
                      ) : hoverSeekRatio !== null && vidDuration > 0 ? (
                        <span className="cs-seek-bubble" style={{ left: `${clamp(hoverSeekRatio * 100, 6, 94).toFixed(1)}%` }}>
                          {formatDuration(hoverSeekRatio * vidDuration)}
                        </span>
                      ) : null}
                      <div className="cs-pot-seek-rail">
                        {videoSession.gifModeOpen && vidDuration > 0 && (
                          <>
                            <div
                              className="cs-pot-ab-range"
                              style={{
                                left: `${clamp((videoSession.pointA / vidDuration) * 100, 0, 100).toFixed(2)}%`,
                                width: `${clamp(((videoSession.pointB - videoSession.pointA) / vidDuration) * 100, 0, 100).toFixed(2)}%`
                              }}
                            />
                            <span
                              className="cs-pot-ab-handle is-a"
                              data-ab-handle="a"
                              style={{ left: `${clamp((videoSession.pointA / vidDuration) * 100, 0, 100).toFixed(2)}%` }}
                              title={ui("起点 A {}", formatDuration(videoSession.pointA))}
                            >A</span>
                            <span
                              className="cs-pot-ab-handle is-b"
                              data-ab-handle="b"
                              style={{ left: `${clamp((videoSession.pointB / vidDuration) * 100, 0, 100).toFixed(2)}%` }}
                              title={ui("终点 B {}", formatDuration(videoSession.pointB))}
                            >B</span>
                          </>
                        )}
                        <div className="cs-pot-seek-fill" style={{ width: `${(vidProgress * 100).toFixed(2)}%` }} />
                        <span className="cs-pot-seek-thumb" style={{ left: `${(vidProgress * 100).toFixed(2)}%` }} />
                      </div>
                    </div>

                    <div className="cs-pot-bar-row">
                      <div className="cs-pot-group">
                        {episodeQueue.length > 1 && (
                          <button
                            type="button"
                            className="cs-viewer-btn icon-only"
                            aria-label={ui("上一集")}
                            data-tip={ui("上一集 · [")}
                            disabled={!hasPrevEpisode}
                            onClick={() => switchToEpisode(episodeQueue[episodeIndex - 1])}
                          >
                            <SkipBack size={13} />
                          </button>
                        )}
                        <button type="button" className="cs-vid-play-pill" aria-label={vidPlaying ? ui("暂停") : ui("播放")} data-tip={vidPlaying ? ui("暂停 · Space") : ui("播放 · Space")} onClick={toggleVideoPlay}>
                          {vidPlaying ? <Pause size={14} /> : <Play size={14} style={{ marginLeft: 1.5 }} />}
                        </button>
                        {episodeQueue.length > 1 && (
                          <button
                            type="button"
                            className="cs-viewer-btn icon-only"
                            aria-label={ui("下一集")}
                            data-tip={ui("下一集 · ]")}
                            disabled={!hasNextEpisode}
                            onClick={() => switchToEpisode(episodeQueue[episodeIndex + 1])}
                          >
                            <SkipForward size={13} />
                          </button>
                        )}
                        <span className="cs-pot-time cs-num">
                          {formatDuration(vidTime)} <em>/ {formatDuration(vidDuration)}</em>
                        </span>
                      </div>

                      <div className="cs-pot-group cs-pot-group-right">
                        <div className="cs-speed-picker">
                          <button
                            type="button"
                            className={`cs-viewer-btn cs-num ${speedMenuOpen ? 'active' : ''}`}
                            aria-label={ui("倍速选择")}
                            aria-expanded={speedMenuOpen}
                            data-tip={ui("倍速播放 · Z/X/C")}
                            onClick={() => setSpeedMenuOpen(v => !v)}
                          >
                            {vidRate}x
                          </button>
                          {speedMenuOpen && (
                            <div className="cs-speed-popover" role="menu" aria-label={ui("播放倍速选项")}>
                              {VIDEO_SPEED_OPTIONS.map(rate => (
                                <button
                                  key={rate}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={vidRate === rate}
                                  className={`cs-speed-option cs-num ${vidRate === rate ? 'active' : ''}`}
                                  onClick={() => {
                                    videoSession.setPlaybackRate(rate)
                                    setSpeedMenuOpen(false)
                                  }}
                                >
                                  {rate}x
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          className={`cs-viewer-btn ${videoSession.autoPlayNext && !singleLoop ? 'active' : ''}`}
                          aria-label={ui("自动连播")}
                          aria-pressed={videoSession.autoPlayNext && !singleLoop}
                          data-tip={singleLoop ? ui("当前为单集循环（点击切回自动连播）") : (videoSession.autoPlayNext ? ui("自动连播已开启") : ui("自动连播已关闭"))}
                          onClick={handleToggleAutoPlayNext}
                        >
                          <Repeat size={13} />
                          <span className="cs-vid-btn-label">{ui("连播")}</span>
                        </button>
                        <button
                          ref={subtitleBtnRef}
                          type="button"
                          className={`cs-viewer-btn ${subtitlePopoverOpen || (subtitle.hasSubtitle && subtitle.enabled) ? 'active' : ''}`}
                          data-video-subtitle-btn="true"
                          aria-label={ui("字幕设置")}
                          aria-expanded={subtitlePopoverOpen}
                          data-tip={subtitle.hasSubtitle ? ui("外置字幕：{}", subtitle.fileName) : ui("加载外置字幕 (.srt/.vtt/.ass)")}
                          onClick={() => {
                            setSpeedMenuOpen(false)
                            setSettingsPopoverOpen(false)
                            setSubtitlePopoverOpen(v => !v)
                          }}
                        >
                          <Subtitles size={13} />
                          <span className="cs-vid-btn-label">{ui("字幕")}</span>
                        </button>
                        <button
                          ref={settingsBtnRef}
                          type="button"
                          className={`cs-viewer-btn ${settingsPopoverOpen ? 'active' : ''}`}
                          data-video-settings-btn="true"
                          aria-label={ui("播放器设置")}
                          aria-expanded={settingsPopoverOpen}
                          data-tip={ui("播放设置（倍速 / 循环 / 音量）")}
                          onClick={() => {
                            setSpeedMenuOpen(false)
                            setSubtitlePopoverOpen(false)
                            setSettingsPopoverOpen(v => !v)
                          }}
                        >
                          <SlidersHorizontal size={13} />
                          <span className="cs-vid-btn-label">{ui("设置")}</span>
                        </button>
                        <button
                          type="button"
                          className={`cs-viewer-btn ${videoSession.gifModeOpen ? 'active' : ''}`}
                          aria-label={ui("导出 GIF")}
                          aria-pressed={videoSession.gifModeOpen}
                          data-tip={ui("A→B 区间导出循环 GIF")}
                          onClick={videoSession.toggleGifMode}
                        >
                          <Film size={13} />
                          <span className="cs-vid-btn-label">{ui("导出 GIF")}</span>
                        </button>
                        <button
                          type="button"
                          className="cs-viewer-btn icon-only"
                          aria-label={ui("原画截图")}
                          data-tip={ui("原画瞬间截图 · S")}
                          onClick={captureVideoFrame}
                        >
                          <Camera size={13} />
                        </button>
                        {episodeQueue.length > 0 && (
                          <button
                            type="button"
                            className={`cs-viewer-btn ${episodeDrawerOpen ? 'active' : ''}`}
                            aria-label={ui("选集")}
                            aria-expanded={episodeDrawerOpen}
                            data-tip={ui("剧集列表 ({}/{})", episodeIndex >= 0 ? episodeIndex + 1 : 1, episodeQueue.length)}
                            onClick={() => {
                              setEpisodeDrawerHoverOnly(false)
                              setEpisodeDrawerOpen(v => !v)
                            }}
                          >
                            <ListVideo size={13} />
                            <span className="cs-vid-btn-label">{ui("选集")}</span>
                          </button>
                        )}
                        <span className="cs-vid-sep" aria-hidden="true" />
                        <div className="cs-vid-vol-cluster">
                          <button
                            type="button"
                            className="cs-viewer-btn icon-only"
                            data-tip={vidMuted || vidVolume === 0 ? ui("取消静音") : ui("静音")}
                            onClick={videoSession.toggleMute}
                          >
                            {vidMuted || vidVolume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
                          </button>
                          <input
                            type="range"
                            className="cs-mini-volume"
                            min={0}
                            max={1}
                            step={0.02}
                            value={vidMuted ? 0 : vidVolume}
                            onChange={e => {
                              videoSession.setVolume(Number(e.target.value), true)
                            }}
                            aria-label={ui("视频音量")}
                          />
                        </div>
                        <ViewerModeButtons
                          className="cs-viewer-btn icon-only"
                          showMaximize={false}
                          pureScreen={pureScreen}
                          fullscreen={vidFullscreen}
                          togglePure={togglePure}
                          toggle={toggleVideoFullscreen}
                        />
                      </div>
                    </div>
                  </footer>
                )}

                {isVideo && rawUrl && !vidError && (
                  <>
                    <VideoSubtitlePopover
                      open={subtitlePopoverOpen}
                      anchorEl={subtitleBtnRef.current}
                      fileName={subtitle.fileName}
                      cueCount={subtitle.cues.length}
                      enabled={subtitle.enabled}
                      size={subtitle.size}
                      offsetSec={subtitle.offsetSec}
                      onPickFile={handlePickSubtitleFile}
                      onToggleEnabled={subtitle.toggleEnabled}
                      onChangeSize={subtitle.setSize}
                      onNudgeOffset={subtitle.nudgeOffset}
                      onResetOffset={subtitle.resetOffset}
                      onClear={() => {
                        subtitle.clear()
                        flashNotice(ui("已清除外置字幕"))
                      }}
                      onClose={() => setSubtitlePopoverOpen(false)}
                    />
                    <VideoSettingsPopover
                      open={settingsPopoverOpen}
                      anchorEl={settingsBtnRef.current}
                      playbackRate={vidRate}
                      loopMode={loopMode}
                      volume={vidVolume}
                      muted={vidMuted}
                      onSelectRate={rate => videoSession.setPlaybackRate(rate)}
                      onSelectLoopMode={handleSelectLoopMode}
                      onToggleMute={videoSession.toggleMute}
                      onChangeVolume={vol => videoSession.setVolume(vol, true)}
                      onClose={() => setSettingsPopoverOpen(false)}
                    />
                  </>
                )}
              </div>

              {/* Right External Docked Video Episode List (strictly outside media viewport) */}
              {isVideo && !immersive && episodeQueue.length > 0 && (
                <VideoEpisodeDrawer
                  open={episodeDrawerOpen}
                  docked
                  episodes={episodeQueue}
                  currentPath={active.path}
                  progressByKey={videoSession.progressByKey}
                  onSelectEpisode={ep => switchToEpisode(ep)}
                  onClose={() => {
                    setEpisodeDrawerOpen(false)
                    setEpisodeDrawerHoverOnly(false)
                  }}
                />
              )}

              {/* Right External Docked Image Params Panel (strictly outside image viewport) */}
              {showParams && paramsOpen && (
                <aside
                  className="cs-viewer-drawer is-docked-panel open"
                  aria-label={ui("参数速览")}
                  onClick={e => e.stopPropagation()}
                >
                  <div className="cs-inspector-head" style={{ borderBottomColor: 'rgba(245,238,228,0.1)' }}>
                    <span className="cs-inspector-head-title">
                      <Sparkles size={14} style={{ color: 'var(--accent)' }} />
                      {ui("灯箱参数速览")}
                    </span>
                    <button type="button" className="cs-icon-btn" style={{ color: '#F2EEE8' }} onClick={() => setParamsOpen(false)} aria-label={ui("收起参数")}>
                      <X size={15} />
                    </button>
                  </div>
                  <div className="cs-inspector-scroll">
                    <ComfyParamsPanel
                      detail={active}
                      hideWhenEmpty
                      analysis={activeAnalysis}
                      analysisLoading={analysisLoading}
                      analysisError={analysisError}
                      onCopy={onCopy}
                      onFilterLora={lora => { onFilterLora(lora); handleCloseViewer() }}
                    />
                  </div>
                </aside>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
