import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import type { VideoPlaybackState } from '../../utils/videoPlayback'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { Music2, Pause, Pencil, Play, RotateCcw } from 'lucide-react'
import { useMediaSurfaceClick } from '../../hooks/useMediaSurfaceClick'
import { invoke } from '../../bridge'
import type { Asset } from '../../types'
import { extractDominantPalette, resolveAssetTimeInfo } from '../../utils/colorAndMedia'
import type { GlobalAudioController } from './GlobalAudioDock'
import '../../styles/gallery-lyrics.css'

export type AudioPlaybackTimeSource = {
  subscribe: (listener: () => void) => () => void
  getCurrentTime: () => number
}

export type GalleryMediaPlayback = {
  audio: GlobalAudioController
  audioTime?: AudioPlaybackTimeSource
  videoPlayback: VideoPlaybackState
  onToggleVideo: (asset: Asset) => void
}

type Lyrics = { text: string; source: 'sidecar' | 'embedded' | 'custom' | null }
type LyricLine = { time?: number; text: string }

export function toggleCardPlayback(asset: Asset, playback: GalleryMediaPlayback) {
  if (asset.kind === 'video') {
    playback.onToggleVideo(asset)
  } else if (asset.kind === 'audio') {
    if (playback.audio.track?.id === asset.id) playback.audio.togglePlay()
    else playback.audio.playTrack(asset)
  }
}

function parseLyrics(text: string): LyricLine[] {
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000
  const timed: LyricLine[] = []
  const plain: LyricLine[] = []
  for (const line of text.split(/\r?\n/)) {
    const timestamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)]
    const content = line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim()
    if (timestamps.length) {
      for (const [, minutes, seconds, fraction] of timestamps) {
        const time = Number(minutes) * 60 + Number(seconds) + (fraction ? Number('0.' + fraction) : 0) + offset
        timed.push({ time: Math.max(0, time), text: content })
      }
    } else if (content && !/^\[[a-z]+:/i.test(content)) {
      plain.push({ text: content })
    }
  }
  return timed.length ? timed.sort((a, b) => a.time! - b.time!) : plain
}

/** Front-face center play/pause button + audio lyric flip trigger */
export function GalleryMediaControls({
  asset,
  playback,
  flipped = false,
  onToggleFlip,
  onSelect,
  onOpen
}: {
  asset: Asset
  playback: GalleryMediaPlayback
  flipped?: boolean
  onToggleFlip?: () => void
  onSelect: () => void
  onOpen: () => void
}) {
  useUiLocale()

  const audio = playback.audio
  const isAudio = asset.kind === 'audio'
  const currentTrack = audio.track?.id === asset.id
  const videoPlaying = useSyncExternalStore(playback.videoPlayback.subscribe,
    () => !isAudio && playback.videoPlayback.getPlayingAssetId() === asset.id)
  const playing = isAudio ? currentTrack && audio.playing : videoPlaying
  const stop = (event: MouseEvent) => event.stopPropagation()
  const label = playing ? ui("暂停卡片播放") : ui("播放卡片媒体")
  const { cancel, onClick, ...press } = useMediaSurfaceClick<HTMLButtonElement>(asset.path, () => {
    onSelect()
    toggleCardPlayback(asset, playback)
  })

  return (
    <>
      {!flipped && (
        <button
          type="button"
          className="cs-card-center-play"
          aria-label={label}
          data-card-playing={playing}
          data-video-control={isAudio ? undefined : ''}
          {...(isAudio ? press : { onPointerDown: stop })}
          onClick={event => {
            stop(event)
            if (isAudio) onClick(event)
            else {
              toggleCardPlayback(asset, playback)
              onSelect()
            }
          }}
          onDoubleClick={event => { stop(event); if (isAudio) { cancel(); onOpen() } }}
        >
          <span className={`cs-play-morph ${playing ? 'is-playing' : ''}`}>
            {playing ? <Pause size={21} /> : <Play size={21} fill="currentColor" style={{ marginLeft: 2 }} />}
          </span>
        </button>
      )}
      {isAudio && onToggleFlip && !flipped && (
        <button
          type="button"
          className="cs-card-flip-trigger"
          aria-label={ui("翻转看歌词")}
          aria-expanded={false}
          data-tip={ui("翻转看歌词")}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { stop(event); onToggleFlip() }}
          onDoubleClick={stop}
        >
          <Music2 size={13} strokeWidth={1.75} />
        </button>
      )}
    </>
  )
}

/** True 3D back face of an audio card: adaptive frosted glass + ambient cover glow + lyrics */
export function AudioLyricBackFace({
  asset,
  playback,
  flipped,
  coverUrl,
  onFlipBack
}: {
  asset: Asset
  playback: GalleryMediaPlayback
  flipped: boolean
  coverUrl?: string
  onFlipBack: () => void
}) {
  useUiLocale()

  const audio = playback.audio
  const currentTrack = audio.track?.id === asset.id
  const subscribeAudioTime = playback.audioTime?.subscribe ?? (() => () => {})
  const liveCurrentTime = useSyncExternalStore(
    subscribeAudioTime,
    () => (currentTrack ? (playback.audioTime?.getCurrentTime() ?? audio.currentTime) : 0)
  )
  const [lyrics, setLyrics] = useState<Lyrics | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const lyricScroll = useRef<HTMLDivElement>(null)
  const pendingJump = useRef<number | null>(null)
  const rows = useMemo(() => parseLyrics(lyrics?.text ?? ''), [lyrics])

  let active = -1
  if (currentTrack) {
    for (let index = rows.length - 1; index >= 0; index--) {
      const time = rows[index].time
      if (time !== undefined && time <= liveCurrentTime + 0.07) {
        active = index
        break
      }
    }
  }

  useEffect(() => {
    if (!flipped || lyrics) return
    let live = true
    void invoke<Lyrics>('getAudioLyrics', { assetId: asset.id }).then(value => {
      if (live) { setLyrics(value); setError('') }
    }).catch(cause => { if (live) setError(String(cause)) })
    return () => { live = false }
  }, [asset.id, flipped, lyrics])

  useEffect(() => {
    if (pendingJump.current === null || !currentTrack || audio.duration <= 0) return
    const time = pendingJump.current
    pendingJump.current = null
    audio.seekTo(time)
  }, [audio, currentTrack])

  useEffect(() => {
    const paper = lyricScroll.current
    const row = paper?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!flipped || !paper || !row) return
    const box = paper.getBoundingClientRect()
    const line = row.getBoundingClientRect()
    paper.scrollTo({ top: paper.scrollTop + line.top - box.top - (box.height - line.height) / 2, behavior: 'smooth' })
  }, [active, flipped])

  const jump = (time: number) => {
    if (currentTrack && audio.duration > 0) audio.seekTo(time)
    else {
      pendingJump.current = time
      audio.playTrack(asset)
    }
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const result = await invoke<Lyrics>('saveAudioLyrics', { assetId: asset.id, text: draft })
      setLyrics(result)
      setEditing(false)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setSaving(false)
    }
  }

  const stop = (event: MouseEvent) => event.stopPropagation()

  return (
    <div
      className={`cs-audio-flip-back cs-card-lyric-face ${flipped ? 'is-flipped' : ''}`}
      aria-hidden={!flipped}
      data-card-control
      inert={!flipped}
      onPointerDown={event => event.stopPropagation()}
      onClick={stop}
      onDoubleClick={stop}
      onWheel={event => event.stopPropagation()}
    >
      {coverUrl && (
        <div
          className="cs-audio-back-glow"
          style={{ backgroundImage: `url("${coverUrl.replace(/"/g, '%22')}")` }}
          aria-hidden="true"
        />
      )}
      <div className="cs-audio-back-header">
        <span className="cs-audio-back-title">{asset.name}</span>
        {lyrics?.source === 'custom' && !editing && (
          <button
            className="cs-audio-back-icon-btn"
            type="button"
            data-tip={ui("编辑歌词")}
            onClick={() => { setDraft(lyrics.text); setEditing(true) }}
          >
            <Pencil size={11} />
          </button>
        )}
      </div>

      <div className="cs-card-lyric-scroll" ref={lyricScroll}>
        {error && <p className="cs-lyric-status" role="alert">{error}</p>}
        {!lyrics && !error && <p className="cs-lyric-status">{ui("正在读取歌词…")}</p>}
        {lyrics && (editing || (!lyrics.text && !rows.length)) ? (
          <div className="cs-card-lyric-edit">
            <textarea
              aria-label={ui("歌词正文")}
              placeholder={ui("粘贴歌词或 LRC 时间轴，如 [00:12.00] 歌词内容")}
              value={draft}
              maxLength={262144}
              onChange={event => setDraft(event.target.value)}
            />
            <div className="cs-card-lyric-edit-actions">
              {editing && (
                <button className="cs-ghost-btn" type="button" onClick={() => setEditing(false)}>{ui("取消")}</button>
              )}
              <button
                className="cs-primary-btn"
                type="button"
                disabled={saving || !draft.trim()}
                onClick={() => void save()}
              >
                {saving ? ui("保存中…") : ui("保存歌词")}
              </button>
            </div>
          </div>
        ) : (
          rows.map((line, index) => line.time === undefined
            ? <p key={index} className="cs-lyric-plain">{line.text}</p>
            : (
              <button
                type="button"
                key={index}
                aria-current={index === active ? 'true' : undefined}
                onClick={() => jump(line.time!)}
              >
                {line.text || '♪'}
              </button>
            ))
        )}
      </div>

      <button
        type="button"
        className="cs-card-flip-back-btn"
        aria-label={ui("翻回封面")}
        aria-expanded={flipped}
        data-tip={ui("翻回封面")}
        onClick={event => { stop(event); onFlipBack() }}
        onDoubleClick={stop}
      >
        <RotateCcw size={13} strokeWidth={1.75} />
      </button>
    </div>
  )
}

/** True 3D back face of an image card: warm Japanese paper/frosted stationery memo synced with Inspector */
export function ImageNoteBackFace({
  asset,
  flipped,
  coverUrl,
  note,
  onChangeNote,
  onCopyColor,
  onFlipBack
}: {
  asset: Asset
  flipped: boolean
  coverUrl?: string
  note: string
  onChangeNote: (text: string) => void
  onCopyColor?: (hex: string, label: string) => void
  onFlipBack: () => void
}) {
  useUiLocale()

  const [palette, setPalette] = useState<string[]>([])
  const timeInfo = useMemo(() => resolveAssetTimeInfo(asset), [asset])

  useEffect(() => {
    if (!flipped || !coverUrl) return
    let live = true
    void extractDominantPalette(coverUrl).then(colors => {
      if (live) setPalette(colors)
    })
    return () => { live = false }
  }, [flipped, coverUrl])

  const stop = (event: MouseEvent) => event.stopPropagation()

  return (
    <div
      className={`cs-audio-flip-back cs-card-lyric-face cs-card-note-face ${flipped ? 'is-flipped' : ''}`}
      aria-hidden={!flipped}
      data-card-control
      inert={!flipped}
      onPointerDown={event => event.stopPropagation()}
      onClick={stop}
      onDoubleClick={stop}
      onWheel={event => event.stopPropagation()}
    >
      <div className="cs-note-back-head">
        <span className="cs-note-back-title" title={asset.name}>{asset.name}</span>
        {timeInfo && (
          <span className="cs-note-back-date cs-num" title={timeInfo.fullDateTime}>
            {timeInfo.shortDate}
          </span>
        )}
      </div>

      {palette.length > 0 && (
        <div className="cs-note-back-palette" aria-label={ui("图片色板")}>
          {palette.slice(0, 6).map((hex, idx) => {
            const upper = hex.toUpperCase()
            return (
              <button
                key={`${hex}-${idx}`}
                type="button"
                className="cs-note-back-swatch"
                style={{ backgroundColor: hex }}
                data-tip={ui("{} · 复制", upper)}
                aria-label={ui("复制主色 {}", upper)}
                onClick={() => onCopyColor?.(upper, ui("主色 {}", upper))}
              />
            )
          })}
        </div>
      )}

      <div className="cs-note-back-body">
        <textarea
          className="cs-note-back-textarea"
          aria-label={ui("图片便签备注")}
          placeholder={ui("随手记一句灵感…")}
          value={note}
          onChange={event => onChangeNote(event.target.value)}
        />
      </div>

      <button
        type="button"
        className="cs-card-flip-back-btn"
        aria-label={ui("翻回图片")}
        aria-expanded={flipped}
        data-tip={ui("翻回图片")}
        onClick={event => { stop(event); onFlipBack() }}
        onDoubleClick={stop}
      >
        <RotateCcw size={13} strokeWidth={1.75} />
      </button>
    </div>
  )
}
