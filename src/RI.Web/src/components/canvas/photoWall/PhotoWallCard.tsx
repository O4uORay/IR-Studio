import { memo, useState, type RefObject } from 'react'
import { Heart, Maximize2, Pause, Play, SkipBack, SkipForward, Sparkles } from 'lucide-react'
import type { Asset, CardSizeOverride } from '../../../types'
import { tr as ui, useInterfaceLanguage } from '../../../utils/uiLanguage.ts'
import { formatDuration } from '../../../utils/colorAndMedia'
import { clamp } from '../../../utils/photoWall/config.ts'
import type { WallNode } from '../../../utils/photoWall/assetPool.ts'
import { playable, useWallTime, type WallPlayer } from '../../../utils/photoWall/useWallPlayer.ts'
import { wallTrack, type WallAudio, type WallCovers } from '../../../utils/photoWall/track.ts'
import { WallThumbnail, alpha, fallbackIcon } from './wallMedia'
import { WallStill } from './WallStill'
import type { WallFrames } from './wallFrames'
import { wallControlSpace, wallDimensions, type useWallResize } from './useWallResize'

export type CardCommands = {
  focusCard: (asset:Asset,element?:HTMLElement)=>void
  activate: (asset:Asset,element:HTMLElement)=>void
  togglePlayAsset: WallPlayer['togglePlayAsset']
  skipMedia: (step:-1|1,from:string)=>void
  onToggleFavorite: (asset:Asset)=>void
  handleWallResizeDown: ReturnType<typeof useWallResize>['handleWallResizeDown']
}

type Props = {
  node:WallNode
  bank:WallFrames
  roaming:boolean
  activeSpot?:Asset
  player?:WallPlayer
  cardElsRef:RefObject<Map<string,HTMLElement>>
  audioMetadata:WallAudio
  audioCovers:WallCovers
  allowHover:boolean
  saved?:CardSizeOverride
  liveWallResize:ReturnType<typeof useWallResize>['liveWallResize']
  dimensions?:{w:number;h:number}
  blocked:boolean
  resizable:boolean
  commands:CardCommands
}

export const PhotoWallCard=memo(function PhotoWallCard({
  node,bank,roaming,activeSpot,player,cardElsRef,audioMetadata,audioCovers,allowHover,saved,
  liveWallResize,dimensions,blocked,resizable,commands
}:Props) {
  useInterfaceLanguage()
  const {focusCard,activate,togglePlayAsset,skipMedia,onToggleFavorite,handleWallResizeDown}=commands
  const {duration,playProgress}=useWallTime(player)
  const [scrubState,setScrubState]=useState<{path:string;ratio:number}|null>(null)
  const { asset } = node
  const isMedia = playable(asset)
  const isCardPlaying = player?.isPlaying===true
  const isCardActiveMedia = !!player
  const isScrubbing = scrubState?.path === asset.path
  const scrubRatio = isScrubbing ? scrubState.ratio : 0
  const isWallResizing = liveWallResize?.assetId === asset.id
  const cardDims = isWallResizing ? liveWallResize : wallDimensions(node,saved)
  const projection=node.qualityScale*node.raster
  // Snap the native layout to whole CSS pixels. In particular a
  // centred, unrotated card should never straddle two raster texels.
  const rasterWidth=2*Math.round(cardDims.w*node.raster/2)
  const rasterHeight=2*Math.round(cardDims.h*node.raster/2)
  const placeholder=asset.kind==='video'?fallbackIcon.video:asset.kind==='audio'?fallbackIcon.audio:fallbackIcon.image
  const focused=activeSpot?.path===asset.path
  const track=isMedia?wallTrack(asset,audioMetadata,audioCovers):undefined
  const cover=track?track.cover:asset.thumbUrl
  const unit=Math.min(1.32,cardDims.w/146,cardDims.h/174)*node.raster
  const playerStyle=isMedia?{
    '--pw-hue': (asset.id*137.508)%360,
    '--pw-title-size': Math.max(9,13*unit)+'px',
    '--pw-detail-size': Math.max(8,10.5*unit)+'px',
    '--pw-icon-size': Math.max(10,14*unit)+'px',
    '--pw-play-size': Math.max(16,26*unit)+'px',
  }:{}
  return (
    <div
      ref={el=>{
        if(el)cardElsRef.current.set(node.slotKey,el)
        else cardElsRef.current.delete(node.slotKey)
      }}
      data-slot-key={node.slotKey} data-wall-raster={node.raster} data-asset-id={asset.id} data-media-kind={asset.kind}
      role="button" tabIndex={activeSpot ? -1 : 0}
      aria-label={ui("查看特写")}
      className={`ir-pw-card cs-wall-card ${isMedia?'has-media-controls':''} ${isCardPlaying?'is-playing':''} ${isScrubbing?'scrubbing':''} ${isWallResizing?'resizing-live':''} ${activeSpot?(focused?'ir-pw-card--focus-origin':'ir-pw-card--receded'):''}`}
      style={{...playerStyle,width:rasterWidth,height:rasterHeight,marginLeft:-rasterWidth/2,marginTop:-rasterHeight/2}}
      onMouseLeave={()=>{if(isScrubbing)setScrubState(null)}}
      onKeyDown={e=>{
        if(e.target!==e.currentTarget||e.repeat)return
        if(e.key==='Enter'||e.key===' '){
          e.preventDefault();e.stopPropagation()
          if(e.key===' '&&isMedia)togglePlayAsset(asset)
          else focusCard(asset,e.currentTarget)
        }
      }}
      onClick={e=>{if(e.detail===0&&!blocked&&e.target===e.currentTarget)activate(asset,e.currentTarget)}}
    >
      <div className="ir-pw-card-tilt">
      <div className="ir-pw-card-media cs-wall-card-media">
        <div className={`ir-pw-media ${alpha(asset)?'ir-pw-media--alpha':''}`}>
          {isCardActiveMedia&&asset.kind==='video'&&!focused
            ? <div ref={player.inline} className="ir-pw-video-host"/>
            : cover && asset.kind==='image' && asset.extension.toLowerCase()!=='.gif'
            ? <WallStill key={asset.id} bank={bank} roaming={roaming} asset={asset} baseUrl={cover}
                cardWidth={cardDims.w*projection} cardHeight={cardDims.h*projection}
                mediaDims={dimensions} fitMode="cover" preferSharp={node.focusWeight>.6}
                useBasePreview={node.distant && !alpha(asset)} preserveAlpha/>
            : cover ? <WallThumbnail key={asset.id} asset={asset}
                baseUrl={cover} cardWidth={cardDims.w*projection}
                cardHeight={(cardDims.h-wallControlSpace(asset))*projection}
                mediaDims={dimensions} fitMode="cover" preferSharp={node.focusWeight>.6}
                useBasePreview={node.distant && !alpha(asset)} preserveAlpha fallback={placeholder}/>
            : placeholder}
        </div>
        <div className="ir-pw-shade"/>
        {!node.distant && <div className="ir-pw-rim"/>}
        {allowHover && <div className="ir-pw-card-glare"/>}
        {asset.kind === 'audio' && isCardPlaying && !isScrubbing && (
          <div className="cs-eq-bars" aria-hidden="true"><i /><i /><i /><i /></div>
        )}

        {/* Dedicated clickable bottom seek & play hot zone inside 3D PhotoWall media cards (never jumps away) */}
        {isMedia && (
          <div
            className={`cs-wall-scrub-zone ${isScrubbing ? 'active' : ''}`}
            onPointerDown={e => e.stopPropagation()}
            onMouseMove={e => {
              e.stopPropagation()
              const r = e.currentTarget.getBoundingClientRect()
              if (r.width > 0) {
                setScrubState({ path: asset.path, ratio: clamp((e.clientX - r.left) / r.width, 0, 1) })
              }
            }}
            onMouseLeave={() => { if (scrubState?.path === asset.path) setScrubState(null) }}
            onClick={e => {
              e.stopPropagation()
              const r = e.currentTarget.getBoundingClientRect()
              const ratio = r.width > 0 ? clamp((e.clientX - r.left) / r.width, 0, 1) : 0
              togglePlayAsset(asset, ratio)
            }}
          >
            {isScrubbing && (
              <span className="cs-scrub-timecode" style={{ left: `${clamp(scrubRatio * 100, 18, 82).toFixed(1)}%` }}>
                {isCardActiveMedia && duration > 0
                  ? `${formatDuration(scrubRatio * duration)} / ${formatDuration(duration)}`
                  : `${Math.round(scrubRatio * 100)}%`}
              </span>
            )}
            <div className="cs-video-scrub-track">
              <div
                className="cs-video-scrub-fill"
                style={{ width: `${((isScrubbing ? scrubRatio : (isCardActiveMedia ? playProgress : 0)) * 100).toFixed(1)}%` }}
              />
            </div>
          </div>
        )}

        {isMedia && <button type="button" className="ir-pw-focus-media-button" title={ui("查看特写")}
           onClick={e=>{e.stopPropagation();focusCard(asset,cardElsRef.current.get(node.slotKey))}}>
          <Maximize2 size={12}/>
        </button>}
        {asset.hasAi && (
          <span className="cs-badge ai" style={{ position: 'absolute', top: 6, left: 6 }}>
            <Sparkles size={10} />AI
          </span>
        )}
        {asset.favorite && !isMedia && (
          <span style={{ position: 'absolute', top: 6, right: 6, color: 'var(--semantic-favorite)' }}>
            <Heart size={13} fill="currentColor" />
          </span>
        )}
      </div>

      {track && <>
        <div className="ir-pw-track-label">
          <strong className="ir-pw-track-name">{track.title}</strong>
          <span className="ir-pw-track-artist">{track.artist}</span>
        </div>
        <div className="cs-wall-card-controls" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
          <button type="button" className="cs-wall-ctrl-btn" data-wall-prev aria-label={ui("上一项音视频")} onClick={() => skipMedia(-1, asset.path)}>
            <SkipBack size={12} />
          </button>
          <button
            type="button"
            aria-label={isCardPlaying ? ui('暂停') : ui('播放')}
            className={`cs-wall-ctrl-btn ir-pw-play ${isCardPlaying ? 'play-active' : ''}`}
            onClick={() => togglePlayAsset(asset)}
          >
            {isCardPlaying ? <Pause size={12} /> : <Play size={12} style={{ marginLeft: 1 }} />}
          </button>
          <button type="button" className="cs-wall-ctrl-btn" data-wall-next aria-label={ui("下一项音视频")} onClick={() => skipMedia(1, asset.path)}>
            <SkipForward size={12} />
          </button>
          <button
            type="button"
            className={`cs-wall-ctrl-btn ${asset.favorite ? 'fav-on' : ''}`}
            data-wall-fav aria-pressed={asset.favorite} aria-label={asset.favorite ? ui("取消收藏") : ui("收藏")}
            onClick={() => onToggleFavorite(asset)}
          >
            <Heart size={12} fill={asset.favorite ? 'currentColor' : 'none'} />
          </button>
        </div>
      </>}

      {resizable && (['right','bottom','corner'] as const).map(mode=>(
          <div key={mode} className={`cs-wall-resize-handle ${mode}`} data-wall-resize={mode}
            onMouseDown={e=>{e.stopPropagation();e.preventDefault()}}
            onPointerDown={e=>handleWallResizeDown(e,asset,cardDims,mode)}/>
        ))}
      </div>
    </div>
  )

})
