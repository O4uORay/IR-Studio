import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, RotateCcw, Subtitles, Trash2, Volume2, VolumeX } from 'lucide-react'
import { findActiveSubtitleCues, parseSubtitleText, type SubtitleCue } from '../../utils/subtitleParser'
import { VIDEO_SPEED_OPTIONS } from '../../utils/videoPlaybackMemory'
import { invoke } from '../../bridge'
import { PortalPopover } from './PortalPopover'

export type SubtitleSize = 'sm' | 'md' | 'lg'
export type VideoLoopMode = 'single' | 'autoNext' | 'stop'

function decodeSubtitleBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  // UTF-16 LE / BE BOM detection
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le').decode(bytes)
    } catch { /* fallback below */ }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes)
    } catch { /* fallback below */ }
  }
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

type DetectedSubtitle = { fileName: string; text: string }

const emptyCues: SubtitleCue[] = []

export function useExternalSubtitle(activePath?: string, videoAssetId?: number) {
  const scope = useMemo(() => ({ activePath, videoAssetId, revision: 0 }), [activePath, videoAssetId])
  const activeScopeRef = useRef<typeof scope | null>(null)
  const [track, setTrack] = useState<{ scope: typeof scope; cues: SubtitleCue[]; fileName: string; text:string }>()
  const [enabled, setEnabled] = useState(true)
  const [size, setSize] = useState<SubtitleSize>('md')
  const [offsetSec, setOffsetSec] = useState(0)

  const cues = track?.scope === scope ? track.cues : emptyCues
  const fileName = track?.scope === scope ? track.fileName : ''

  useLayoutEffect(() => {
    activeScopeRef.current = scope
    setTrack(undefined)
    setOffsetSec(0)
    setEnabled(true)
    return () => { activeScopeRef.current = null }
  }, [scope])

  useEffect(() => {
    if (scope.videoAssetId === undefined) return
    const revision = scope.revision
    let active = true
    void invoke<DetectedSubtitle | null>('detectVideoSubtitle', { assetId: scope.videoAssetId, path:scope.activePath })
      .then(found => {
        if (!found || !active || activeScopeRef.current !== scope || scope.revision !== revision) return
        const parsed = parseSubtitleText(found.text, found.fileName)
        if (parsed.length) setTrack({ scope, cues: parsed, fileName: found.fileName,text:found.text })
      })
      .catch(() => { /* Optional automatic detection must not interrupt video playback. */ })
    return () => { active = false }
  }, [scope])

  const loadFile = useCallback(async (file: File) => {
    const revision = ++scope.revision
    if(file.size>4*1024*1024)throw Error(ui("字幕文件过大"))
    const buffer = await file.arrayBuffer()
    if (activeScopeRef.current !== scope || scope.revision !== revision) return null
    const text=decodeSubtitleBuffer(buffer)
    const parsed = parseSubtitleText(text, file.name)
    if (parsed.length === 0) return { ok: false, count: 0, fileName: file.name }
    setTrack({ scope, cues: parsed, fileName: file.name,text })
    setEnabled(true)
    setOffsetSec(0)
    return { ok: true, count: parsed.length, fileName: file.name }
  }, [scope])

  const clear = useCallback(() => {
    scope.revision++
    setTrack(undefined)
    setOffsetSec(0)
  }, [scope])

  const toggleEnabled = useCallback(() => {
    setEnabled(v => !v)
  }, [])

  const nudgeOffset = useCallback((deltaSec: number) => {
    setOffsetSec(prev => Math.max(-30, Math.min(30, Number((prev + deltaSec).toFixed(1)))))
  }, [])

  const resetOffset = useCallback(() => {
    setOffsetSec(0)
  }, [])

  const useTrack=useCallback((text:string,fileName:string)=>{
    const cues=parseSubtitleText(text,fileName)
    if(!cues.length||activeScopeRef.current!==scope)return false
    scope.revision++
    setTrack({scope,cues,fileName,text});setEnabled(true);setOffsetSec(0)
    return true
  },[scope])
  return {
    cues,
    useTrack,
    sourceText:track?.scope===scope?track.text:'',
    fileName,
    hasSubtitle: cues.length > 0,
    enabled,
    size,
    offsetSec,
    loadFile,
    clear,
    toggleEnabled,
    setSize,
    nudgeOffset,
    resetOffset
  }
}

export function VideoSubtitleOverlay({
  cues,
  currentTimeSec,
  enabled,
  size,
  offsetSec,
  hudVisible
}: {
  cues: readonly SubtitleCue[]
  currentTimeSec: number
  enabled: boolean
  size: SubtitleSize
  offsetSec: number
  hudVisible: boolean
}) {
  const activeCues = useMemo(
    () => (enabled && cues.length > 0 ? findActiveSubtitleCues(cues, currentTimeSec, offsetSec) : []),
    [cues, currentTimeSec, enabled, offsetSec]
  )

  if (activeCues.length === 0) return null

  return (
    <div
      className={`cs-video-subtitle-overlay size-${size} ${hudVisible ? 'with-hud' : ''}`}
      data-video-subtitle-overlay="true"
      data-subtitle-size={size}
      aria-live="off"
    >
      {activeCues.map((cue, idx) => (
        <div key={`${cue.startSec}-${cue.endSec}-${idx}`} className="cs-video-subtitle-line">
          {cue.text}
        </div>
      ))}
    </div>
  )
}

export function VideoSubtitlePopover({
  open,
  anchorEl,
  fileName,
  cueCount,
  enabled,
  size,
  offsetSec,
  onPickFile,
  onToggleEnabled,
  onChangeSize,
  onNudgeOffset,
  onResetOffset,
  onClear,
  onClose
}: {
  open: boolean
  anchorEl: HTMLElement | null
  fileName: string
  cueCount: number
  enabled: boolean
  size: SubtitleSize
  offsetSec: number
  onPickFile: (file: File) => void
  onToggleEnabled: () => void
  onChangeSize: (size: SubtitleSize) => void
  onNudgeOffset: (deltaSec: number) => void
  onResetOffset: () => void
  onClear: () => void
  onClose: () => void
}) {
  useUiLocale()

  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasSubtitle = cueCount > 0

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        data-subtitle-file-input="true"
        style={{ display: 'none' }}
        onChange={e => {
          const file = e.target.files?.[0]
          e.currentTarget.value = ''
          if (file) onPickFile(file)
        }}
      />
      <PortalPopover
        open={open}
        anchorEl={anchorEl}
        className="cs-vid-popover cs-vid-subtitle-popover"
        role="dialog"
        ariaLabel={ui("外置字幕设置")}
        align="end"
        placement="bottom"
        offset={10}
        minWidth={268}
        maxWidth={310}
        onClose={onClose}
      >
        <div className="cs-vid-pop-head">
          <span className="cs-vid-pop-title">
            <Subtitles size={13} />
            {ui("外置字幕")}
          </span>
          {hasSubtitle && (
            <button
              type="button"
              className={`cs-vid-pop-switch ${enabled ? 'on' : ''}`}
              aria-pressed={enabled}
              onClick={onToggleEnabled}
            >
              {enabled ? ui("已开启") : ui("已关闭")}
            </button>
          )}
        </div>

        <div className="cs-vid-pop-section">
          <div className="cs-vid-pop-file-row">
            <button
              type="button"
              className="cs-vid-pop-primary-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderOpen size={13} />
              <span>{hasSubtitle ? ui("更换字幕文件") : ui("加载外置字幕")}</span>
            </button>
            {hasSubtitle && (
              <button
                type="button"
                className="cs-vid-pop-icon-btn"
                title={ui("移除字幕")}
                aria-label={ui("移除字幕")}
                onClick={onClear}
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
          <div className="cs-vid-pop-meta">
            {hasSubtitle ? ui("{} · {} 条对白", fileName, cueCount) : ui("支持 .srt / .vtt / .ass 字幕文件")}
          </div>
        </div>

        <div className="cs-vid-pop-section">
          <div className="cs-vid-pop-label">{ui("字幕字号")}</div>
          <div className="cs-vid-pop-seg">
            {([
              { id: 'sm', label: ui("小") },
              { id: 'md', label: ui("中") },
              { id: 'lg', label: ui("大") }
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                className={`cs-vid-pop-seg-btn ${size === opt.id ? 'active' : ''}`}
                aria-pressed={size === opt.id}
                onClick={() => onChangeSize(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="cs-vid-pop-section">
          <div className="cs-vid-pop-label">{ui("时间轴偏移")}</div>
          <div className="cs-vid-pop-offset-row">
            <button type="button" className="cs-vid-pop-pill-btn cs-num" onClick={() => onNudgeOffset(-0.5)}>
              -0.5s
            </button>
            <button
              type="button"
              className="cs-vid-pop-offset-val cs-num"
              title={ui("点击归零偏移")}
              onClick={onResetOffset}
            >
              {offsetSec > 0 ? `+${offsetSec.toFixed(1)}s` : `${offsetSec.toFixed(1)}s`}
              {offsetSec !== 0 && <RotateCcw size={11} />}
            </button>
            <button type="button" className="cs-vid-pop-pill-btn cs-num" onClick={() => onNudgeOffset(0.5)}>
              +0.5s
            </button>
          </div>
        </div>
      </PortalPopover>
    </>
  )
}

export function VideoSettingsPopover({
  open,
  anchorEl,
  playbackRate,
  loopMode,
  volume,
  muted,
  onSelectRate,
  onSelectLoopMode,
  onToggleMute,
  onChangeVolume,
  onClose
}: {
  open: boolean
  anchorEl: HTMLElement | null
  playbackRate: number
  loopMode: VideoLoopMode
  volume: number
  muted: boolean
  onSelectRate: (rate: number) => void
  onSelectLoopMode: (mode: VideoLoopMode) => void
  onToggleMute: () => void
  onChangeVolume: (vol: number) => void
  onClose: () => void
}) {
  useUiLocale()

  return (
    <PortalPopover
      open={open}
      anchorEl={anchorEl}
      className="cs-vid-popover cs-vid-settings-popover"
      role="dialog"
      ariaLabel={ui("播放器设置")}
      align="end"
      placement="bottom"
      offset={10}
      minWidth={268}
      maxWidth={310}
      onClose={onClose}
    >
      <div className="cs-vid-pop-head">
        <span className="cs-vid-pop-title">{ui("播放设置")}</span>
        <span className="cs-vid-pop-badge cs-num">{playbackRate}x</span>
      </div>

      <div className="cs-vid-pop-section">
        <div className="cs-vid-pop-label">{ui("播放倍速")}</div>
        <div className="cs-vid-pop-rate-grid">
          {VIDEO_SPEED_OPTIONS.map(rate => (
            <button
              key={rate}
              type="button"
              className={`cs-vid-pop-seg-btn cs-num ${playbackRate === rate ? 'active' : ''}`}
              aria-pressed={playbackRate === rate}
              onClick={() => onSelectRate(rate)}
            >
              {rate}x
            </button>
          ))}
        </div>
      </div>

      <div className="cs-vid-pop-section">
        <div className="cs-vid-pop-label">{ui("播完行为 / 循环模式")}</div>
        <div className="cs-vid-pop-seg">
          {([
            { id: 'single', label: ui("单集循环") },
            { id: 'autoNext', label: ui("自动连播") },
            { id: 'stop', label: ui("播完停止") }
          ] as const).map(opt => (
            <button
              key={opt.id}
              type="button"
              className={`cs-vid-pop-seg-btn ${loopMode === opt.id ? 'active' : ''}`}
              aria-pressed={loopMode === opt.id}
              onClick={() => onSelectLoopMode(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="cs-vid-pop-section">
        <div className="cs-vid-pop-label">
          <span>{ui("音量与静音")}</span>
          <span className="cs-num">{muted ? ui("静音") : `${Math.round(volume * 100)}%`}</span>
        </div>
        <div className="cs-vid-pop-vol-row">
          <button
            type="button"
            className="cs-vid-pop-icon-btn"
            aria-label={muted || volume === 0 ? ui("取消静音") : ui("静音")}
            onClick={onToggleMute}
          >
            {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          <input
            type="range"
            className="cs-mini-volume cs-vid-pop-range"
            min={0}
            max={1}
            step={0.02}
            value={muted ? 0 : volume}
            onChange={e => onChangeVolume(Number(e.target.value))}
            aria-label={ui("设置面板音量")}
          />
        </div>
      </div>
    </PortalPopover>
  )
}
