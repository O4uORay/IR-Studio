import { tr as ui } from '../utils/uiLanguage.ts'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  cancelVideoGifExport,
  captureVideoScreenshot,
  exportVideoGif,
  pickGifOutputDirectory
} from '../bridge'
import { formatDuration } from '../utils/colorAndMedia'
import {
  flushHostUiSettings,
  loadHostUiSettings,
  safeGetJson,
  safeSetJson,
  saveHostUiSettings
} from '../utils/safeStorage'
import {
  DEFAULT_MEDIA_PLAYER_SETTINGS,
  MEDIA_PLAYER_STORAGE_KEY,
  clampMediaVolume,
  normalizeMediaPlayerSettings,
  type PersistedMediaPlayerSettings
} from '../utils/mediaPlayerSettings'
import {
  clampAbRange,
  clampPlaybackRate,
  clearVideoProgress,
  DEFAULT_VIDEO_PLAYBACK_SETTINGS,
  getResumablePosition,
  MAX_GIF_CLIP_SECONDS,
  normalizeVideoPlaybackSettings,
  upsertVideoProgress,
  VIDEO_PLAYBACK_STORAGE_KEY,
  type PersistedVideoPlaybackSettings
} from '../utils/videoPlaybackMemory'

let cachedSettings: PersistedVideoPlaybackSettings | null = null
let cachedMediaPlayer: PersistedMediaPlayerSettings | null = null

function readCachedMediaPlayerSettings(override?: Partial<PersistedMediaPlayerSettings>): PersistedMediaPlayerSettings {
  if (override && (typeof override.volume === 'number' || typeof override.muted === 'boolean')) {
    const merged = normalizeMediaPlayerSettings({
      ...(cachedMediaPlayer ?? DEFAULT_MEDIA_PLAYER_SETTINGS),
      ...override
    })
    cachedMediaPlayer = merged
    safeSetJson(MEDIA_PLAYER_STORAGE_KEY, merged)
    return merged
  }
  if (!cachedMediaPlayer) {
    cachedMediaPlayer = normalizeMediaPlayerSettings(
      safeGetJson<PersistedMediaPlayerSettings>(MEDIA_PLAYER_STORAGE_KEY, DEFAULT_MEDIA_PLAYER_SETTINGS)
    )
  }
  return cachedMediaPlayer
}

function persistMediaPlayerSettings(next: PersistedMediaPlayerSettings, immediate = false): Promise<void> {
  const normalized = normalizeMediaPlayerSettings(next)
  cachedMediaPlayer = normalized
  safeSetJson(MEDIA_PLAYER_STORAGE_KEY, normalized)
  saveHostUiSettings({ mediaPlayer: normalized })
  if (immediate) {
    return flushHostUiSettings().catch(() => {})
  }
  return Promise.resolve()
}

function readCachedVideoPlaybackSettings(): PersistedVideoPlaybackSettings {
  if (!cachedSettings) {
    cachedSettings = normalizeVideoPlaybackSettings(
      safeGetJson<PersistedVideoPlaybackSettings>(VIDEO_PLAYBACK_STORAGE_KEY, DEFAULT_VIDEO_PLAYBACK_SETTINGS)
    )
  }
  return cachedSettings
}

async function loadPlayerHostSettings(): Promise<{
  videoPlayback: PersistedVideoPlaybackSettings
  mediaPlayer: PersistedMediaPlayerSettings
}> {
  const localVideo = readCachedVideoPlaybackSettings()
  const localMedia = readCachedMediaPlayerSettings()
  const host = await loadHostUiSettings()
  let videoPlayback = localVideo
  let mediaPlayer = localMedia
  if (host?.videoPlayback) {
    videoPlayback = normalizeVideoPlaybackSettings(host.videoPlayback)
    cachedSettings = videoPlayback
    safeSetJson(VIDEO_PLAYBACK_STORAGE_KEY, videoPlayback)
  }
  if (host?.mediaPlayer) {
    mediaPlayer = normalizeMediaPlayerSettings(host.mediaPlayer)
    cachedMediaPlayer = mediaPlayer
    safeSetJson(MEDIA_PLAYER_STORAGE_KEY, mediaPlayer)
  }
  return { videoPlayback, mediaPlayer }
}

function persistVideoPlaybackSettings(
  next: PersistedVideoPlaybackSettings,
  immediate = false
): Promise<void> {
  const normalized = normalizeVideoPlaybackSettings(next)
  cachedSettings = normalized
  safeSetJson(VIDEO_PLAYBACK_STORAGE_KEY, normalized)
  saveHostUiSettings({ videoPlayback: normalized as unknown as Record<string, unknown> })
  if (immediate) {
    return flushHostUiSettings().catch(() => {})
  }
  return Promise.resolve()
}

export interface ScreenshotToastState {
  message: string
  previewDataUrl?: string
  fileName?: string
}

export interface ResumePromptState {
  path: string
  positionSec: number
}

export function releaseVideoElementDecoder(video: HTMLVideoElement | null): void {
  if (!video) return
  try { video.pause() } catch { /* ignore */ }
  video.removeAttribute('src')
  try { video.load() } catch { /* ignore */ }
}

/**
 * Isolated video-player session controller shared by ViewerLightbox and StandaloneViewerApp.
 * Never lifts high-frequency state into App or CanvasGallery.
 */
export function useVideoPlayerSession({
  active,
  isVideo,
  videoRef,
  durationSec,
  initialMediaPlayer,
  onMediaPlayerChange,
  onExportedAsset,
  onToast,
  onFlashNotice
}: {
  active?: { id: number; path: string; name: string }
  isVideo: boolean
  videoRef: RefObject<HTMLVideoElement | null>
  durationSec: number
  initialMediaPlayer?: Partial<PersistedMediaPlayerSettings>
  onMediaPlayerChange?: (next: PersistedMediaPlayerSettings) => void
  onExportedAsset?: (kind: 'screenshot' | 'gif', assetId: number) => void
  onToast?: (msg: string) => void
  onFlashNotice?: (msg: string) => void
}) {
  const [settings, setSettings] = useState<PersistedVideoPlaybackSettings>(() => readCachedVideoPlaybackSettings())
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const [mediaPlayer, setMediaPlayer] = useState<PersistedMediaPlayerSettings>(() =>
    readCachedMediaPlayerSettings(initialMediaPlayer)
  )
  // The media preference describes what the listener wants to hear, while
  // the original decoder must remain silent during alternate-track playback.
  const alternateAudio=useRef(false)
  const mediaPlayerRef = useRef(mediaPlayer)
  mediaPlayerRef.current = mediaPlayer

  const [resumePrompt, setResumePrompt] = useState<ResumePromptState | null>(null)
  const resumeTimerRef = useRef<number | null>(null)
  const resumedForPathRef = useRef<string | null>(null)
  const lastProgressFlushAtRef = useRef(0)

  // Screenshot shutter feedback + rich frosted toast with thumbnail preview
  const [shutterFlash, setShutterFlash] = useState(false)
  const shutterTimerRef = useRef<number | null>(null)
  const [shotToast, setShotToast] = useState<ScreenshotToastState | null>(null)
  const shotToastTimerRef = useRef<number | null>(null)

  // A -> B GIF export state
  const [gifModeOpen, setGifModeOpen] = useState(false)
  const [pointA, setPointA] = useState(0)
  const [pointB, setPointB] = useState(0)
  const [loopPreview, setLoopPreview] = useState(false)
  const [gifExporting, setGifExporting] = useState(false)
  const activeExportIdRef = useRef<string | null>(null)

  // Sync external mediaPlayer updates (e.g. from main window dock or standalone payload refresh)
  useEffect(() => {
    if (!initialMediaPlayer) return
    const next = readCachedMediaPlayerSettings(initialMediaPlayer)
    if (next.volume !== mediaPlayerRef.current.volume || next.muted !== mediaPlayerRef.current.muted) {
      mediaPlayerRef.current = next
      setMediaPlayer(next)
    }
  }, [initialMediaPlayer?.volume, initialMediaPlayer?.muted])

  // Hydrate persisted video playback & shared mediaPlayer settings from host once
  useEffect(() => {
    let alive = true
    void loadPlayerHostSettings().then(loaded => {
      if (!alive) return
      settingsRef.current = loaded.videoPlayback
      setSettings(loaded.videoPlayback)
      mediaPlayerRef.current = loaded.mediaPlayer
      setMediaPlayer(loaded.mediaPlayer)
      if (videoRef.current) {
        videoRef.current.volume = loaded.mediaPlayer.volume
        videoRef.current.muted = loaded.mediaPlayer.muted||alternateAudio.current
      }
    }).catch(() => {})
    return () => { alive = false }
  }, [videoRef])

  // Reset per-video transient prompts & A->B mode on asset change
  useEffect(() => {
    resumedForPathRef.current = null
    setResumePrompt(null)
    setGifModeOpen(false)
    setLoopPreview(false)
    setPointA(0)
    setPointB(0)
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current)
      resumeTimerRef.current = null
    }
  }, [active?.path])

  // Cleanup timers on unmount
  useEffect(() => () => {
    if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current)
    if (shutterTimerRef.current !== null) window.clearTimeout(shutterTimerRef.current)
    if (shotToastTimerRef.current !== null) window.clearTimeout(shotToastTimerRef.current)
  }, [])

  const showShotToast = useCallback((next: ScreenshotToastState, durationMs = 2600) => {
    setShotToast(next)
    if (shotToastTimerRef.current !== null) window.clearTimeout(shotToastTimerRef.current)
    shotToastTimerRef.current = window.setTimeout(() => {
      shotToastTimerRef.current = null
      setShotToast(null)
    }, durationMs)
  }, [])

  const updateSettings = useCallback((
    updater: (prev: PersistedVideoPlaybackSettings) => PersistedVideoPlaybackSettings,
    immediate = false
  ) => {
    const next = updater(settingsRef.current)
    if (next === settingsRef.current) return
    settingsRef.current = next
    setSettings(next)
    void persistVideoPlaybackSettings(next, immediate)
  }, [])

  const updateMediaVolume = useCallback((nextVol: number, unmute = true) => {
    const volume = clampMediaVolume(nextVol, mediaPlayerRef.current.volume)
    const muted = unmute ? false : mediaPlayerRef.current.muted
    const next: PersistedMediaPlayerSettings = {
      volume,
      muted,
      playMode: mediaPlayerRef.current.playMode
    }
    mediaPlayerRef.current = next
    setMediaPlayer(next)
    if (videoRef.current) {
      videoRef.current.volume = volume
      videoRef.current.muted = muted||alternateAudio.current
    }
    void persistMediaPlayerSettings(next, false)
    onMediaPlayerChange?.(next)
    return next
  }, [onMediaPlayerChange, videoRef])

  const setMediaMuted = useCallback((nextMuted: boolean) => {
    const next: PersistedMediaPlayerSettings = {
      volume: mediaPlayerRef.current.volume,
      muted: nextMuted,
      playMode: mediaPlayerRef.current.playMode
    }
    mediaPlayerRef.current = next
    setMediaPlayer(next)
    if (videoRef.current) {
      videoRef.current.muted = nextMuted||alternateAudio.current
    }
    void persistMediaPlayerSettings(next, true)
    onMediaPlayerChange?.(next)
  }, [onMediaPlayerChange, videoRef])

  const toggleMediaMute = useCallback(() => {
    setMediaMuted(!mediaPlayerRef.current.muted)
  }, [setMediaMuted])

  const setPlaybackRate = useCallback((nextRate: number, notify = true) => {
    const safe = clampPlaybackRate(nextRate, 1)
    if (videoRef.current) videoRef.current.playbackRate = safe
    updateSettings(prev => (prev.playbackRate === safe ? prev : { ...prev, playbackRate: safe }), false)
    if (notify) onFlashNotice?.(ui("倍速 {}x", safe))
  }, [videoRef, updateSettings, onFlashNotice])

  const setAutoPlayNext = useCallback((nextVal: boolean, notify = true) => {
    if (settingsRef.current.autoPlayNext === nextVal) return
    updateSettings(prev => ({ ...prev, autoPlayNext: nextVal }), true)
    if (notify) onFlashNotice?.(nextVal ? ui("自动连播：开") : ui("自动连播：关"))
  }, [updateSettings, onFlashNotice])

  const toggleAutoPlayNext = useCallback(() => {
    setAutoPlayNext(!settingsRef.current.autoPlayNext, true)
  }, [setAutoPlayNext])

  const commitProgress = useCallback((
    path: string | undefined,
    positionSec: number,
    durSec: number,
    immediate = false
  ) => {
    if (!path || !Number.isFinite(durSec) || durSec <= 0) return
    const now = Date.now()
    if (!immediate && now - lastProgressFlushAtRef.current < 3500) return
    lastProgressFlushAtRef.current = now
    updateSettings(prev => upsertVideoProgress(prev, path, positionSec, durSec, now), immediate)
  }, [updateSettings])

  const clearAllProgress=useCallback(()=>updateSettings(prev=>({...prev,progressByKey:{}}),true),[updateSettings])
  const clearProgressFor = useCallback((path: string | undefined, immediate = true) => {
    if (!path) return
    updateSettings(prev => clearVideoProgress(prev, path), immediate)
  }, [updateSettings])

  const applyMetadataMemory = useCallback((video: HTMLVideoElement, path: string, durSec: number) => {
    const cur = settingsRef.current
    const mp = mediaPlayerRef.current
    video.playbackRate = cur.playbackRate
    video.volume = mp.volume
    video.muted = mp.muted||alternateAudio.current
    if (resumedForPathRef.current === path) return
    resumedForPathRef.current = path
    const resumeAt = getResumablePosition(cur, path, durSec)
    if (resumeAt !== null) {
      try { video.currentTime = resumeAt } catch { /* ignore */ }
      setResumePrompt({ path, positionSec: resumeAt })
      if (resumeTimerRef.current !== null) window.clearTimeout(resumeTimerRef.current)
      resumeTimerRef.current = window.setTimeout(() => {
        resumeTimerRef.current = null
        setResumePrompt(null)
      }, 2800)
    }
  }, [])

  const restartFromBeginning = useCallback(() => {
    const video = videoRef.current
    if (video) {
      try { video.currentTime = 0 } catch { /* ignore */ }
    }
    if (active?.path) clearProgressFor(active.path, true)
    setResumePrompt(null)
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current)
      resumeTimerRef.current = null
    }
    onFlashNotice?.(ui("已从头播放"))
  }, [active?.path, clearProgressFor, onFlashNotice, videoRef])

  // Flush progress on pagehide / beforeunload so closing the standalone window never drops position
  useEffect(() => {
    if (!isVideo || !active?.path) return
    const path = active.path
    const flushNow = () => {
      const v = videoRef.current
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return
      commitProgress(path, v.currentTime, v.duration, true)
    }
    window.addEventListener('beforeunload', flushNow)
    window.addEventListener('pagehide', flushNow)
    return () => {
      window.removeEventListener('beforeunload', flushNow)
      window.removeEventListener('pagehide', flushNow)
    }
  }, [isVideo, active?.path, commitProgress, videoRef])

  // 1ms-feel lossless original-resolution screenshot (hotkey S or button)
  const captureInstantScreenshot = useCallback(async () => {
    const v = videoRef.current
    if (!v || !active || !isVideo || v.videoWidth === 0 || v.videoHeight === 0) {
      onToast?.(ui("视频画面尚未就绪，暂无法截图"))
      return
    }
    const currentSec = Number.isFinite(v.currentTime) ? v.currentTime : 0

    // Immediate visual shutter feedback (< 1 frame) without pausing playback
    setShutterFlash(true)
    if (shutterTimerRef.current !== null) window.clearTimeout(shutterTimerRef.current)
    shutterTimerRef.current = window.setTimeout(() => {
      shutterTimerRef.current = null
      setShutterFlash(false)
    }, 180)

    try {
      const canvas = document.createElement('canvas')
      canvas.width = v.videoWidth
      canvas.height = v.videoHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height)

      // Build lightweight thumbnail preview for the toast immediately
      const previewCanvas = document.createElement('canvas')
      const previewW = Math.min(160, canvas.width)
      previewCanvas.width = previewW
      previewCanvas.height = Math.max(1, Math.round((canvas.height / canvas.width) * previewW))
      previewCanvas.getContext('2d')?.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height)
      const previewDataUrl = previewCanvas.toDataURL('image/jpeg', 0.8)

      showShotToast({ message: ui("已保存原画截图 · {}", formatDuration(currentSec)), previewDataUrl })

      const pngDataUrl = canvas.toDataURL('image/png')
      const result = await captureVideoScreenshot(
        active.id,
        pngDataUrl,
        currentSec,
        settingsRef.current.screenshotExportDir,active.id<0?active.path:undefined
      )
      showShotToast({
        message: ui("已保存原画截图并归入「视频截图」"),
        previewDataUrl,
        fileName: result.fileName
      })
      if (result.assetId > 0) {
        onExportedAsset?.('screenshot', result.assetId)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : ui("原画截图保存失败")
      showShotToast({ message: ui("截图失败：{}", msg) }, 3200)
      onToast?.(ui("截图失败：{}", msg))
    }
  }, [active, isVideo, onExportedAsset, onToast, showShotToast, videoRef])

  // A -> B GIF clip helpers
  const toggleGifMode = useCallback(() => {
    setGifModeOpen(prev => {
      const next = !prev
      if (next) {
        const v = videoRef.current
        const dur = Number.isFinite(v?.duration) && (v?.duration ?? 0) > 0 ? v!.duration : durationSec
        const cur = Number.isFinite(v?.currentTime) ? v!.currentTime : 0
        const range = clampAbRange(cur, Math.min(dur, cur + Math.min(4, MAX_GIF_CLIP_SECONDS)), dur)
        setPointA(range.startSec)
        setPointB(range.endSec)
      } else {
        setLoopPreview(false)
      }
      return next
    })
  }, [durationSec, videoRef])

  const updatePointA = useCallback((sec: number) => {
    const dur = Number.isFinite(videoRef.current?.duration) && (videoRef.current?.duration ?? 0) > 0
      ? videoRef.current!.duration
      : durationSec
    if (dur <= 0) return
    const clampedA = Math.min(dur, Math.max(0, sec))
    const candidateB = pointB <= clampedA + 0.2 ? Math.min(dur, clampedA + 3) : pointB
    const range = clampAbRange(clampedA, candidateB, dur)
    setPointA(range.startSec)
    setPointB(range.endSec)
    if (range.clampedToMax) onFlashNotice?.(ui("已按上限 {}s 自动收敛", MAX_GIF_CLIP_SECONDS))
  }, [durationSec, onFlashNotice, pointB, videoRef])

  const updatePointB = useCallback((sec: number) => {
    const dur = Number.isFinite(videoRef.current?.duration) && (videoRef.current?.duration ?? 0) > 0
      ? videoRef.current!.duration
      : durationSec
    if (dur <= 0) return
    const clampedB = Math.min(dur, Math.max(0, sec))
    const candidateA = clampedB <= pointA + 0.2 ? Math.max(0, clampedB - 3) : pointA
    const range = clampAbRange(candidateA, clampedB, dur)
    setPointA(range.startSec)
    setPointB(range.endSec)
    if (range.clampedToMax) onFlashNotice?.(ui("单段 GIF 最长 {}s", MAX_GIF_CLIP_SECONDS))
  }, [durationSec, onFlashNotice, pointA, videoRef])

  const nudgePointA = useCallback((delta: number) => {
    updatePointA(pointA + delta)
  }, [pointA, updatePointA])

  const nudgePointB = useCallback((delta: number) => {
    updatePointB(pointB + delta)
  }, [pointB, updatePointB])

  const handleTimeTickLoopPreview = useCallback((video: HTMLVideoElement) => {
    if (!gifModeOpen || !loopPreview) return
    if (pointB > pointA + 0.15 && video.currentTime >= pointB) {
      video.currentTime = pointA
    }
  }, [gifModeOpen, loopPreview, pointA, pointB])

  const handlePickGifDir = useCallback(async () => {
    try {
      const picked = await pickGifOutputDirectory()
      if (!picked) return
      updateSettings(prev => ({ ...prev, gifExportDir: picked }), true)
      showShotToast({ message: ui("已更新导出 GIF 保存目录：{}", picked) })
    } catch {
      onToast?.(ui("选择保存目录失败"))
    }
  }, [onToast, showShotToast, updateSettings])

  const handleExportGif = useCallback(async () => {
    if (!active || !isVideo || gifExporting) return
    const dur = Number.isFinite(videoRef.current?.duration) && (videoRef.current?.duration ?? 0) > 0
      ? videoRef.current!.duration
      : durationSec
    const range = clampAbRange(pointA, pointB, dur)
    if (range.durationSec < 0.2) {
      onToast?.(ui("请先选择至少 0.2 秒的 A→B 区间"))
      return
    }

    const exportId = `gif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    activeExportIdRef.current = exportId
    setGifExporting(true)
    try {
      const res = await exportVideoGif({
        exportId,
        assetId: active.id,externalPath:active.id<0?active.path:undefined,
        startSec: range.startSec,
        endSec: range.endSec,
        outputDir: settingsRef.current.gifExportDir,
        maxWidth: 540,
        fps: 15
      })
      showShotToast({
        message: ui("已导出 GIF 并归入「导出 GIF」（{}s）", res.durationSec),
        fileName: res.fileName
      }, 3200)
      onToast?.(ui("已导出 GIF：{}", res.fileName))
      if (res.assetId > 0) {
        onExportedAsset?.('gif', res.assetId)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : ui("导出 GIF 失败")
      showShotToast({ message: msg }, 3400)
      onToast?.(msg)
    } finally {
      if (activeExportIdRef.current === exportId) {
        activeExportIdRef.current = null
      }
      setGifExporting(false)
    }
  }, [active, durationSec, gifExporting, isVideo, onExportedAsset, onToast, pointA, pointB, showShotToast, videoRef])

  const handleCancelGifExport = useCallback(() => {
    const id = activeExportIdRef.current
    if (!id) return
    void cancelVideoGifExport(id).catch(() => {})
  }, [])

  return {
    settings,
    volume: mediaPlayer.volume,
    muted: mediaPlayer.muted,
    setVolume: updateMediaVolume,
    setMuted: setMediaMuted,
    toggleMute: toggleMediaMute,
    playbackRate: settings.playbackRate,
    autoPlayNext: settings.autoPlayNext,
    screenshotExportDir: settings.screenshotExportDir,
    gifExportDir: settings.gifExportDir,
    progressByKey: settings.progressByKey,
    resumePrompt,
    shutterFlash,
    shotToast,
    gifModeOpen,
    pointA,
    pointB,
    loopPreview,
    gifExporting,
    setPlaybackRate,
    setAutoPlayNext,
    toggleAutoPlayNext,
    commitProgress,
    clearProgressFor,clearAllProgress,
    alternateAudio,
    applyMetadataMemory,
    restartFromBeginning,
    dismissResumePrompt: () => setResumePrompt(null),
    captureInstantScreenshot,
    toggleGifMode,
    setGifModeOpen,
    updatePointA,
    updatePointB,
    nudgePointA,
    nudgePointB,
    toggleLoopPreview: () => setLoopPreview(v => !v),
    handleTimeTickLoopPreview,
    handlePickGifDir,
    handleExportGif,
    handleCancelGifExport
  }
}
