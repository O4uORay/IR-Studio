import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import type {ServiceTrack} from './GlobalAudioDock'
import { LyricsButton } from '../../music/MusicDesktop'
import { Sleeve } from './MusicCollections'
import { SongEditor } from './SongEditor'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { useViewerWindowPresentation } from '../../hooks/useViewerWindowPresentation'
import { PortalPopover } from './PortalPopover'
import { scheduleLyricNotice } from '../../utils/lyricNotice'
import { Maximize, Minimize, Minus, Square, Copy } from 'lucide-react'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import { createPortal } from 'react-dom'
import { AnalogVuMeter } from '../../themes/AnalogVuMeter'
import {
  AudioLines,
  ChevronDown,
  Disc3,
  FolderOpen,
  Languages,
  ListMusic,
  Pause,
  Pencil,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { invoke, startWindowDrag, type LyricsSearchKeywords } from '../../bridge'
import { bypassHotkey, DEFAULT_HOTKEY_SETTINGS, matchesHotkey, type HotkeySettings } from '../../utils/hotkeyRegistry'
import type { AudioLyricsView } from '../../utils/useAudioLyrics'
import type { Asset } from '../../types'
import { formatDuration } from '../../utils/colorAndMedia'
import { formatBytes } from '../../utils/formatBytes'
import { createCardTiltController } from '../../utils/cardTilt3d'
import {
  extractVinylAmbientPalette,
  getFallbackVinylPalette,
  type VinylAmbientPalette
} from '../../utils/coverColorExtract'
import {
  canSeekLyric,
  findActiveLyricIndex,
  mergeTranslationIntoLyrics,
  parseBilingualLyrics,
  stripTranslationFromLyrics
} from '../../utils/lyricsParser'
import {
  audioPlayModeLabel,
  type AudioPlayMode
} from '../../utils/mediaPlayerSettings'
import {
  audioCoverSources,
  audioCoverUrl,
  normalizeAudioTrackInfo,
  parseArtistTitleFromFilename,
  type AudioMetaEntry
} from '../../utils/audioLibraryAggregation'
import {
  formatAudioHeaderMeta,
  formatAudioSubtitleLine,
  type AudioMetadataPatch
} from '../../utils/audioMetadataEdit'
import {
  TONEARM_CLICK_DRAG_THRESHOLD_PX,
  TONEARM_DROP_OFF_THRESHOLD,
  TONEARM_PARKED_ANGLE,
  TONEARM_GROOVE_END_ANGLE,
  TONEARM_PIVOT_X,
  TONEARM_PIVOT_Y,
  angleToTonearmProgress,
  computeStylusDeckPercent,
  pointerToTonearmAngle,
  progressToTonearmAngle,
  resolveTonearmDropAction
} from '../../utils/tonearmPhysics'
import type { AudioPlaybackTimeSource } from './GalleryMediaCard'
import '../../styles/vinyl-music-stage.css'

const LYRIC_STATUS_LABELS: Record<AudioLyricsView['status'], string> = {
  get matching() { return ui("匹配中") },
  get cached() { return ui("已缓存") },
  get matched() { return ui("已缓存") },
  get local() { return ui("本地歌词") },
  get notFound() { return ui("未找到") },
  get offline() { return ui("离线跳过") },
  get cancelled() { return ui("匹配已取消") }
}

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))

export interface VinylMusicStageProps {
  library: () => readonly Asset[]
  onWindowClose: () => void
  hotkeys?: HotkeySettings
  open: boolean
  track: Asset | ServiceTrack | null
  playing: boolean
  duration: number
  volume: number
  muted: boolean
  playMode: AudioPlayMode
  playlist: readonly (Asset|ServiceTrack)[]
  audioCovers: Readonly<Record<string, string>>
  audioMetadata?: Readonly<Record<string, AudioMetaEntry>>
  onRequestAudioMetadata?: (ids: number[]) => void
  lyrics?: AudioLyricsView
  onMatchLyrics: (keywords?: LyricsSearchKeywords) => void
  onSaveLyrics?: (text: string) => Promise<boolean>
  onClearCustomLyrics?: (fallbackOriginalText?: string) => Promise<boolean>
  onUpdateAudioMetadata?: (assetId: number, patch: AudioMetadataPatch) => Promise<boolean | void> | void
  onToast?: (msg: string) => void
  audioTime: AudioPlaybackTimeSource
  theme: 'dark' | 'light'
  onClose: () => void
  onTogglePlay: () => void
  onPrev: () => void
  onNext: () => void
  onSeekTo: (seconds: number) => void
  onSeekRatio: (ratio: number) => void
  onSetVolume: (vol: number) => void
  onToggleMute: () => void
  onCyclePlayMode: () => void
  onPlayTrack: (asset: Asset|ServiceTrack) => void
}

const CLOSE_ANIM_MS = 220
const LYRICS_TILT_MAX_DEG = 4.2

function decodeLrcBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('gb18030').decode(bytes)
    } catch {
      return utf8
    }
  }
  return utf8
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  if (document.documentElement?.dataset.motionOff === 'true') return true
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

type StagePhase = 'closed' | 'entering' | 'open' | 'closing'

/**
 * Immersive 3D Vinyl Music Stage with dynamic cover ambient glow, CSS-only pause-in-place
 * spinning platter, articulated metallic tonearm, click-to-seek bilingual lyrics subscribed
 * exclusively to external audioTimeStore (ZERO gallery re-renders), two-frame GPU open/close
 * transitions, subtle 3D lyrics stage tilt, independent translation editor, and queue drawer.
 */
export function VinylMusicStage({
  library,
  onWindowClose,
  hotkeys = DEFAULT_HOTKEY_SETTINGS,
  open,
  track,
  playing,
  duration,
  volume,
  muted,
  playMode,
  playlist,
  audioCovers,
  audioMetadata,
  onRequestAudioMetadata,
  lyrics,
  onMatchLyrics,
  onSaveLyrics,
  onClearCustomLyrics,
  onUpdateAudioMetadata,
  onToast,
  audioTime,
  theme,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekTo,
  onSeekRatio,
  onSetVolume,
  onToggleMute,
  onCyclePlayMode,
  onPlayTrack
}: VinylMusicStageProps) {
  const [phase, setPhase] = useState<StagePhase>(() => (open && track ? 'entering' : 'closed'))
  const [cachedTrack, setCachedTrack] = useState<Asset | ServiceTrack | null>(track)
  const closeTimerRef = useRef<number | null>(null)
  const enterRaf1Ref = useRef<number | null>(null)
  const enterRaf2Ref = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (enterRaf1Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf1Ref.current)
      enterRaf1Ref.current = null
    }
    if (enterRaf2Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf2Ref.current)
      enterRaf2Ref.current = null
    }
  }, [])

  useEffect(() => {
    if (track) setCachedTrack(track)
  }, [track])

  // Two-frame GPU transition state machine: closed -> entering -> (rAF x2) -> open -> closing -> closed
  useEffect(() => {
    clearTimers()
    if (open && track) {
      if (prefersReducedMotion()) {
        setPhase('open')
        return
      }
      setPhase(prev => (prev === 'open' ? 'open' : 'entering'))
      enterRaf1Ref.current = window.requestAnimationFrame(() => {
        enterRaf1Ref.current = null
        enterRaf2Ref.current = window.requestAnimationFrame(() => {
          enterRaf2Ref.current = null
          setPhase('open')
        })
      })
      return
    }
    setPhase(prev => {
      if (prev === 'closed') return 'closed'
      const delay = prefersReducedMotion() ? 0 : CLOSE_ANIM_MS
      if (delay === 0) return 'closed'
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null
        setPhase('closed')
      }, delay)
      return 'closing'
    })
    return clearTimers
  }, [open, track?.id, clearTimers])

  useEffect(() => clearTimers, [clearTimers])

  const requestAnimatedClose = useCallback(() => {
    if (phase === 'closing' || phase === 'closed') return
    clearTimers()
    const delay = prefersReducedMotion() ? 0 : CLOSE_ANIM_MS
    if (delay === 0) {
      setPhase('closed')
      onClose()
      return
    }
    setPhase('closing')
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setPhase('closed')
      onClose()
    }, delay)
  }, [clearTimers, onClose, phase])

  const activeTrack = track ?? cachedTrack
  if (phase === 'closed' || !activeTrack) return null

  return (
    <VinylMusicStageInner
      library={library}
      onWindowClose={onWindowClose}
      hotkeys={hotkeys}
      track={activeTrack}
      phase={phase}
      playing={playing}
      duration={duration}
      volume={volume}
      muted={muted}
      playMode={playMode}
      playlist={playlist}
      audioCovers={audioCovers}
      audioMetadata={audioMetadata}
      onRequestAudioMetadata={onRequestAudioMetadata}
      lyrics={lyrics}
      onMatchLyrics={onMatchLyrics}
      onSaveLyrics={onSaveLyrics}
      onClearCustomLyrics={onClearCustomLyrics}
      onUpdateAudioMetadata={onUpdateAudioMetadata}
      onToast={onToast}
      audioTime={audioTime}
      theme={theme}
      onClose={requestAnimatedClose}
      onTogglePlay={onTogglePlay}
      onPrev={onPrev}
      onNext={onNext}
      onSeekTo={onSeekTo}
      onSeekRatio={onSeekRatio}
      onSetVolume={onSetVolume}
      onToggleMute={onToggleMute}
      onCyclePlayMode={onCyclePlayMode}
      onPlayTrack={onPlayTrack}
    />
  )
}

function VinylMusicStageInner({
  library,
  onWindowClose,
  hotkeys = DEFAULT_HOTKEY_SETTINGS,
  track,
  phase,
  playing,
  duration,
  volume,
  muted,
  playMode,
  playlist,
  audioCovers,
  audioMetadata,
  onRequestAudioMetadata,
  lyrics,
  onMatchLyrics,
  onSaveLyrics,
  onClearCustomLyrics,
  onUpdateAudioMetadata,
  onToast,
  audioTime,
  theme,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekTo,
  onSeekRatio,
  onSetVolume,
  onToggleMute,
  onCyclePlayMode,
  onPlayTrack
}: Omit<VinylMusicStageProps, 'open' | 'track'> & { track: Asset | ServiceTrack; phase: Exclude<StagePhase, 'closed'> }) {
  const english = useUiLocale() === 'en'

  // High-frequency playback time subscribed ONLY inside the stage overlay
  const liveTime = useSyncExternalStore(audioTime.subscribe, audioTime.getCurrentTime)

  const [palette, setPalette] = useState<VinylAmbientPalette>(() => getFallbackVinylPalette(theme))
  const [failedImages, setFailedImages] = useState<string[]>([])
  const [queueOpen, setQueueOpen] = useState(false)
  const queueList = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = queueList.current
    if (!queueOpen || !root || !onRequestAudioMetadata) return
    const observer = new IntersectionObserver(entries => {
      const ids: number[] = []
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        ids.push(Number(entry.target.getAttribute('data-local-track')))
        observer.unobserve(entry.target)
      }
      if (ids.length) onRequestAudioMetadata(ids)
    }, { root, rootMargin: '300px 0px' })
    root.querySelectorAll('[data-local-track]').forEach(row => observer.observe(row))
    return () => observer.disconnect()
  }, [queueOpen, playlist, onRequestAudioMetadata])
  const [translationOpen, setTranslationOpen] = useState(false)
  const [translationDraft, setTranslationDraft] = useState('')
  const [metaEditOpen, setMetaEditOpen] = useState(false)
  const [manualSearch, setManualSearch] = useState<(LyricsSearchKeywords & { assetId: number }) | null>(null)
  const [savingTranslation, setSavingTranslation] = useState(false)
  const [draggingSeek, setDraggingSeek] = useState<number | null>(null)
  const [tonearmDrag, setTonearmDrag] = useState<{ angle: number; moved: boolean } | null>(null)

  const deckHostRef = useRef<HTMLDivElement>(null)
  const deckSurfaceRef = useRef<HTMLDivElement>(null)
  const tonearmPivotRef = useRef<SVGCircleElement>(null)
  const tonearmDragRef = useRef<{
    pointerId: number
    pivotX: number
    pivotY: number
    startX: number
    startY: number
    wasPlaying: boolean
    angle: number
    moved: boolean
  } | null>(null)
  const tiltRef = useRef<ReturnType<typeof createCardTiltController> | null>(null)
  const lyricsTiltHostRef = useRef<HTMLDivElement>(null)
  const lyricsTiltSurfaceRef = useRef<HTMLDivElement>(null)
  const lyricsTiltRafRef = useRef<number | null>(null)
  const lrcFileInputRef = useRef<HTMLInputElement>(null)
  const lyricScrollRef = useRef<HTMLDivElement>(null)
  const seekTrackRef = useRef<HTMLDivElement>(null)
  const userScrollPauseUntilRef = useRef(0)

  const stream='service' in track
  const meta = stream ? undefined : audioMetadata?.[track.id]
  const effectiveCover = stream
    ? (track.cover && !failedImages.includes(track.cover) ? track.cover : undefined)
    : audioCoverSources(track.thumbUrl, meta, audioCovers[track.id]).find(url => !failedImages.includes(url))
  const trackInfo = useMemo(
    () => 'service' in track ? {title:track.name,artist:track.artist,album:ui("在线音乐")} : normalizeAudioTrackInfo(track, audioMetadata),
    [track, audioMetadata]
  )

  // Initialize 3D tilt controller (reuses gallery cardTilt3d math with gentle return)
  useEffect(() => {
    const ctrl = createCardTiltController()
    tiltRef.current = ctrl
    return () => {
      ctrl.dispose()
      tiltRef.current = null
    }
  }, [])

  // Clean up lyrics 3D tilt rAF on unmount
  useEffect(() => () => {
    if (lyricsTiltRafRef.current !== null) {
      window.cancelAnimationFrame(lyricsTiltRafRef.current)
      lyricsTiltRafRef.current = null
    }
  }, [])

  const handleLyricsTiltMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion()) return
    const host = lyricsTiltHostRef.current
    const surface = lyricsTiltSurfaceRef.current
    if (!host || !surface) return
    const clientX = e.clientX
    const clientY = e.clientY
    if (lyricsTiltRafRef.current !== null) return
    lyricsTiltRafRef.current = window.requestAnimationFrame(() => {
      lyricsTiltRafRef.current = null
      const rect = host.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const nx = clamp((clientX - rect.left) / rect.width, 0, 1) * 2 - 1
      const ny = clamp((clientY - rect.top) / rect.height, 0, 1) * 2 - 1
      const rx = (-ny * LYRICS_TILT_MAX_DEG).toFixed(2)
      const ry = (nx * LYRICS_TILT_MAX_DEG).toFixed(2)
      surface.style.setProperty('--lyrics-tilt', `perspective(1100px) rotateX(${rx}deg) rotateY(${ry}deg)`)
    })
  }, [])

  const handleLyricsTiltLeave = useCallback(() => {
    if (lyricsTiltRafRef.current !== null) {
      window.cancelAnimationFrame(lyricsTiltRafRef.current)
      lyricsTiltRafRef.current = null
    }
    const surface = lyricsTiltSurfaceRef.current
    if (surface) {
      surface.style.setProperty('--lyrics-tilt', 'perspective(1100px) rotateX(0deg) rotateY(0deg)')
    }
  }, [])

  const { fullscreen, nativeMaximized, toggle } = useViewerWindowPresentation(true, true)
  const [menuOpen, setMenu] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [showTranslation, setShowTranslation] = useState(true)
  const [preview, setPreview] = useState<number | null>(null)
  const [notice, setNotice] = useState<{ label: string; id: number } | null>(null)
  const [saved, setSaved] = useState(0)

  // Close on Escape without interrupting underlying <audio>
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || (bypassHotkey(e) && e.key !== 'F11' && !(e.key === 'Escape' && (fullscreen || e.target instanceof HTMLInputElement && e.target.type==='range')))) return
      const consume = (action: () => void) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        action()
      }
      if (e.key === 'F11' || (fullscreen && e.key === 'Escape')) consume(toggle)
      else if (menuOpen && e.key === 'Escape') consume(() => setMenu(false))
      else if (matchesHotkey(hotkeys, 'dismiss', e)) {
        consume(() => {
          if (metaEditOpen) setMetaEditOpen(false)
          else if (translationOpen) setTranslationOpen(false)
          else if (manualSearch?.assetId === track.id) setManualSearch(null)
          else if (queueOpen) setQueueOpen(false)
          else onClose()
        })
      } else if (matchesHotkey(hotkeys, 'vinyl', e)) consume(onClose)
      else if (matchesHotkey(hotkeys, 'previousTrack', e)) consume(onPrev)
      else if (matchesHotkey(hotkeys, 'nextTrack', e)) consume(onNext)
      else if (matchesHotkey(hotkeys, 'playPause', e) &&
               !(e.code === 'Space' && (e.target as Element | null)?.closest?.('button'))) consume(onTogglePlay)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [fullscreen, toggle, menuOpen, hotkeys, onClose, onTogglePlay, onPrev, onNext, queueOpen, manualSearch?.assetId, track.id, translationOpen, metaEditOpen])

  // Reset cover error & editors on track change
  useEffect(() => {
    setFailedImages([])
    setMenu(false)
    setPreview(null)
    setTranslationOpen(false)
    setTranslationDraft('')
    setMetaEditOpen(false)
  }, [track.id])

  const openMetaEditor = () => setMetaEditOpen(true)
  const translationBackdrop = useBackdropDismissal(() => setTranslationOpen(false))
  const manualSearchBackdrop = useBackdropDismissal(() => setManualSearch(null))

  const handleTopbarDragPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button, input, select, textarea, a')) return
    e.preventDefault()
    void startWindowDrag().catch(() => {})
  }, [])

  // Extract low-saturation ambient colors from current album art
  useEffect(() => {
    let alive = true
    void extractVinylAmbientPalette(effectiveCover, theme).then(next => {
      if (alive) setPalette(next)
    })
    return () => { alive = false }
  }, [effectiveCover, theme])

  const activeManualSearch = manualSearch?.assetId === track.id ? manualSearch : null
  useEffect(() => {
    setManualSearch(null)
    setTranslationOpen(false)
    setTranslationDraft('')
  }, [track.id])
  const currentLyrics = lyrics?.assetId === track.id ? lyrics : undefined
  const lyricsRaw = stream?track.lyrics??'':currentLyrics?.text ?? ''
  const lyricsStatus = stream?(lyricsRaw?'matched':'notFound'):currentLyrics?.status ?? 'matching'
  useEffect(() => {
    const elapsed = Date.now() - (currentLyrics?.completedAt ?? 0)
    if (elapsed >= 3000 || !currentLyrics || lyricsStatus === 'matching' || lyricsStatus === 'cancelled' ||
      (lyricsStatus === 'local' && !saved)) {
      setNotice(null)
      return
    }
    setNotice({ label: lyricsStatus === 'local' ? ui("翻译已保存") : LYRIC_STATUS_LABELS[lyricsStatus], id: performance.now() })
    return scheduleLyricNotice(() => setNotice(null), elapsed)
  }, [currentLyrics, lyricsStatus, saved])
  useEffect(() => setSaved(0), [track.id])
  const parsedLyrics = useMemo(() => parseBilingualLyrics(lyricsRaw), [lyricsRaw])
  const hasTranslationLines = useMemo(
    () => parsedLyrics.lines.some(line => Boolean(line.translation)),
    [parsedLyrics.lines]
  )
  const translationPreview = useMemo(
    () => (translationDraft.trim() ? mergeTranslationIntoLyrics(lyricsRaw, translationDraft) : null),
    [lyricsRaw, translationDraft]
  )

  const handleOpenTranslationModal = useCallback(() => {
    const existingTranslations = parsedLyrics.lines
      .map(line => line.translation?.trim() ?? '')
      .filter(Boolean)
    setTranslationDraft(existingTranslations.length > 0 ? existingTranslations.join('\n') : '')
    setTranslationOpen(true)
  }, [parsedLyrics.lines])

  const handleImportLrcFile = useCallback((file: File) => {
    void file.arrayBuffer().then(buf => {
      const decoded = decodeLrcBuffer(buf)
      if (!decoded.trim()) {
        onToast?.(ui("文件 {} 内容为空", file.name))
        return
      }
      setTranslationDraft(decoded)
      onToast?.(ui("已载入歌词文件：{}", file.name))
    }).catch(() => {
      onToast?.(ui("读取本地 .lrc 文件失败"))
    })
  }, [onToast])

  const handleSaveBilingualLyrics = useCallback(async () => {
    if (!onSaveLyrics || !translationDraft.trim()) return
    const merged = mergeTranslationIntoLyrics(lyricsRaw, translationDraft)
    if (!merged.lrc.trim()) {
      onToast?.(ui("未识别到可保存的翻译或歌词内容"))
      return
    }
    setSavingTranslation(true)
    try {
      if (!await onSaveLyrics(merged.lrc)) return
      setSaved(v => v + 1)
      setTranslationOpen(false)
      onToast?.(
        merged.mode === 'direct'
          ? ui("已保存本地歌词（{} 句）", merged.matchedCount)
          : ui("已保存双语歌词（匹配 {}/{} 句）", merged.matchedCount, merged.totalLines)
      )
    } catch {
      onToast?.(ui("保存双语歌词失败"))
    } finally {
      setSavingTranslation(false)
    }
  }, [lyricsRaw, onSaveLyrics, onToast, translationDraft])

  const handleClearCustomTranslation = useCallback(async () => {
    if (!onClearCustomLyrics) return
    setSavingTranslation(true)
    try {
      const stripped = stripTranslationFromLyrics(lyricsRaw)
      await onClearCustomLyrics(stripped)
      setTranslationDraft('')
      setTranslationOpen(false)
      onToast?.(ui("已清除自定义翻译"))
    } catch {
      onToast?.(ui("清除自定义翻译失败"))
    } finally {
      setSavingTranslation(false)
    }
  }, [lyricsRaw, onClearCustomLyrics, onToast])
  const activeLyricIndex = useMemo(
    () => (parsedLyrics.timed ? findActiveLyricIndex(parsedLyrics.lines, liveTime) : -1),
    [parsedLyrics, liveTime]
  )

  const centerActiveLyric = useCallback(() => {
    if (!parsedLyrics.timed || activeLyricIndex < 0) return
    const scroller = lyricScrollRef.current
    if (!scroller) return
    const activeNode = scroller.querySelector<HTMLElement>(`[data-lyric-index="${activeLyricIndex}"]`)
    if (!activeNode) return
    const box = scroller.getBoundingClientRect()
    const lineRect = activeNode.getBoundingClientRect()
    const targetTop = scroller.scrollTop + lineRect.top - box.top - (box.height - lineRect.height) * 0.44
    scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
  }, [activeLyricIndex, parsedLyrics.timed])

  // Respect manual scroll until the user selects a line, including the current one.
  useEffect(() => {
    if (Date.now() >= userScrollPauseUntilRef.current) centerActiveLyric()
  }, [centerActiveLyric])

  const markUserScrolling = () => {
    userScrollPauseUntilRef.current = Date.now() + 3000
  }

  const handleLyricClick = (timeSec: number) => {
    if (!canSeekLyric(timeSec, duration)) {
      onToast?.(Number.isFinite(duration) && duration > 0
        ? (english?'This timestamp is outside the current track. Try matching lyrics again.':ui('这句歌词的时间超出了当前曲目，请重新匹配歌词'))
        : (english?'Track duration is unavailable.':ui('暂时无法读取曲目时长')))
      return
    }
    userScrollPauseUntilRef.current = 0
    onSeekTo(timeSec)
    if (parsedLyrics.lines[activeLyricIndex]?.timeSec === timeSec) centerActiveLyric()
  }

  const seekFromPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = seekTrackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return 0
    return clamp((e.clientX - rect.left) / rect.width, 0, 1)
  }

  useEffect(() => {
    tonearmDragRef.current = null
    setTonearmDrag(null)
    setDraggingSeek(null)
  }, [track.id])

  const effectiveTime = draggingSeek !== null && duration > 0 ? draggingSeek * duration : liveTime
  const progress = duration > 0 ? clamp(effectiveTime / duration, 0, 1) : 0
  const restingTonearmAngle = playing || draggingSeek !== null ? progressToTonearmAngle(progress) : TONEARM_PARKED_ANGLE
  const tonearmAngle = tonearmDrag?.moved ? tonearmDrag.angle : restingTonearmAngle
  const isTonearmDragging = Boolean(tonearmDrag?.moved)
  const isTonearmDragOffRecord = isTonearmDragging && tonearmAngle < TONEARM_DROP_OFF_THRESHOLD
  const tonearmPreviewProgress = angleToTonearmProgress(tonearmAngle)
  const tonearmStylusPercent = isTonearmDragging ? computeStylusDeckPercent(tonearmAngle) : null

  const resolveTonearmPivotClient = useCallback((): { x: number; y: number } | null => {
    const pivotEl = tonearmPivotRef.current
    if (pivotEl) {
      const rect = pivotEl.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      }
    }
    const surface = deckSurfaceRef.current
    if (!surface) return null
    const rect = surface.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: rect.left + (rect.width * TONEARM_PIVOT_X) / 100,
      y: rect.top + (rect.height * TONEARM_PIVOT_Y) / 100
    }
  }, [])

  const handleTonearmPointerDown = useCallback((e: ReactPointerEvent<SVGGElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    tiltRef.current?.leave(deckSurfaceRef.current)
    const pivot = resolveTonearmPivotClient()
    if (!pivot) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic pointer events in tests may omit active pointer capture
    }
    const initialAngle = playing ? progressToTonearmAngle(progress) : TONEARM_PARKED_ANGLE
    const session = {
      pointerId: e.pointerId,
      pivotX: pivot.x,
      pivotY: pivot.y,
      startX: e.clientX,
      startY: e.clientY,
      wasPlaying: playing,
      angle: initialAngle,
      moved: false
    }
    tonearmDragRef.current = session
    setTonearmDrag({ angle: initialAngle, moved: false })
  }, [playing, progress, resolveTonearmPivotClient])

  const handleTonearmPointerMove = useCallback((e: ReactPointerEvent<SVGGElement>) => {
    const session = tonearmDragRef.current
    if (!session || session.pointerId !== e.pointerId) return
    e.stopPropagation()
    const movedNow =
      session.moved ||
      Math.hypot(e.clientX - session.startX, e.clientY - session.startY) >= TONEARM_CLICK_DRAG_THRESHOLD_PX
    if (!movedNow) return
    const nextAngle = pointerToTonearmAngle(
      session.pivotX,
      session.pivotY,
      e.clientX,
      e.clientY,
      session.angle
    )
    session.moved = true
    session.angle = nextAngle
    setTonearmDrag({ angle: nextAngle, moved: true })
  }, [])

  const finishTonearmDrag = useCallback((e: ReactPointerEvent<SVGGElement>, cancelled: boolean) => {
    const session = tonearmDragRef.current
    if (!session || session.pointerId !== e.pointerId) return
    e.stopPropagation()
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // ignore capture release errors
    }
    tonearmDragRef.current = null
    setTonearmDrag(null)
    if (cancelled) return
    if (!session.moved) {
      onTogglePlay()
      return
    }
    const action = resolveTonearmDropAction(session.angle, session.wasPlaying)
    if (action.kind === 'pause') {
      if (action.shouldPause) onTogglePlay()
      return
    }
    onSeekRatio(action.progress)
    if (action.shouldPlay) onTogglePlay()
  }, [onSeekRatio, onTogglePlay])

  const stageStyle = {
    '--vms-primary': palette.primary,
    '--vms-secondary': palette.secondary,
    '--vms-glow-a': palette.glowA,
    '--vms-glow-b': palette.glowB
  } as CSSProperties

  const overlayNode = (
    <div
      className={`cs-vms-overlay is-${phase}`}
      data-vms-phase={phase}
      style={stageStyle}
      role="dialog"
      aria-modal="true"
      aria-label={ui("3D 黑胶音乐台")}
    >
      <div className="cs-vms-ambient" aria-hidden="true" />
      <div className="cs-vms-grain" aria-hidden="true" />
      <div className="cs-vms-veil" aria-hidden="true" />

      {/* Top Bar (blank area drags main native window cleanly) */}
      <header
        className="cs-vms-topbar"
        data-vms-drag-topbar="true"
        onPointerDown={handleTopbarDragPointerDown}
        onDoubleClick={e => {
          const target = e.target as HTMLElement | null
          if (target?.closest('button, input, select, textarea, a')) return
          void invoke('windowMaximize').catch(() => {})
        }}
      >
        <button
          type="button"
          className="cs-vms-close-btn"
          aria-label={ui("收起音乐台")}
          onClick={onClose}
        >
          <ChevronDown size={15} />
          <span>{ui("收起音乐台")}</span>
        </button>

        <span className="cs-vms-top-meta">
          {stream?ui("在线音乐"):formatAudioHeaderMeta(trackInfo, track.extension)}
        </span>

        <div className="cs-vms-window-bar">
        <button
          type="button"
          className={`cs-vms-pill-btn ${queueOpen ? 'active' : ''}`}
          aria-label={ui("当前播放队列")}
          aria-expanded={queueOpen}
          onClick={() => setQueueOpen(v => !v)}
        >
          <ListMusic size={14} />
          <span>{ui("播放队列 (")}{playlist.length})</span>
        </button>
          <div className="cs-vms-window-controls">
            <button data-vms-no-drag="true" title={fullscreen ? ui("退出真全屏") : ui("真全屏")} onClick={toggle}>
              {fullscreen ? <Minimize size={14}/> : <Maximize size={14}/>}
            </button>
            <button data-vms-no-drag="true" title={ui("最小化")} onClick={() => void invoke('windowMinimize')}><Minus size={15}/></button>
            <button data-vms-no-drag="true" title={nativeMaximized || fullscreen ? ui("还原") : ui("最大化")} onClick={() => void invoke('windowMaximize')}>
              {nativeMaximized || fullscreen ? <Copy size={13}/> : <Square size={13}/>}
            </button>
            <button data-vms-no-drag="true" className="window-close" title={ui("关闭窗口")} onClick={onWindowClose}><X size={16}/></button>
          </div>
        </div>
      </header>

      {/* Center Stage: Left 3D Vinyl Turntable + Right Bilingual Lyrics */}
      <div className="cs-vms-stage">
        <section className="cs-vms-turntable-col" aria-label={ui("黑胶唱机")}>
          <div
            ref={deckHostRef}
            className="cs-vms-deck-host"
            onPointerMove={e => {
              if (tonearmDragRef.current) return
              if (deckHostRef.current && deckSurfaceRef.current) {
                tiltRef.current?.move(deckHostRef.current, deckSurfaceRef.current, e.clientX, e.clientY)
              }
            }}
            onPointerLeave={() => {
              tiltRef.current?.leave(deckSurfaceRef.current)
            }}
          >
            <div ref={deckSurfaceRef} className="cs-vms-deck-surface">
              <div className="cs-vms-deck-sheen" aria-hidden="true" />

              <div key={track.id} className="cs-vms-platter">
                <div className="cs-vms-vinyl">
                  <div
                    className={`cs-vms-vinyl-rotor ${playing ? 'is-playing' : ''}`}
                    data-vinyl-playing={playing ? 'true' : 'false'}
                  >
                    <div className="cs-vms-vinyl-grooves" aria-hidden="true" />
                    <div className="cs-vms-center-label">
                      {effectiveCover ? (
                        <img
                          src={effectiveCover}
                          alt={trackInfo.title}
                          draggable={false}
                          onError={() => setFailedImages(old => [...old,effectiveCover])}
                        />
                      ) : (
                        <Sleeve name={trackInfo.title} tracks={[]}/>
                      )}
                    </div>
                    <span className="cs-vms-spindle" aria-hidden="true" />
                  </div>
                  <div className="cs-vms-vinyl-sheen" aria-hidden="true" />
                </div>
              </div>

              {/* Fixed brushed-metal tonearm pivot mount & right resting cradle */}
              <svg
                className="cs-vms-tonearm-mount"
                viewBox="0 0 100 100"
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id="vms-pivot-ring" cx="35%" cy="30%" r="70%">
                    <stop offset="0%" stopColor="#f3eee6" />
                    <stop offset="52%" stopColor="#9d968c" />
                    <stop offset="100%" stopColor="#35312d" />
                  </radialGradient>
                  <radialGradient id="vms-pivot-core" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stopColor="#46423d" />
                    <stop offset="100%" stopColor="#1b1917" />
                  </radialGradient>
                </defs>
                {/* Right-side metallic parking cradle */}
                <g className="cs-vms-tonearm-rest">
                  <rect x="94.8" y="54.2" width="4.4" height="6.8" rx="1.6" fill="#2b2824" stroke="rgba(255,248,236,0.28)" strokeWidth="0.55" />
                  <path d="M95.4 57.6 H98.8" stroke="#d8cfc1" strokeWidth="0.7" strokeLinecap="round" opacity="0.72" />
                </g>
                {/* Brushed metallic pivot plinth centered at (91, 16) */}
                <circle cx="91" cy="16" r="7.2" fill="rgba(0,0,0,0.42)" />
                <circle cx="91" cy="16" r="6.3" fill="url(#vms-pivot-ring)" stroke="rgba(255,250,242,0.34)" strokeWidth="0.5" />
                <circle cx="91" cy="16" r="4.1" fill="url(#vms-pivot-core)" stroke="rgba(255,248,236,0.2)" strokeWidth="0.45" />
                <circle ref={tonearmPivotRef} data-tonearm-pivot="true" cx="91" cy="16" r="1.45" fill="#e8e2d8" />
              </svg>

              {/* Articulated J-bent metallic tonearm pivoting strictly around (91%, 16%) */}
              <div
                className={`cs-vms-tonearm ${playing ? 'is-playing' : ''} ${isTonearmDragging ? 'is-dragging' : ''}`}
                data-tonearm-state={isTonearmDragging ? 'dragging' : playing ? 'engaged' : 'parked'}
                data-tonearm-angle={tonearmAngle.toFixed(2)}
                style={{
                  '--tonearm-angle': `${tonearmAngle.toFixed(5)}deg`,
                  '--tonearm-limit': `${TONEARM_GROOVE_END_ANGLE}deg`
                } as CSSProperties}
              >
                <svg className="cs-vms-tonearm-svg" viewBox="0 0 100 100">
                  <defs>
                    <linearGradient id="vms-arm-tube" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#6c6760" />
                      <stop offset="42%" stopColor="#f3eee6" />
                      <stop offset="72%" stopColor="#b5afa5" />
                      <stop offset="100%" stopColor="#4f4a44" />
                    </linearGradient>
                    <linearGradient id="vms-headshell" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#4c4742" />
                      <stop offset="55%" stopColor="#25221f" />
                      <stop offset="100%" stopColor="#141210" />
                    </linearGradient>
                    <linearGradient id="vms-counterweight" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#44403b" />
                      <stop offset="45%" stopColor="#d8d1c5" />
                      <stop offset="100%" stopColor="#35312c" />
                    </linearGradient>
                  </defs>
                  {/* Soft cast shadow onto turntable surface */}
                  <g opacity="0.42" transform="translate(-0.9, 1.3)">
                    <path d="M91 8.5 L91 44.5 Q91 50.5 89.3 55.2 L88.8 61.5" fill="none" stroke="#000" strokeWidth="2.3" strokeLinecap="round" />
                  </g>
                  {/* Knurled rear counterweight */}
                  <rect x="88.5" y="6.8" width="5.0" height="5.4" rx="1.2" fill="url(#vms-counterweight)" stroke="rgba(255,250,242,0.28)" strokeWidth="0.4" />
                  <line x1="88.8" y1="8.6" x2="93.2" y2="8.6" stroke="rgba(25,22,19,0.45)" strokeWidth="0.45" />
                  <line x1="88.8" y1="10.4" x2="93.2" y2="10.4" stroke="rgba(25,22,19,0.45)" strokeWidth="0.45" />
                  {/* Gimbal collar */}
                  <circle cx="91" cy="16" r="2.7" fill="url(#vms-arm-tube)" stroke="rgba(255,250,242,0.4)" strokeWidth="0.4" />
                  <circle cx="91" cy="16" r="1.15" fill="#211e1b" />
                  {/* Tapered J-bent brushed metal arm wand */}
                  <path
                    d="M91 12.2 L91 44.4 Q91 50.0 89.4 54.4"
                    fill="none"
                    stroke="url(#vms-arm-tube)"
                    strokeWidth="1.95"
                    strokeLinecap="round"
                  />
                  {/* Collar ring before headshell */}
                  <rect x="88.3" y="53.1" width="2.5" height="1.5" rx="0.5" transform="rotate(14 89.5 53.8)" fill="#dcd5c9" />
                  {/* Headshell + cartridge + finger lift */}
                  <g transform="translate(89.1 58.3) rotate(13)">
                    <path d="M1.9 -1.2 Q4.2 -1.6 4.7 -3.1" fill="none" stroke="#e4ddd2" strokeWidth="0.7" strokeLinecap="round" />
                    <rect x="-2.15" y="-4.1" width="4.3" height="7.6" rx="1.1" fill="url(#vms-headshell)" stroke="rgba(255,248,236,0.34)" strokeWidth="0.45" />
                    <rect x="-1.1" y="-2.2" width="2.2" height="3.2" rx="0.5" fill="rgba(255,246,232,0.16)" />
                    <rect x="-1.3" y="2.8" width="2.6" height="1.6" rx="0.4" fill="var(--accent, #d89b52)" />
                  </g>
                  {/* Wide invisible ergonomic grab hit target along wand + headshell */}
                  <g
                    className={`cs-vms-tonearm-hit-group ${isTonearmDragging ? 'is-dragging' : ''}`}
                    data-tonearm-handle="true"
                    data-no-drag="true"
                    role="slider"
                    tabIndex={0}
                    aria-label={ui("拖动唱臂定位播放进度，拖离外缘松手暂停，轻点切换播放暂停")}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round((isTonearmDragging ? tonearmPreviewProgress : progress) * 100)}
                    onPointerDown={handleTonearmPointerDown}
                    onPointerMove={handleTonearmPointerMove}
                    onPointerUp={e => finishTonearmDrag(e, false)}
                    onPointerCancel={e => finishTonearmDrag(e, true)}
                    onKeyDown={e => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault()
                        onTogglePlay()
                      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        e.preventDefault()
                        const delta = e.key === 'ArrowRight' ? 0.05 : -0.05
                        onSeekRatio(clamp(progress + delta, 0, 1))
                        if (!playing) onTogglePlay()
                      }
                    }}
                  >
                    <path
                      d="M91 16 L91 44.4 Q91 50.0 89.4 54.4 L88.8 63.2"
                      fill="none"
                      stroke="transparent"
                      strokeWidth="12"
                      strokeLinecap="round"
                    />
                    <circle cx="89.1" cy="59.0" r="7.5" fill="transparent" />
                  </g>
                </svg>
                {/* Exact stylus contact marker at (89%, 62%) for geometric verification */}
                <span className="cs-vms-stylus-tip" data-stylus-tip="true" />
              </div>

              {isTonearmDragging && tonearmStylusPercent && (
                <div
                  className={`cs-vms-tonearm-pill cs-num ${isTonearmDragOffRecord ? 'is-pause' : ''}`}
                  data-tonearm-preview="true"
                  style={{
                    left: `${tonearmStylusPercent.x.toFixed(2)}%`,
                    top: `${tonearmStylusPercent.y.toFixed(2)}%`
                  }}
                  role="status"
                  aria-live="polite"
                >
                  {isTonearmDragOffRecord
                    ? ui("松手暂停")
                    : duration > 0
                      ? `${formatDuration(tonearmPreviewProgress * duration)} / ${formatDuration(duration)}`
                      : `${Math.round(tonearmPreviewProgress * 100)}%`}
                </div>
              )}
            </div>
          </div>

          <div className="cs-vms-track-heading">
            <div className="cs-vms-track-title-row">
              <h1 title={trackInfo.title}>{trackInfo.title}</h1>
              {onUpdateAudioMetadata && (
                <button
                  type="button"
                  className="cs-vms-meta-edit-btn"
                  data-vms-edit-meta="true"
                  aria-label={ui("编辑歌曲信息")}
                  title={ui("编辑歌曲信息（歌名 / 歌手 / 专辑）")}
                  onClick={openMetaEditor}
                >
                  <Pencil size={13} />
                </button>
              )}
            </div>
            {onUpdateAudioMetadata ? (
              <button
                type="button"
                className="cs-vms-track-sub is-editable"
                title={ui("点击编辑歌手与专辑信息")}
                onClick={openMetaEditor}
              >
                {formatAudioSubtitleLine(trackInfo)}
              </button>
            ) : (
              <span className="cs-vms-track-sub">
                {formatAudioSubtitleLine(trackInfo)}
              </span>
            )}
          </div>
        </section>

        {/* Right Bilingual Lyrics */}
        <section className="cs-vms-lyrics-col" aria-label={ui("双语歌词")}>
            {activeManualSearch && (
              <>
              <div className="cs-vms-manual-search-backdrop" aria-hidden="true" {...manualSearchBackdrop} />
              <form
                data-vms-manual-search="true"
                className="cs-vms-manual-search"
                aria-label={ui("手动搜词")}
                onKeyDown={event => {
                  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  event.stopPropagation()
                  setManualSearch(null)
                }}
                onSubmit={event => {
                  event.preventDefault()
                  const { title, artist } = activeManualSearch
                  if (!title.trim()) return
                  onMatchLyrics({ title: title.trim(), artist: artist.trim() })
                  setManualSearch(null)
                }}
              >
                <label>
                  {ui("歌名")}
                  <input autoFocus required maxLength={200} value={activeManualSearch.title}
                    onChange={event => setManualSearch({ ...activeManualSearch, title: event.currentTarget.value })} />
                </label>
                <label>
                  {ui("歌手")}
                  <input maxLength={200} value={activeManualSearch.artist}
                    onChange={event => setManualSearch({ ...activeManualSearch, artist: event.currentTarget.value })} />
                </label>
                <div>
                  <button type="button" className="cs-vms-pill-btn" onClick={() => setManualSearch(null)}>{ui("取消")}</button>
                  <button type="submit" className="cs-vms-pill-btn primary" disabled={!activeManualSearch.title.trim()}>{ui("搜索歌词")}</button>
                </div>
              </form>
              </>
            )}
          {notice && <span key={notice.id} className="cs-vms-notice" role="status">{notice.label}</span>}
          <div
            ref={lyricsTiltHostRef}
            className="cs-vms-lyrics-tilt-host"
            onPointerMove={handleLyricsTiltMove}
            onPointerLeave={handleLyricsTiltLeave}
          >
            <div
              ref={lyricsTiltSurfaceRef}
              className="cs-vms-lyrics-tilt-stage"
              data-vms-lyrics-tilt="true"
            >
              {parsedLyrics.lines.length > 0 ? (
                <div
                  ref={lyricScrollRef}
                  className="cs-vms-lyrics-scroll"
                  onWheel={markUserScrolling}
                  onPointerDown={markUserScrolling}
                >
                  {parsedLyrics.timed ? (
                    parsedLyrics.lines.map((line, index) => {
                      const isActive = index === activeLyricIndex
                      return (
                        <button
                          key={`${line.timeSec}-${index}`}
                          type="button"
                          data-lyric-index={index}
                          data-lyric-time={line.timeSec}
                          aria-current={isActive ? 'true' : undefined}
                          className={`cs-vms-lyric-line ${isActive ? 'active' : ''}`}
                          onClick={() => handleLyricClick(line.timeSec)}
                        >
                          <span className="cs-vms-lyric-primary">{line.text}</span>
                          {showTranslation && line.translation && (
                            <span className="cs-vms-lyric-translation">{line.translation}</span>
                          )}
                        </button>
                      )
                    })
                  ) : (
                    parsedLyrics.lines.map((line, index) => (
                      <p key={index} className="cs-vms-lyric-plain">{line.text}</p>
                    ))
                  )}
                </div>
              ) : (
                <div className="cs-vms-empty-lyrics">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Disc3 size={18} style={{ color: 'var(--accent)' }} />
                    <strong style={{ fontSize: 15 }}>
                      {trackInfo.title}
                    </strong>
                  </div>
                  <div className="cs-vms-empty-meta-grid">
                    <div>
                      <span>{ui("歌手")}</span>
                      <strong>{trackInfo.artist}</strong>
                    </div>
                    <div>
                      <span>{ui("专辑")}</span>
                      <strong>{trackInfo.album}</strong>
                    </div>
                    <div>
                      <span>{ui("音频格式")}</span>
                      <strong className="cs-num">{stream?'—':track.extension.replace(/^\./, '').toUpperCase()}</strong>
                    </div>
                    <div>
                      <span>{ui("文件体积")}</span>
                      <strong className="cs-num">{stream?'—':formatBytes(track.sizeBytes)}</strong>
                    </div>
                  </div>
                  <div className={`cs-vms-wave-ambient ${playing ? 'playing' : ''}`} aria-hidden="true">
                    {Array.from({ length: 14 }, (_, idx) => (
                      <i key={idx} style={{ animationDelay: `${(idx * 0.09).toFixed(2)}s` }} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Controls */}
      <footer className="cs-vms-footer">
        <div className="cs-vms-seek-row cs-num">
          <span>{formatDuration(effectiveTime)}</span>
          <div
            ref={seekTrackRef}
            className="cs-vms-seek-track"
            role="slider"
            tabIndex={0}
            aria-label={ui("音乐台播放进度")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            onPointerDown={e => {
              if (e.button !== 0) return
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              const r = seekFromPointer(e)
              setDraggingSeek(r)
            }}
            onPointerMove={e => {
              setPreview(seekFromPointer(e))
              if (draggingSeek === null) return
              setDraggingSeek(seekFromPointer(e))
            }}
            onPointerUp={e => {
              if (draggingSeek === null) return
              const finalRatio = seekFromPointer(e)
              setDraggingSeek(null)
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId)
              }
              onSeekRatio(finalRatio)
            }}
            onPointerLeave={() => setPreview(null)}
            onPointerCancel={() => { setPreview(null); setDraggingSeek(null) }}
          >
            {preview !== null && <output className="cs-vms-time" style={{ left: `${preview * 100}%` }}>
              {formatDuration(preview * duration).padStart(5, '0')}
            </output>}
            <div className="cs-vms-seek-rail">
              <div className="cs-vms-seek-fill" style={{ width: `${(progress * 100).toFixed(2)}%` }} />
              <span className="cs-vms-seek-thumb" style={{ left: `${(progress * 100).toFixed(2)}%` }} />
            </div>
          </div>
          <span style={{ textAlign: 'right' }}>{formatDuration(duration)}</span>
        </div>

        <div className="cs-vms-controls-row">
          <div className="cs-vms-controls-left">
            <LyricsButton/>
            {!stream&&<><button ref={menuButton} type="button" className="cs-vms-pill-btn" aria-expanded={menuOpen}
              onClick={() => setMenu(v => !v)}>{ui("歌词")}</button>
            <PortalPopover open={menuOpen} anchorEl={menuButton.current} onClose={() => setMenu(false)}
              className="cs-vms-tools" ariaLabel={ui("歌词操作")} role="group" minWidth={168} offset={12}>
            <button
              type="button"
              className="cs-vms-pill-btn"
              disabled={lyricsStatus === 'matching'}
              onClick={() => { setMenu(false); onMatchLyrics() }}
            >
              {lyricsRaw ? ui("重新匹配歌词") : ui("自动匹配歌词")}
            </button>
            <button
              type="button"
              className={`cs-vms-pill-btn ${activeManualSearch ? 'active' : ''}`}
              aria-expanded={Boolean(activeManualSearch)}
              onClick={() => { setMenu(false); setManualSearch(activeManualSearch ? null : {
                assetId: track.id,
                title: trackInfo.title,
                artist: audioMetadata?.[String(track.id)]?.artist ?? track.artist
                  ?? parseArtistTitleFromFilename(track.name).artist ?? ''
              }) }}
            >
              {ui("手动搜词")}
            </button>
            {onSaveLyrics && (
              <button
                type="button"
                className={`cs-vms-pill-btn ${translationOpen || hasTranslationLines ? 'active' : ''}`}
                data-vms-add-translation="true"
                aria-label={hasTranslationLines ? ui("编辑翻译") : ui("添加翻译")}
                onClick={() => { setMenu(false); handleOpenTranslationModal() }}
              >
                <Languages size={13} />
                <span>{hasTranslationLines ? ui("编辑翻译") : ui("添加翻译")}</span>
              </button>
            )}
              {hasTranslationLines && <button type="button" aria-pressed={showTranslation}
                onClick={() => setShowTranslation(v => !v)}>{showTranslation ? ui("隐藏译文") : ui("显示译文")}</button>}
            </PortalPopover>
            <button
              type="button"
              className={`cs-vms-icon-btn ${playMode !== 'order' ? 'active' : ''}`}
              aria-label={ui("播放模式：{}", ui(audioPlayModeLabel(playMode)))}
              data-tip={ui("播放模式：{}", ui(audioPlayModeLabel(playMode)))}
              onClick={onCyclePlayMode}
            >
              {playMode === 'single' ? (
                <Repeat1 size={16} />
              ) : playMode === 'shuffle' ? (
                <Shuffle size={16} />
              ) : (
                <Repeat size={16} />
              )}
            </button></>}
          </div>

          <div className="cs-vms-transport">
            <button type="button" className="cs-vms-icon-btn" aria-label={ui("上一首")} data-tip={ui("上一首")} onClick={onPrev}>
              <SkipBack size={18} />
            </button>
            <button
              type="button"
              className="cs-vms-main-play"
              aria-label={playing ? ui("暂停") : ui("播放")}
              data-tip={playing ? ui("暂停 · Space") : ui("播放 · Space")}
              onClick={onTogglePlay}
            >
              {playing ? <Pause size={20} /> : <Play size={20} style={{ marginLeft: 2 }} />}
            </button>
            <button type="button" className="cs-vms-icon-btn" aria-label={ui("下一首")} data-tip={ui("下一首")} onClick={onNext}>
              <SkipForward size={18} />
            </button>
          </div>

          <div className="cs-vms-controls-right">
            <AnalogVuMeter playing={playing} active size="stage" />
            <button
              type="button"
              className="cs-vms-icon-btn"
              aria-label={muted || volume === 0 ? ui("取消静音") : ui("静音")}
              onClick={onToggleMute}
            >
              {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              type="range"
              className="cs-mini-volume"
              style={{ '--volume': `${muted ? 0 : volume * 100}%`, width: 96 } as CSSProperties}
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={e => onSetVolume(Number(e.target.value))}
              aria-label={ui("音乐台音量")}
            />
          </div>
        </div>
      </footer>

      {metaEditOpen && onUpdateAudioMetadata && 'asset' in trackInfo && <SongEditor key={track.id} info={trackInfo}
        library={library} onSave={onUpdateAudioMetadata} onClose={() => setMetaEditOpen(false)}/>}

      {/* Independent Translation / Bilingual LRC Editor Overlay */}
      {translationOpen && (
        <div
          className="cs-vms-translation-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={ui("添加或编辑歌词翻译")}
          {...translationBackdrop}
        >
          <div className="cs-vms-translation-modal" onClick={e => e.stopPropagation()}>
            <div className="cs-vms-translation-head">
              <div>
                <strong>{ui("添加中文翻译 / 导入双语歌词")}</strong>
                <span>{ui("可粘贴原文与译文交替的整段歌词、逐行译文，或导入本地 .lrc 文件")}</span>
              </div>
              <button
                type="button"
                className="cs-vms-icon-btn"
                aria-label={ui("关闭翻译窗口")}
                onClick={() => setTranslationOpen(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="cs-vms-translation-actions-top">
              <input
                ref={lrcFileInputRef}
                type="file"
                accept=".lrc,.txt"
                data-vms-lrc-file-input="true"
                style={{ display: 'none' }}
                onChange={e => {
                  const file = e.target.files?.[0]
                  e.currentTarget.value = ''
                  if (file) handleImportLrcFile(file)
                }}
              />
              <button
                type="button"
                className="cs-vms-pill-btn"
                onClick={() => lrcFileInputRef.current?.click()}
              >
                <FolderOpen size={13} />
                <span>{ui("导入本地 .lrc")}</span>
              </button>
              <span className="cs-vms-translation-hint">
                {translationPreview
                  ? translationPreview.mode === 'timed'
                    ? ui("识别为时间轴译文 · 将对齐合并 {}/{} 句", translationPreview.matchedCount, translationPreview.totalLines)
                    : translationPreview.mode === 'anchored'
                      ? ui("已按原文锚点校准 {}/{} 句译文", translationPreview.matchedCount, translationPreview.totalLines)
                      : translationPreview.mode === 'plain'
                        ? ui("识别为逐行纯文本翻译 · 将按顺序绑定 {}/{} 句时间轴", translationPreview.matchedCount, translationPreview.totalLines)
                        : ui("将直接导入为歌词文件（共 {} 句）", translationPreview.matchedCount)
                  : parsedLyrics.timed
                    ? ui("当前已有 {} 句时间轴原词，粘贴译文即可自动合成双语", parsedLyrics.lines.length)
                    : ui("当前尚无时间轴原词，可直接粘贴或导入完整 .lrc 双语歌词")}
              </span>
            </div>

            <textarea
              onKeyDown={event => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                event.preventDefault()
                event.stopPropagation()
                setTranslationOpen(false)
              }}
              className="cs-vms-translation-textarea"
              data-vms-translation-input="true"
              value={translationDraft}
              onChange={e => setTranslationDraft(e.target.value)}
              placeholder={
                parsedLyrics.timed
                  ? ui("粘贴原文与译文混排的整段歌词、逐行译文或带 [00:12.34] 时间轴的 .lrc")
                  : ui("粘贴完整 .lrc 歌词或点击上方「导入本地 .lrc」...")
              }
              rows={10}
            />

            <div className="cs-vms-translation-footer">
              <div>
                {onClearCustomLyrics && (lyricsStatus === 'local' || hasTranslationLines) && (
                  <button
                    type="button"
                    className="cs-vms-pill-btn danger"
                    disabled={savingTranslation}
                    onClick={() => void handleClearCustomTranslation()}
                  >
                    <Trash2 size={13} />
                    <span>{ui("清除自定义翻译")}</span>
                  </button>
                )}
              </div>
              <div className="cs-vms-translation-footer-right">
                <button
                  type="button"
                  className="cs-vms-pill-btn"
                  disabled={savingTranslation}
                  onClick={() => setTranslationOpen(false)}
                >
                  {ui("取消")}
                </button>
                <button
                  type="button"
                  className="cs-vms-pill-btn primary"
                  data-vms-save-translation="true"
                  disabled={savingTranslation || !translationDraft.trim()}
                  onClick={() => void handleSaveBilingualLyrics()}
                >
                  {savingTranslation ? ui("保存中...") : ui("保存双语歌词")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Optional Slide-out Playback Queue Drawer */}
      {queueOpen && (
        <aside className="cs-vms-queue-drawer" aria-label={ui("当前播放队列")}>
          <div className="cs-vms-queue-head">
            <span>{ui("当前播放队列 ·")} {playlist.length} {ui("首")}</span>
            <button type="button" className="cs-vms-icon-btn" aria-label={ui("关闭播放队列")} onClick={() => setQueueOpen(false)}>
              <X size={14} />
            </button>
          </div>
          <div className="cs-vms-queue-list" ref={queueList}>
            {playlist.map(item => {
              const isCurrent = item.id === track.id
              const info = 'service' in item?{title:item.name,artist:item.artist}:normalizeAudioTrackInfo(item, audioMetadata)
              const thumb = 'service' in item ? item.cover : audioCoverUrl(item.thumbUrl, audioMetadata?.[item.id], audioCovers[item.id])
              return (
                <button
                  key={item.id}
                  data-local-track={'service' in item ? undefined : item.id}
                  type="button"
                  className={`cs-vms-queue-item ${isCurrent ? 'active' : ''}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => onPlayTrack(item)}
                >
                  <span className="cs-vms-queue-thumb">
                    {thumb ? (
                      <img src={thumb} alt={info.title} loading="lazy" />
                    ) : (
                      <AudioLines size={14} style={{ color: 'var(--accent)' }} />
                    )}
                  </span>
                  <span className="cs-vms-queue-meta">
                    <strong>{info.title}</strong>
                    <span>{info.artist}</span>
                  </span>
                  {isCurrent && <Play size={12} fill="currentColor" style={{ color: 'var(--accent)' }} />}
                </button>
              )
            })}
          </div>
        </aside>
      )}
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(overlayNode, document.body) : overlayNode
}
