import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, AudioLines, Disc3, Play, UserRound } from 'lucide-react'
import type { Asset } from '../../types'
import { formatDuration } from '../../utils/colorAndMedia'
import { createCardTiltController } from '../../utils/cardTilt3d'
import {
  aggregateAudioByAlbum,
  aggregateAudioByArtist,
  audioCoverUrl,
  normalizeAudioTrackInfo,
  type AudioMetaEntry
} from '../../utils/audioLibraryAggregation'

export type AudioBrowseMode = 'tracks' | 'albums' | 'artists'

export function AudioCollectionWall({
  mode,
  assets,
  audioCovers,
  audioMetadata,
  currentTrackId,
  playing,
  onPlayQueue,
  onPlayTrack,
  onOpenMusicStage
}: {
  mode: Exclude<AudioBrowseMode, 'tracks'>
  assets: readonly Asset[]
  audioCovers: Readonly<Record<string, string>>
  audioMetadata: Readonly<Record<string, AudioMetaEntry>>
  currentTrackId?: number | null
  playing: boolean
  onPlayQueue: (tracks: readonly Asset[], openStage?: boolean) => void
  onPlayTrack: (track: Asset, queue: readonly Asset[]) => void
  onOpenMusicStage: () => void
}) {
  useUiLocale()

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const tiltRef = useRef<ReturnType<typeof createCardTiltController> | null>(null)

  useEffect(() => {
    setSelectedKey(null)
  }, [mode])

  useEffect(() => {
    const ctrl = createCardTiltController()
    tiltRef.current = ctrl
    return () => {
      ctrl.dispose()
      tiltRef.current = null
    }
  }, [])

  const albums = useMemo(
    () => aggregateAudioByAlbum(assets, audioMetadata, audioCovers),
    [assets, audioMetadata, audioCovers]
  )
  const artists = useMemo(
    () => aggregateAudioByArtist(assets, audioMetadata, audioCovers),
    [assets, audioMetadata, audioCovers]
  )

  const activeAlbum = mode === 'albums' && selectedKey ? albums.find(a => a.key === selectedKey) : undefined
  const activeArtist = mode === 'artists' && selectedKey ? artists.find(a => a.key === selectedKey) : undefined
  const detailGroup = activeAlbum ?? activeArtist

  if (detailGroup) {
    const isArtist = Boolean(activeArtist)
    const coverAsset = detailGroup.coverAsset
    const coverUrl = coverAsset ? audioCoverUrl(coverAsset.thumbUrl, audioMetadata[coverAsset.id], audioCovers[coverAsset.id]) : undefined
    const subtitle = activeAlbum
      ? ui("{} · 共 {} 首{}", activeAlbum.artist, activeAlbum.tracks.length, activeAlbum.totalDurationSec > 0 ? ` · ${formatDuration(activeAlbum.totalDurationSec)}` : '')
      : ui("{} 张专辑 · 共 {} 首", activeArtist!.albumCount, activeArtist!.tracks.length)

    return (
      <div className="cs-audio-detail-wrap">
        <div className="cs-audio-detail-hero">
          <div className={`cs-audio-detail-cover ${isArtist ? 'is-artist' : ''}`}>
            {coverUrl ? (
              <img src={coverUrl} alt={detailGroup.name} />
            ) : isArtist ? (
              <UserRound size={32} />
            ) : (
              <Disc3 size={34} />
            )}
          </div>

          <div className="cs-audio-detail-info">
            <button
              type="button"
              className="cs-audio-detail-crumb"
              onClick={() => setSelectedKey(null)}
            >
              <ArrowLeft size={13} />
              <span>{ui("音频 /")} {mode === 'albums' ? ui("专辑") : ui("歌手")} / {detailGroup.name}</span>
            </button>
            <h2>{detailGroup.name}</h2>
            <span className="cs-audio-detail-sub cs-num">{subtitle}</span>
          </div>

          <div className="cs-audio-detail-actions">
            <button
              type="button"
              className="cs-primary-btn"
              onClick={() => onPlayQueue(detailGroup.tracks, false)}
            >
              <Play size={14} fill="currentColor" />
              <span>{ui("播放全部")}</span>
            </button>
            <button
              type="button"
              className="cs-ghost-btn"
              onClick={() => onPlayQueue(detailGroup.tracks, true)}
            >
              <Disc3 size={14} />
              <span>{ui("黑胶音乐台")}</span>
            </button>
          </div>
        </div>

        <div className="cs-audio-track-list" role="list">
          {detailGroup.tracks.map((track, idx) => {
            const info = normalizeAudioTrackInfo(track, audioMetadata)
            const thumb = audioCoverUrl(track.thumbUrl, audioMetadata[track.id], audioCovers[track.id])
            const isCurrent = track.id === currentTrackId
            return (
              <button
                key={track.id}
                type="button"
                role="listitem"
                className={`cs-audio-track-row ${isCurrent ? 'active' : ''}`}
                onClick={() => onPlayTrack(track, detailGroup.tracks)}
                onDoubleClick={() => {
                  onPlayTrack(track, detailGroup.tracks)
                  onOpenMusicStage()
                }}
              >
                <span className="cs-audio-track-index cs-num">
                  {isCurrent && playing ? <AudioLines size={13} style={{ color: 'var(--accent)' }} /> : idx + 1}
                </span>
                <span className="cs-audio-track-thumb">
                  {thumb ? <img src={thumb} alt={info.title} loading="lazy" /> : <AudioLines size={15} />}
                </span>
                <span className="cs-audio-track-title" title={info.title}>{info.title}</span>
                <span className="cs-audio-track-artist">{isArtist ? info.album : info.artist}</span>
                <span className="cs-audio-track-ext cs-num">
                  {info.durationSec ? formatDuration(info.durationSec) : '--:--'}
                </span>
                <span className="cs-audio-track-ext cs-num">
                  {track.extension.replace(/^\./, '').toUpperCase()}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  if (mode === 'albums') {
    return (
      <div className="cs-audio-collection-grid" aria-label={ui("音频专辑墙")}>
        {albums.map(album => {
          const coverUrl = album.coverAsset ? audioCoverUrl(album.coverAsset.thumbUrl, audioMetadata[album.coverAsset.id], audioCovers[album.coverAsset.id]) : undefined
          return (
            <button
              key={album.key}
              type="button"
              className="cs-audio-album-card"
              onClick={() => setSelectedKey(album.key)}
              onPointerMove={e => {
                const visual = e.currentTarget.querySelector<HTMLElement>('.cs-audio-album-visual')
                if (visual) tiltRef.current?.move(e.currentTarget, visual, e.clientX, e.clientY)
              }}
              onPointerLeave={e => {
                const visual = e.currentTarget.querySelector<HTMLElement>('.cs-audio-album-visual')
                tiltRef.current?.leave(visual)
              }}
            >
              <div className="cs-audio-album-visual">
                <span className="cs-audio-album-vinyl-peek" aria-hidden="true" />
                <span className="cs-audio-album-sleeve">
                  {coverUrl ? (
                    <img src={coverUrl} alt={album.name} loading="lazy" decoding="async" />
                  ) : (
                    <Disc3 size={38} style={{ color: 'var(--accent)', opacity: 0.78 }} />
                  )}
                </span>
              </div>
              <div className="cs-audio-album-meta">
                <strong title={album.name}>{album.name}</strong>
                <span className="cs-num">{album.artist} · {album.tracks.length} {ui("首")}</span>
              </div>
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div className="cs-audio-artist-grid" aria-label={ui("音频歌手墙")}>
      {artists.map(artist => {
        const coverUrl = artist.coverAsset ? audioCoverUrl(artist.coverAsset.thumbUrl, audioMetadata[artist.coverAsset.id], audioCovers[artist.coverAsset.id]) : undefined
        return (
          <button
            key={artist.key}
            type="button"
            className="cs-audio-artist-card"
            onClick={() => setSelectedKey(artist.key)}
          >
            <span className="cs-audio-artist-avatar">
              {coverUrl ? (
                <img src={coverUrl} alt={artist.name} loading="lazy" decoding="async" />
              ) : (
                <UserRound size={40} />
              )}
            </span>
            <strong title={artist.name}>{artist.name}</strong>
            <span className="cs-num">{artist.albumCount} {ui("张专辑 ·")} {artist.tracks.length} {ui("首")}</span>
          </button>
        )
      })}
    </div>
  )
}
