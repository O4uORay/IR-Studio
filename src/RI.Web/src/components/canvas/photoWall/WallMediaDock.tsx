import { Crosshair, Heart, Pause, Play, Repeat, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import type { Asset } from '../../../types'
import { tr as ui } from '../../../utils/uiLanguage.ts'
import { formatDuration } from '../../../utils/colorAndMedia'
import { useWallTime, type WallPlayer } from '../../../utils/photoWall/useWallPlayer.ts'
import { wallTrack, type WallAudio, type WallCovers } from '../../../utils/photoWall/track.ts'
import { WallThumbnail, fallbackIcon } from './wallMedia'

type Props={
  player:WallPlayer
  audioMetadata:WallAudio
  audioCovers:WallCovers
  onToggleFavorite:(asset:Asset)=>void
  skipMedia:(step:-1|1)=>void
  locate:(asset:Asset)=>void
}
export function WallMediaDock({player,audioMetadata,audioCovers,onToggleFavorite,skipMedia,locate}:Props) {
  const {playingAsset:dockAsset,isPlaying,setIsPlaying,muted,setMuted,loopMode,setLoopMode,
    progressHandlers,stopAndCloseDock}=player
  const {currentTime,duration,playProgress}=useWallTime(dockAsset?player:undefined)
  const dockOpen=!!dockAsset
  const nowPlaying=dockAsset && wallTrack(dockAsset,audioMetadata,audioCovers)
  return (
    <div
      className={`cs-media-dock ir-pw-dock ${dockOpen ? 'open' : ''}`}
      style={{'--pw-hue':((dockAsset?.id??0)*137.508)%360} as React.CSSProperties}
      aria-hidden={!dockOpen}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      {dockAsset && nowPlaying && (
        <>
          <div className="cs-dock-left">
            <div className="cs-dock-thumb">
              {nowPlaying.cover ? <WallThumbnail key={dockAsset.id} asset={dockAsset} baseUrl={nowPlaying.cover}
                 cardWidth={52} cardHeight={52} fitMode="cover" fallback={fallbackIcon.audio}/> : fallbackIcon.audio}
            </div>
            <div className="cs-dock-info">
              <strong className="ir-pw-track-name" title={dockAsset.name}>{nowPlaying.title}</strong>
              <span className="ir-pw-track-artist">{nowPlaying.artist}</span>
            </div>
          </div>

          <div className="cs-dock-center">
            <div className="cs-dock-transport">
              <button type="button" className="cs-icon-btn" title={ui("上一项音视频")} onClick={() => skipMedia(-1)}>
                <SkipBack size={14} />
              </button>
              <button type="button" className="cs-mini-play-btn" title={isPlaying ? ui("暂停") : ui("播放")} onClick={() => setIsPlaying(p => !p)}>
                {isPlaying ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
              </button>
              <button type="button" className="cs-icon-btn" title={ui("下一项音视频")} onClick={() => skipMedia(1)}>
                <SkipForward size={14} />
              </button>
              <button type="button" className={`cs-icon-btn ${loopMode ? 'active' : ''}`} title={ui("循环播放")} onClick={() => setLoopMode(v => !v)}>
                <Repeat size={13} />
              </button>
              <button
                type="button"
                className="cs-icon-btn"
                style={{ color: dockAsset.favorite ? 'var(--semantic-favorite)' : undefined }}
                title={dockAsset.favorite ? ui("取消收藏") : ui("收藏")}
                onClick={() => onToggleFavorite(dockAsset)}
              >
                <Heart size={13} fill={dockAsset.favorite ? 'currentColor' : 'none'} />
              </button>
            </div>

            <div className="cs-dock-progress-row">
              <span className="cs-mini-timecode">{formatDuration(currentTime)}</span>
              <div
                className="cs-mini-progress-track"
                {...progressHandlers(dockAsset)}
              >
                <div className="cs-mini-progress-rail">
                  <div className="cs-mini-progress-fill" style={{ width: `${(playProgress * 100).toFixed(1)}%` }} />
                </div>
                <span className="cs-mini-progress-thumb" style={{ left: `${(playProgress * 100).toFixed(1)}%` }} />
              </div>
              <span className="cs-mini-timecode">{formatDuration(duration)}</span>
            </div>
          </div>

          <div className="cs-dock-right">
            <button type="button" className={`cs-icon-btn ${muted ? 'active' : ''}`} title={muted ? ui("取消静音") : ui("静音")} onClick={() => setMuted(m => !m)}>
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <button
              type="button"
              className="cs-icon-btn"
              title={ui("定位到 3D 照片墙中的该卡片")}
              onClick={() => {
                locate(dockAsset)
              }}
            >
              <Crosshair size={15} />
            </button>
            <button type="button" className="cs-icon-btn" title={ui("关闭播放栏")} onClick={stopAndCloseDock}>
              <X size={15} />
            </button>
          </div>
        </>
      )}
    </div>
  )
}
