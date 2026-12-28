import { ArrowDown, ArrowUp, ArrowUpDown, AudioLines, FileImage, Film, Heart, Pause, Play, Sparkles } from 'lucide-react'
import type { Asset, FocalPoint } from '../../types'
import { audioCoverUrl, normalizeAudioTrackInfo, UNKNOWN_ALBUM_LABEL, UNKNOWN_ARTIST_LABEL, type AudioMetaEntry } from '../../utils/audioLibraryAggregation'
import { formatBytes } from '../../utils/formatBytes'
import { formatDuration } from '../../utils/colorAndMedia'
import { tr as ui } from '../../utils/uiLanguage'
import type { SortDirection, SortMode } from './FloatingToolbar'
import { AdaptiveCardImage } from './AdaptiveCardImage'
import '../../styles/prismGallery.css'

export const LIST_HEADER_H = 36
export const LIST_ROW_H = 58
export type GalleryListKind = 'visual' | 'audio' | 'mixed'

export function galleryListKind(assets: readonly Asset[]): GalleryListKind {
  const audio = assets[0]?.kind === 'audio'
  if (assets.some(asset => (asset.kind === 'audio') !== audio)) return 'mixed'
  return audio ? 'audio' : 'visual'
}

export type GalleryListSorting = {
  sortMode?: SortMode
  sortDirection?: SortDirection
  onSelectSortMode?: (mode: SortMode) => void
  onSelectSortDirection?: (dir: SortDirection) => void
}

// Both column controls and the toolbar operate on the same ordered asset array.
export function GalleryListHeader({ kind, sortMode, sortDirection, onSelectSortMode, onSelectSortDirection }:
  GalleryListSorting & { kind: GalleryListKind }) {
  function sortButton(field: 'name' | 'size') {
    const label = field === 'name' ? ui("名称") : ui("大小")
    const active = sortMode === field
    const Icon = !active ? ArrowUpDown : sortDirection === 'desc' ? ArrowDown : ArrowUp
    if (!onSelectSortMode || !onSelectSortDirection) return <span data-sort={field}>{label}</span>
    return (
      <button
        type="button"
        data-sort={field}
        className={active ? 'is-sorted' : ''}
        title={field === 'name' ? ui("按文件名排序") : ui("按大小排序")}
        onClick={() => {
          if (!active) onSelectSortMode(field)
          onSelectSortDirection(active && sortDirection === 'asc' ? 'desc' : 'asc')
        }}
      >
        {label}<Icon size={12} aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="cs-list-header" style={{ height: LIST_HEADER_H }}>
      <span className="cs-list-index" aria-hidden="true">#</span>
      <span aria-hidden="true" />
      {sortButton('name')}
      {kind === 'audio' && <><span className="cs-list-artist">{ui("歌手")}</span><span className="cs-list-album">{ui("专辑")}</span></>}
      <span className="cs-list-detail">{kind === 'audio' ? ui("时长") : kind === 'mixed' ? ui("尺寸或时长") : ui("分辨率")}</span>
      <span className="cs-list-format">{ui("格式")}</span>
      {sortButton('size')}
      <span aria-hidden="true" />
    </div>
  )
}

type GalleryListCellsProps = {
  asset: Asset
  index: number
  kind: GalleryListKind
  audioMetadata?: Record<string, AudioMetaEntry>
  audioCover?: string
  current: boolean
  playing: boolean
  focalPoint?: FocalPoint
  visible: boolean
  onToggleAudio: (asset: Asset) => void
  onFavorite: (asset: Asset) => void
}

export function GalleryListCells({
  asset, index, kind, audioMetadata, audioCover, current, playing, focalPoint, visible, onToggleAudio, onFavorite
}: GalleryListCellsProps) {
  const info = asset.kind === 'audio' ? normalizeAudioTrackInfo(asset, audioMetadata) : null
  const artist = info && info.artist !== UNKNOWN_ARTIST_LABEL ? info.artist : ''
  const album = info && info.album !== UNKNOWN_ALBUM_LABEL ? info.album : ''
  const subtitle = [artist, album].filter(Boolean).join(' · ')
  const thumb = info ? audioCoverUrl(asset.thumbUrl, audioMetadata?.[asset.id], audioCover) : asset.thumbUrl
  const fallback = info ? <AudioLines size={17} /> : asset.kind === 'video' ? <Film size={17} /> : <FileImage size={17} />
  const primary = info
    ? (info.durationSec ? formatDuration(info.durationSec) : '—')
    : (asset.width && asset.height ? `${asset.width} × ${asset.height}` : '—')
  const format = asset.extension.replace(/^\./, '').toUpperCase() || asset.kind.toUpperCase()
  const size = formatBytes(asset.sizeBytes)
  return (
    <>
      <span className="cs-list-index">
        {current ? (
          playing
            ? <span className="cs-list-meter" role="img" aria-label={ui("播放中")}><i /><i /><i /><i /></span>
            : <Pause size={13} aria-label={ui("已暂停")} />
        ) : String(index + 1).padStart(2, '0')}
      </span>
      <div className={`cs-list-thumb ${info ? 'is-audio' : ''}`}>
        {thumb ? (
          <AdaptiveCardImage
            asset={asset}
            baseUrl={thumb}
            cardWidth={info ? 40 : 48}
            cardHeight={40}
            focalPoint={focalPoint}
            viewportTier={visible ? 'visible' : 'overscan'}
            fallback={fallback}
          />
        ) : fallback}
        {info && (
          <button
            type="button"
            className="cs-list-play"
            title={playing ? ui("暂停") : ui("播放")}
            aria-label={`${playing ? ui("暂停") : ui("播放")} ${info.title}`}
            onDoubleClick={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              if (event.detail < 2) onToggleAudio(asset)
            }}
          >
            {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </button>
        )}
      </div>
      <div className="cs-list-name">
        <div className="cs-list-title-row">
          <strong title={info ? `${info.title}\n${asset.name}` : asset.name}>{info?.title || asset.name}</strong>
          {asset.hasAi && <span className="cs-badge ai"><Sparkles size={10} />AI</span>}
        </div>
        {subtitle && <span className="cs-list-sub" data-list-audio-sub="true" title={subtitle}>{subtitle}</span>}
        <span className="cs-list-compact">{format} · {size}{primary !== '—' && ` · ${primary}`}</span>
      </div>
      {kind === 'audio' && <>
        <span className="cs-list-artist" title={artist}>{artist || '—'}</span>
        <span className="cs-list-album" title={album}>{album || '—'}</span>
      </>}
      <span className="cs-list-meta cs-list-detail">{primary}</span>
      <span className="cs-list-format" title={format}>{format}</span>
      <span className="cs-list-meta cs-list-size">{size}</span>
      <button
        type="button"
        className="cs-icon-btn cs-list-fav-btn"
        style={{ color: asset.favorite ? 'var(--semantic-favorite)' : undefined }}
        title={asset.favorite ? ui("取消收藏") : ui("收藏")}
        aria-pressed={asset.favorite}
        onDoubleClick={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation()
          onFavorite(asset)
        }}
      >
        <Heart size={15} fill={asset.favorite ? 'currentColor' : 'none'} />
      </button>
    </>
  )
}
