import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { surfaceAwake } from '../../utils/surfaceActivity.ts'
import { LyricsButton } from '../../music/MusicDesktop'
import type { VideoPlaybackState } from '../../utils/videoPlayback'
import {
  useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import {
  Disc3, Maximize2, Minimize2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward,
  Volume2, VolumeX, X
} from 'lucide-react'
import { VinylDisc } from './VinylDisc'
import { AnalogVuMeter } from '../../themes/AnalogVuMeter'
import type { Asset } from '../../types'
import { extractDominantPalette, formatDuration } from '../../utils/colorAndMedia'
import { audioPlayModeLabel, type AudioPlayMode } from '../../utils/mediaPlayerSettings'
import { bandLevel, getMediaAnalyser, releaseDetachedMediaSpectrum, spectrumEdges, unlockMediaSpectrum } from '../../utils/mediaSpectrum'
import '../../styles/media-island.css'

export { unlockMediaSpectrum }

export interface GlobalAudioController {
  track: Asset | null
  playing: boolean
  currentTime: number
  duration: number
  volume: number
  muted: boolean
  loop: boolean
  playTrack: (asset: Asset, startRatio?: number) => void
  togglePlay: () => void
  seekTo: (seconds: number) => void
  seekRatio: (ratio: number) => void
  setVolume: (vol: number) => void
  toggleMute: () => void
  toggleLoop: () => void
  playPrev: () => void
  playNext: () => void
  stop: () => void
}

type AudioClock={subscribe:(fn:()=>void)=>()=>void;getCurrentTime:()=>number}
const idleClock={subscribe:()=>()=>{},getCurrentTime:()=>0}
export interface ServiceTrack {
  kind:'audio'
  id:string
  name:string
  artist:string
  cover?:string
  service:true
  lyrics?:string
}
export interface FloatingPillPlayerState {
  asset: Asset | ServiceTrack
  clock?:AudioClock
  videoPlayback?: VideoPlaybackState
  playing: boolean
  currentTime: number
  duration: number
  volume: number
  muted: boolean
  loop?: boolean
  playMode?: AudioPlayMode
  coverUrl?: string
  displayTitle?: string
  displayArtist?: string
  getMediaElement?: () => HTMLMediaElement | null
  onTogglePlay: () => void
  onSeekRatio: (ratio: number) => void
  onSetVolume: (vol: number) => void
  onToggleMute: () => void
  onToggleLoop?: () => void
  onCyclePlayMode?: () => void
  onOpenMusicStage?: () => void
  onPrev: () => void
  onNext: () => void
  onPopoutWindow: (asset: Asset) => void
  onStop: () => void
}

interface Point {
  x: number
  y: number
}

export interface FloatingPillLayout {
  compact?: boolean
  position?: Point | null
}

interface PillBounds {
  left: number
  top: number
  width: number
  height: number
}

interface Drag {
  origin: Point
  client: Point
  moved: boolean
}

const BAR_COUNT = spectrumEdges.length - 1
const INSET = 16
const TOP_INSET = 52
const EDGE_SNAP = 22
const CONTROL = 'button:not(.cs-pill-expand-target), input, .cs-pill-volume, .cs-pill-edge-seek, .cs-pill-stage-trigger, [data-no-drag="true"]'
const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x))

const subscribeToAudioProps = () => () => {}

export function FloatingPillMediaPlayer({
  state,
  boundsRef,
  windowActive = true,
  layout,
  onLayoutChange
}: {
  state: FloatingPillPlayerState | null
  boundsRef?: RefObject<HTMLElement | null>
  windowActive?: boolean
  layout?: FloatingPillLayout
  onLayoutChange?: (layout: FloatingPillLayout) => void
}) {
  useUiLocale()

  const rootRef = useRef<HTMLDivElement>(null)
  const spectrumRef = useRef<HTMLSpanElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const getMediaElementRef = useRef(state?.getMediaElement)
  getMediaElementRef.current = state?.getMediaElement
  const clearDragListeners = useRef<(() => void) | null>(null)
  const seekPointer = useRef<number | null>(null)
  const suppressClick = useRef(false)
  const [internalLayout, setInternalLayout] = useState<FloatingPillLayout>({})
  const [bounds, setBounds] = useState<PillBounds>(() => ({
    left: 0,
    top: 0,
    width: typeof window !== 'undefined' ? Math.max(320, window.innerWidth) : 1280,
    height: typeof window !== 'undefined' ? Math.max(240, window.innerHeight) : 800
  }))
  const [dragPosition, setDragPosition] = useState<Point | null>(null)
  // A compact drag is temporary. Only the expanded anchor belongs to the saved layout.
  const [compactPosition, setCompactPosition] = useState<Point | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [failedCover, setFailedCover] = useState<string>()
  const [palette, setPalette] = useState<string[]>([])

  const settings = layout ?? internalLayout
  const compact = settings.compact ?? false
  const clock=state?.clock??idleClock
  const seconds=useSyncExternalStore(clock.subscribe,clock.getCurrentTime)
  const assetPath = !state?undefined:'service' in state.asset ? state.asset.id : state.asset.path
  const playing = useSyncExternalStore(state?.videoPlayback?.subscribe ?? subscribeToAudioProps,
    () => state?.videoPlayback ? state.videoPlayback.getPlayingAssetId() === state.asset.id : state?.playing ?? false)
  const coverUrl = state?.coverUrl

  function saveLayout(next: FloatingPillLayout) {
    if (!layout) setInternalLayout(next)
    onLayoutChange?.(next)
  }

  useEffect(() => () => clearDragListeners.current?.(), [assetPath])

  // Always anchor strictly to viewport (window.innerWidth / window.innerHeight) inside document.body portal.
  // Never depend on local gallery container rects that unmount or collapse to 0x0 when switching to Notebook.
  useLayoutEffect(() => {
    if (!assetPath || typeof window === 'undefined') return
    const measure = () => {
      const next: PillBounds = {
        left: 0,
        top: 0,
        width: Math.max(320, window.innerWidth),
        height: Math.max(240, window.innerHeight)
      }
      setBounds(prev =>
        prev.left === next.left && prev.top === next.top &&
        prev.width === next.width && prev.height === next.height ? prev : next
      )
    }
    measure()
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
    }
  }, [assetPath, boundsRef])

  useEffect(() => {
    let current = true
    setPalette([])
    if (coverUrl && coverUrl !== failedCover) {
      void extractDominantPalette(coverUrl).then(colors => { if (current) setPalette(colors) })
    }
    return () => { current = false }
  }, [coverUrl, failedCover])

  useEffect(() => {
    const meter = spectrumRef.current
    if (!meter || !assetPath) return
    const bars = Array.from(meter.children) as HTMLElement[]
    const rendered: string[] = []
    const levels = bars.map(bar => Number(bar.style.getPropertyValue('--island-level')) || 0.16)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let currentMedia: HTMLMediaElement | null = null
    let currentAnalyser: AnalyserNode | undefined
    let bins: Uint8Array<ArrayBuffer> | undefined

    const setLevel = (index: number, level: number) => {
      levels[index] = level
      const rounded = level.toFixed(3)
      if (rendered[index] !== rounded) {
        rendered[index] = rounded
        bars[index].style.setProperty('--island-level', rounded)
      }
    }
    let lastSample = -Infinity
    const tick = (now: number) => {
      if (compact && now - lastSample < 32) {
        frame = requestAnimationFrame(tick)
        return
      }
      lastSample = now
      // Never attach Web Audio MediaElementAudioSourceNode to <video> elements (4K videos can stall or leak hardware handles).
      const media = playing && state?.asset.kind === 'audio' ? getMediaElementRef.current?.() ?? null : null
      if (media !== currentMedia) {
        releaseDetachedMediaSpectrum(currentMedia)
        currentMedia = media
      }
      const analyser = media ? getMediaAnalyser(media) : undefined
      if (currentAnalyser !== analyser) {
        currentAnalyser = analyser
        bins = analyser ? new Uint8Array(analyser.frequencyBinCount) : undefined
      }
      if (analyser && bins) analyser.getByteFrequencyData(bins)
      const source = analyser ? 'media' : playing ? 'fallback' : 'idle'
      if (meter.dataset.spectrumSource !== source) meter.dataset.spectrumSource = source
      const binWidth = analyser ? analyser.context.sampleRate / analyser.fftSize : 1
      for (let i = 0; i < bars.length; i++) {
        const level = analyser && bins
          ? bandLevel(bins, binWidth, i)
          : playing && !reducedMotion
            ? 0.18 + 0.095 * Math.sin(now * 0.004 - i * 0.67) + 0.046 * Math.sin(now * 0.006 + i * 0.49)
            : 0
        const target = 0.16 + 0.84 * level
        const blend = target > levels[i] ? 0.48 : 0.2
        setLevel(i, levels[i] + (target - levels[i]) * blend)
      }
      frame = playing || levels.some(level => level > 0.17) ? requestAnimationFrame(tick) : 0
    }
    const syncVisibility = () => {
      cancelAnimationFrame(frame)
      if (!surfaceAwake() || !windowActive || document.hidden || document.documentElement.hasAttribute('data-ir-background')) {
        meter.dataset.spectrumSource = 'idle'
        bars.forEach((_, index) => setLevel(index, 0.16))
        return
      }
      frame = requestAnimationFrame(tick)
    }

    syncVisibility()
    document.addEventListener('visibilitychange', syncVisibility)
    window.addEventListener('ir-visibility', syncVisibility)
    return () => {
      cancelAnimationFrame(frame)
      releaseDetachedMediaSpectrum(currentMedia)
      document.removeEventListener('visibilitychange', syncVisibility)
      window.removeEventListener('ir-visibility', syncVisibility)
    }
  }, [assetPath, playing, windowActive, compact])

  if (!state) return null

  const currentTime=state.clock?seconds:state.currentTime
  const { asset, duration, volume, muted, loop, playMode } = state
  const progress = duration > 0 ? clamp(currentTime / duration) : 0
  const showCover = Boolean(coverUrl) && coverUrl !== failedCover
  const height = compact ? 46 : 62
  const width = Math.max(160, Math.min(compact ? 204 : 604, bounds.width - 2 * INSET))
  const travelX = Math.max(0, bounds.width - width - 2 * INSET)
  const travelY = Math.max(0, bounds.height - height - TOP_INSET - INSET)
  const position = dragPosition ?? (compact
    ? compactPosition ?? { x: 1, y: 1 }
    : settings.position ?? { x: 0.5, y: 1 })
  const leftPx = Math.round(bounds.left + INSET + travelX * clamp(position.x))
  const topPx = Math.round(bounds.top + TOP_INSET + travelY * clamp(position.y))
  const style = {
    width,
    height,
    left: leftPx,
    top: topPx,
    bottom: 'auto',
    '--island-color-a': palette[0],
    '--island-color-b': palette[1],
    '--island-color-c': palette[2]
  } as CSSProperties
  const clickSurface = (target: EventTarget) =>
    target instanceof HTMLElement || target instanceof SVGElement ? !target.closest(CONTROL) : false

  const dragAt = (e: Pick<PointerEvent, 'clientX' | 'clientY'>, gesture: Drag, snap: boolean): Point => {
    const snapEdge = (value: number, travel: number) => {
      const pixel = clamp(value, 0, travel)
      if (snap && pixel <= EDGE_SNAP) return 0
      if (snap && travel - pixel <= EDGE_SNAP) return 1
      return pixel / Math.max(1, travel)
    }
    return {
      x: snapEdge(gesture.origin.x * travelX + e.clientX - gesture.client.x, travelX),
      y: snapEdge(gesture.origin.y * travelY + e.clientY - gesture.client.y, travelY)
    }
  }

  const seekAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = trackRef.current?.getBoundingClientRect()
    return rect?.width ? clamp((e.clientX - rect.left) / rect.width) : 0
  }

  const dockNode = (
    <div
      ref={rootRef}
      data-global-audio-dock="true"
      className={'cs-floating-pill-player cs-media-island is-portal-dock' +
        (compact ? ' is-compact' : '') + (playing ? ' is-playing' : '') + (dragPosition ? ' is-dragging' : '') + ' is-positioned'}
      style={style}
      role="region"
      aria-label={ui("悬浮媒体播放器")}
      onPointerDownCapture={unlockMediaSpectrum}
      onKeyDownCapture={unlockMediaSpectrum}
      onPointerDown={e => {
        suppressClick.current = false
        if (!bounds || e.button !== 0 || !clickSurface(e.target)) return
        clearDragListeners.current?.()
        const pointerId = e.pointerId
        const rootEl = e.currentTarget
        let captured = false
        const gesture = { origin: position, client: { x: e.clientX, y: e.clientY }, moved: false }

        const move = (event: PointerEvent) => {
          if (event.pointerId !== pointerId) return
          if (!gesture.moved && Math.hypot(event.clientX - gesture.client.x, event.clientY - gesture.client.y) > 5) {
            gesture.moved = true
            if (!captured) {
              captured = true
              try { rootEl.setPointerCapture(pointerId) } catch { /* Window handlers cover this gesture. */ }
            }
          }
          if (gesture.moved) setDragPosition(dragAt(event, gesture, false))
        }
        const release = (event: PointerEvent) => {
          if (event.pointerId !== pointerId) return
          suppressClick.current = gesture.moved
          if (gesture.moved) {
            const destination = dragAt(event, gesture, true)
            if (compact) setCompactPosition(destination)
            else saveLayout({ ...settings, position: destination })
          }
          cancel()
        }
        const cancel = () => {
          if (captured) {
            captured = false
            try {
              if (rootEl.hasPointerCapture(pointerId)) rootEl.releasePointerCapture(pointerId)
            } catch { /* ignore */ }
          }
          removeListeners()
          setDragPosition(null)
        }
        const removeListeners = () => {
          window.removeEventListener('pointermove', move, true)
          window.removeEventListener('pointerup', release, true)
          window.removeEventListener('pointercancel', cancel, true)
          window.removeEventListener('blur', cancel)
          clearDragListeners.current = null
        }

        // Only capture pointer after real drag distance (> 5px) so child clicks are never swallowed in WebView2.
        window.addEventListener('pointermove', move, true)
        window.addEventListener('pointerup', release, true)
        window.addEventListener('pointercancel', cancel, true)
        window.addEventListener('blur', cancel)
        clearDragListeners.current = removeListeners
      }}
      onClick={e => {
        if (compact && !suppressClick.current && clickSurface(e.target)) saveLayout({ ...settings, compact: false })
      }}
      onDoubleClick={e => {
        if (suppressClick.current || !clickSurface(e.target)) return
        if (compact) setCompactPosition(null)
        else saveLayout({ ...settings, position: null })
      }}
    >
      {compact && (
        <button
          className={'cs-pill-expand-target' + (state.onOpenMusicStage ? ' has-stage-btn' : '')}
          type="button"
          aria-label={ui("展开播放器")}
          onClick={e => {
            if (e.detail === 0) {
              e.stopPropagation()
              saveLayout({ ...settings, compact: false })
            }
          }}
        />
      )}
      <div className="cs-pill-main-row">
        <div
          className={`cs-pill-left ${state.onOpenMusicStage ? 'cs-pill-stage-trigger' : ''}`}
          role={state.onOpenMusicStage ? 'button' : undefined}
          tabIndex={state.onOpenMusicStage ? 0 : undefined}
          data-no-drag={state.onOpenMusicStage ? 'true' : undefined}
          aria-label={state.onOpenMusicStage ? ui("展开黑胶音乐台") : undefined}
          title={state.onOpenMusicStage ? ui("展开黑胶音乐台") : undefined}
          data-tip={state.onOpenMusicStage ? ui("展开黑胶音乐台") : undefined}
          onPointerDown={e => {
            if (state.onOpenMusicStage) e.stopPropagation()
          }}
          onClick={e => {
            if (state.onOpenMusicStage) {
              e.stopPropagation()
              state.onOpenMusicStage()
            }
          }}
          onKeyDown={e => {
            if (state.onOpenMusicStage && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              state.onOpenMusicStage()
            }
          }}
        >
          <VinylDisc
            key={asset.id}
            className={'cs-pill-cover' + (playing ? ' playing' : '')}
            size="island"
            src={showCover ? coverUrl : undefined}
            kind={asset.kind === 'video' ? 'video' : 'audio'}
            playing={playing && windowActive}
            onCoverError={() => setFailedCover(coverUrl)}
          />
          {!compact && (
            <div className="cs-pill-meta">
              <div className="cs-pill-title-row">
                <strong title={state.displayArtist ? `${state.displayTitle || asset.name} — ${state.displayArtist}` : (state.displayTitle || asset.name)}>
                  {state.displayTitle || asset.name}
                </strong>
              </div>
              <span className="cs-pill-time cs-num">{formatDuration(currentTime)} / {formatDuration(duration)}</span>
            </div>
          )}
        </div>
        <span ref={spectrumRef} className="cs-island-spectrum" aria-hidden="true">
          {Array.from({ length: BAR_COUNT }, (_, i) => (
            <i key={i} style={{ '--bar-pos': `${Math.round((i / Math.max(1, BAR_COUNT - 1)) * 100)}%` } as CSSProperties} />
          ))}
        </span>
        {!compact && <AnalogVuMeter playing={playing && windowActive} active={!compact} size="dock" />}
        <div className="cs-pill-transport">
          {!compact && (
            <button type="button" className="cs-icon-btn" aria-label={ui("上一条")} data-tip={ui("上一条")} onClick={state.onPrev}>
              <SkipBack size={14} />
            </button>
          )}
          <button
            type="button"
            className="cs-pill-play-btn"
            aria-label={playing ? ui("暂停") : ui("播放")}
            data-tip={playing ? ui("暂停 · Space") : ui("播放 · Space")}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation()
              state.onTogglePlay()
            }}
          >
            {playing ? <Pause size={compact ? 12.5 : 14} /> : <Play size={compact ? 12.5 : 14} className="cs-pill-play-icon" />}
          </button>
          {state.asset.kind === 'audio' && <LyricsButton mini/>}
          {compact && state.onOpenMusicStage && (
            <button
              type="button"
              className="cs-icon-btn cs-pill-stage-btn"
              data-no-drag="true"
              aria-label={ui("展开音乐台")}
              title={ui("展开黑胶音乐台")}
              data-tip={ui("展开黑胶音乐台")}
              onPointerDown={e => e.stopPropagation()}
              onClick={e => {
                e.stopPropagation()
                state.onOpenMusicStage?.()
              }}
            >
              <Disc3 size={13} />
            </button>
          )}
          {!compact && (
            <>
              <button type="button" className="cs-icon-btn" aria-label={ui("下一条")} data-tip={ui("下一条")} onClick={state.onNext}>
                <SkipForward size={14} />
              </button>
              {state.onCyclePlayMode ? (
                <button
                  type="button"
                  className={'cs-icon-btn' + (playMode && playMode !== 'order' ? ' active' : '')}
                  aria-label={ui("播放模式：{}", ui(audioPlayModeLabel(playMode ?? 'order')))}
                  data-tip={ui("播放模式：{}", ui(audioPlayModeLabel(playMode ?? 'order')))}
                  onClick={state.onCyclePlayMode}
                >
                  {playMode === 'single' ? <Repeat1 size={13} /> : playMode === 'shuffle' ? <Shuffle size={13} /> : <Repeat size={13} />}
                </button>
              ) : state.onToggleLoop ? (
                <button
                  type="button"
                  className={'cs-icon-btn' + (loop ? ' active' : '')}
                  aria-label={ui("单曲循环")}
                  aria-pressed={loop}
                  data-tip={loop ? ui("单曲循环已开启") : ui("单曲循环")}
                  onClick={state.onToggleLoop}
                >
                  <Repeat size={13} />
                </button>
              ) : null}
            </>
          )}
        </div>
        {!compact && (
          <div className="cs-pill-right">
            <span className="cs-pill-volume">
              <button
                type="button"
                className="cs-icon-btn"
                aria-label={muted || volume === 0 ? ui("取消静音") : ui("静音")}
                data-tip={muted || volume === 0 ? ui("取消静音") : ui("静音")}
                onClick={state.onToggleMute}
              >
                {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <input
                type="range"
                className="cs-mini-volume"
                min={0}
                max={1}
                step={0.01}
                value={muted ? 0 : volume}
                style={{ '--volume': `${Math.round((muted ? 0 : volume) * 100)}%` } as CSSProperties}
                onChange={e => state.onSetVolume(Number(e.target.value))}
                aria-label={ui("音量")}
              />
            </span>
            <span className="cs-pill-tool-sep" aria-hidden="true" />
            {state.onOpenMusicStage && (
              <button
                type="button"
                className="cs-icon-btn cs-pill-stage-btn"
                data-no-drag="true"
                aria-label={ui("展开音乐台")}
                title={ui("展开黑胶音乐台")}
                data-tip={ui("展开黑胶音乐台")}
                onPointerDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation()
                  state.onOpenMusicStage?.()
                }}
              >
                <Disc3 size={14} />
              </button>
            )}
            {!('service' in asset)&&<button
              type="button"
              className="cs-icon-btn"
              aria-label={ui("弹出独立大窗")}
              data-tip={ui("弹出独立大窗")}
              onClick={() => state.onPopoutWindow(asset)}
            >
              <Maximize2 size={13} />
            </button>}
            <button type="button" className="cs-icon-btn" aria-label={ui("缩小播放器")} data-tip={ui("缩小播放器")} onClick={() => { setCompactPosition(null); saveLayout({ ...settings, compact: true }) }}>
              <Minimize2 size={13} />
            </button>
            <button type="button" className="cs-icon-btn cs-pill-close-btn" aria-label={ui("停止并关闭")} data-tip={ui("停止并关闭")} onClick={state.onStop}>
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {!compact && (
        <div
          ref={trackRef}
          className="cs-pill-edge-seek"
          role="slider"
          tabIndex={0}
          aria-label={ui("播放进度")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            e.stopPropagation()
            state.onSeekRatio(clamp(progress + (e.key === 'ArrowRight' ? 0.05 : -0.05)))
          }}
          onPointerDown={e => {
            if (e.button !== 0) return
            e.preventDefault()
            seekPointer.current = e.pointerId
            e.currentTarget.setPointerCapture(e.pointerId)
            const ratio = seekAt(e)
            setHoverRatio(ratio)
            state.onSeekRatio(ratio)
          }}
          onPointerMove={e => {
            const ratio = seekAt(e)
            setHoverRatio(ratio)
            if (seekPointer.current === e.pointerId) state.onSeekRatio(ratio)
          }}
          onPointerUp={e => {
            if (seekPointer.current === e.pointerId) state.onSeekRatio(seekAt(e))
          }}
          onLostPointerCapture={() => { seekPointer.current = null; setHoverRatio(null) }}
          onPointerLeave={() => { if (seekPointer.current === null) setHoverRatio(null) }}
        >
          {hoverRatio !== null && duration > 0 && (
            <span className="cs-seek-bubble" style={{ left: clamp(hoverRatio * 100, 6, 94) + '%' }}>
              {formatDuration(hoverRatio * duration)}
            </span>
          )}
          <div className="cs-pill-edge-rail">
            <div
              className={`cs-pill-edge-fill${progress > 0.003 ? ' has-progress' : ''}`}
              style={{ width: (progress * 100).toFixed(2) + '%' }}
            >
              <span className="cs-pill-edge-dot" aria-hidden="true" />
            </div>
          </div>
        </div>
      )}
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(dockNode, document.body) : dockNode
}

