import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useMemo} from 'react'
import {useMediaRows} from '../../viewer/useMediaRows'
import { Film, ListVideo, Play, X } from 'lucide-react'
import { formatDuration } from '../../utils/colorAndMedia'
import type { EpisodeQueueItem } from '../../utils/videoEpisodeQueue'
import { getVideoProgressRatio, type VideoProgressEntry } from '../../utils/videoPlaybackMemory'

const watchedKey='ir.watched.v1'
export function watched():string[]{
  try{const value=JSON.parse(localStorage.getItem(watchedKey)??'[]');return Array.isArray(value)?value:[]}catch{return []}
}
export function removeWatched(path?:string){
  try{
    if(path)localStorage.setItem(watchedKey,JSON.stringify(watched().filter(p=>p!==path.toLowerCase())))
    else localStorage.removeItem(watchedKey)
  }catch{}
}
export function markWatched(path:string){
  const key=path.toLowerCase()
  try{localStorage.setItem(watchedKey,JSON.stringify([key,...watched().filter(s=>s!==key)].slice(0,500)))}catch{}
}
const ITEM_HEIGHT = 66
const ITEM_GAP = 6
const ROW_STRIDE = ITEM_HEIGHT + ITEM_GAP
const OVERSCAN = 10
export function VideoEpisodeDrawer({
  open,
  docked = true,
  episodes,
  currentPath,
  progressByKey,
  onSelectEpisode,
  onClose,
  onEdgeHoverOpen,
  onDrawerMouseLeave
}: {
  open: boolean
  docked?: boolean
  episodes: readonly EpisodeQueueItem[]
  currentPath: string
  progressByKey: Readonly<Record<string, VideoProgressEntry>>
  onSelectEpisode: (episode: EpisodeQueueItem) => void
  onClose: () => void
  onEdgeHoverOpen?: () => void
  onDrawerMouseLeave?: () => void
}) {
  useUiLocale()

  const completed=useMemo(()=>new Set(watched()),[currentPath,open])
  const normalizedCurrent = currentPath.toLowerCase()
  const activeIndex = useMemo(
    () => episodes.findIndex(ep => ep.path.toLowerCase() === normalizedCurrent),
    [episodes, normalizedCurrent]
  )

  const {ref:listRef,scroll,start,end}=useMediaRows(open,episodes.length,activeIndex,ROW_STRIDE,ITEM_GAP,OVERSCAN)

  if (!episodes.length) return null

  // Performance: do NOT pre-mount episode DOM nodes while drawer is closed!
  if (!open) {
    if (!docked && episodes.length > 1 && onEdgeHoverOpen) {
      return (
        <div
          className="cs-ep-edge-trigger"
          aria-hidden="true"
          onMouseEnter={onEdgeHoverOpen}
        />
      )
    }
    return null
  }

  const totalHeight = Math.max(0, episodes.length * ROW_STRIDE - ITEM_GAP)
  const slice = episodes.slice(start,end)

  return (
    <aside
      className={`cs-ep-drawer cs-episode-drawer ${docked ? 'is-docked' : 'is-floating'} open`}
      data-episode-docked={docked ? 'true' : 'false'}
      aria-label={ui("剧集列表")}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      onMouseLeave={docked ? undefined : onDrawerMouseLeave}
    >
      <div className="cs-ep-drawer-head">
        <div className="cs-ep-drawer-title">
          <ListVideo size={14} style={{ color: 'var(--accent)' }} />
          <span>{ui("剧集列表")}</span>
          <span className="cs-ep-drawer-count cs-num">{ui("共")} {episodes.length} {ui("集")}</span>
        </div>
        <button
          type="button"
          className="cs-viewer-btn icon-only"
          aria-label={ui("收起剧集列表")}
          data-tip={ui("收起选集")}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      <div
        className="cs-ep-list is-virtualized"
        ref={listRef}
        onScroll={e => {
          scroll(e.currentTarget.scrollTop)
        }}
      >
        <div className="cs-ep-virtual-track" style={{ height: `${totalHeight}px` }}>
          {slice.map((ep, offset) => {
            const idx = start + offset
            const isCurrent = ep.path.toLowerCase() === normalizedCurrent
            const ratio = getVideoProgressRatio(progressByKey, ep.path, ep.durationSec)
            const entry = progressByKey[ep.path.trim().replace(/\//g, '\\').toLowerCase()]
            const effectiveDur = ep.durationSec ?? entry?.durationSec ?? 0
            return (
              <button
                key={ep.path}
                type="button"
                className={`cs-ep-item ${isCurrent ? 'active' : ''}`}
                data-episode-index={idx}
                aria-current={isCurrent ? 'true' : undefined}
                style={{ top: `${idx * ROW_STRIDE}px`, height: `${ITEM_HEIGHT}px` }}
                onClick={() => onSelectEpisode(ep)}
              >
                <div className="cs-ep-thumb">
                  {ep.thumbUrl ? (
                    <img src={ep.thumbUrl} alt={ep.displayTitle} loading="lazy" decoding="async" />
                  ) : (
                    <div className="cs-ep-thumb-fallback">
                      <Film size={16} />
                    </div>
                  )}
                  <span className="cs-ep-badge cs-num">{ep.episodeLabel || `#${idx + 1}`}</span>
                  {isCurrent && (
                    <span className="cs-ep-now-pip" aria-label={ui("正在播放")}>
                      <Play size={9} fill="currentColor" />
                    </span>
                  )}
                  {ratio > 0.01 && (
                    <span className="cs-ep-progress-track" aria-hidden="true">
                      <span className="cs-ep-progress-fill" style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }} />
                    </span>
                  )}
                </div>

                <div className="cs-ep-meta">
                  <strong className="cs-ep-name" title={ep.name}>{ep.episodeNumber==null?String(idx+1).padStart(2,'0')+'　':
                    ep.displayTitle.includes(ep.episodeLabel)||/^(?:episode\s*\d|第\s*\d)/i.test(ep.displayTitle)?'':ep.episodeLabel+'　'}{ep.displayTitle||ep.name}</strong>
                  <div className="cs-ep-sub cs-num">
                    {isCurrent ? (
                      <span className="cs-ep-playing-tag">{ui("播放中")}</span>
                    ) : ratio > 0.01 ? (
                      <span>{ui("已看")} {Math.round(ratio * 100)}%</span>
                    ) : (
                      <span>{completed.has(ep.path.toLowerCase())?ui('已看完'):ui('未观看')}</span>
                    )}
                    {effectiveDur > 0 && <span>{formatDuration(effectiveDur)}</span>}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
