import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ChevronLeft, ChevronRight, FileImage, FolderOpen, Heart, Image as ImageIcon,
         Maximize2, PanelRight, Pause, PencilLine, Play, Sparkles, X } from 'lucide-react'
import type { Asset } from '../../../types'
import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useBackdropDismissal } from '../../../hooks/useBackdropDismissal'
import { useMediaSurfaceClick } from '../../../hooks/useMediaSurfaceClick'
import { formatBytes } from '../../../utils/formatBytes'
import { formatDuration, toRawMediaUrl } from '../../../utils/colorAndMedia'
import { wallAspect, type MediaDims, type Viewport } from '../../../utils/photoWall/assetPool.ts'
import { computeFocusStageSize } from '../../../utils/photoWall/projection.ts'
import { playable, useWallTime, type WallPlayer } from '../../../utils/photoWall/useWallPlayer.ts'
import { alpha, fallbackIcon } from './wallMedia'
import { useDetailImage } from './useDetailImage'

type Props = {
  activeSpot?:Asset
  canStep:boolean
  stepFocus:(step:number)=>void
  close:()=>void
  player:WallPlayer
  focusArt?:string
  origin:RefObject<DOMRect|null>
  reduced:boolean
  viewport:Viewport
  mediaDims:MediaDims
  onToggleFavorite: (asset: Asset) => void
  onInspectAsset: (asset: Asset) => void
  onOpenViewer: (asset: Asset, origin?: DOMRect) => void
  blocked: boolean
  onOpenPrism: (asset: Asset) => void
  canOpenPrism: (asset: Asset) => boolean
  onRevealAsset: (asset: Asset) => void
  onSetBackground: (asset: Asset) => void
}

export function PhotoWallLightbox({activeSpot,canStep,stepFocus,close,player,focusArt,origin,reduced,viewport,mediaDims,
  onToggleFavorite,onInspectAsset,onOpenViewer,onRevealAsset,onSetBackground,blocked,onOpenPrism,canOpenPrism}:Props) {
  const {playingPath,isPlaying,togglePlayAsset,progressHandlers}=player
  const {currentTime,duration,playProgress}=useWallTime(activeSpot && playingPath===activeSpot.path?player:undefined)
  const [intrinsic,setIntrinsic]=useState<{path:string,ratio:number}|null>(null)
  const spotRef=useRef<HTMLDivElement>(null)
  const spotlightBackdrop=useBackdropDismissal(close)
  const original=activeSpot?.kind==='image'?toRawMediaUrl(activeSpot.thumbUrl):undefined
  const mediaRef=useDetailImage(original,reduced,blocked)
  useLayoutEffect(()=>{
    if(blocked)return
    if(activeSpot && !spotRef.current?.contains(document.activeElement)){
      spotRef.current?.focus({preventScroll:true})
    }
  },[activeSpot?.id,blocked])
  const surface=useMediaSurfaceClick<HTMLDivElement>(activeSpot?.path,()=>{
    if(activeSpot)togglePlayAsset(activeSpot)
  })
  const {cancel:cancelSpotlightClick,...spotlightClick}=surface

  useLayoutEffect(()=>{
    const el=spotRef.current,from=origin.current
    if(!el||!from||reduced)return
    const target=el.getBoundingClientRect()
    const offsetX=from.x+from.width/2-target.x-target.width/2
    const offsetY=from.y+from.height/2-target.y-target.height/2
    const scale=Math.max(.15,Math.min(from.width/target.width,from.height/target.height))
    const animation=el.animate([
      {transform:`translate3d(${offsetX}px,${offsetY}px,0) scale(${scale})`,opacity:0.45},
      {transform:'none',opacity:1}
    ],{duration:320,easing:'cubic-bezier(.22,1,.36,1)'})
    return ()=>animation.cancel()
  },[origin,activeSpot?.path,reduced])
  const focusSize=activeSpot?computeFocusStageSize(
    intrinsic?.path===activeSpot.path ? intrinsic.ratio : wallAspect(activeSpot,mediaDims),
    viewport.w,viewport.h,playable(activeSpot)):null

  return (
    <div
      className={`cs-wall-spotlight-shade ${activeSpot ? 'open' : ''}`}
      aria-hidden={!activeSpot}
      {...spotlightBackdrop}
    >
      {activeSpot && canStep && <>
        <button type="button" className="ir-pw-focus-nav ir-pw-focus-nav--prev" aria-label={ui('上一张')} onClick={e=>{e.stopPropagation();stepFocus(-1)}}><ChevronLeft size={18}/></button>
        <button type="button" className="ir-pw-focus-nav ir-pw-focus-nav--next" aria-label={ui('下一张')} onClick={e=>{e.stopPropagation();stepFocus(1)}}><ChevronRight size={18}/></button>
      </>}
      {activeSpot && focusSize && (
        <div ref={spotRef} tabIndex={-1} className="cs-wall-spotlight-card" onClick={e => e.stopPropagation()}
          style={{width:focusSize.width}}>
          <div ref={mediaRef} className={`cs-wall-spotlight-media ${alpha(activeSpot)?'ir-pw-media--alpha':''}`}
              style={{width:focusSize.width,height:focusSize.height}}>
            {activeSpot.kind === 'video' ? (
              <div className="ir-pw-video-host" ref={playingPath===activeSpot.path?player.spotlight:undefined}
                   {...spotlightClick} onDoubleClick={e=>{e.stopPropagation();cancelSpotlightClick()}}>
                {playingPath!==activeSpot.path && <img src={activeSpot.thumbUrl} alt={activeSpot.name} draggable={false} />}
              </div>
            ) : activeSpot.kind==='audio' ? (
              focusArt?<img src={focusArt} alt={activeSpot.name} decoding="async"/>:fallbackIcon.audio
            ) : original ? (
              <img data-wall-original key={original} src={original}
                alt={activeSpot.name} decoding="async" onLoad={({currentTarget:img})=>{
                  if(img.naturalHeight)setIntrinsic({path:activeSpot.path,ratio:img.naturalWidth/img.naturalHeight})
                }}/>
            ) : <FileImage size={42} />}
            {activeSpot.kind === 'audio' && playingPath === activeSpot.path && (
              <div className="cs-spot-audio-progress" style={{ width: `${(playProgress * 100).toFixed(1)}%` }} />
            )}
            {activeSpot.hasAi && (
              <span className="cs-badge ai" style={{ position: 'absolute', top: 10, left: 10 }}>
                <Sparkles size={11} />{ui("AI 生成参数")}
              </span>
            )}
            <button
              className="cs-icon-btn"
              style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(14,13,12,0.72)', color: '#F2EEE8' }}
              title={ui("退出特写 (Esc)")}
              onClick={() => close()}
            >
              <X size={15} />
            </button>
          </div>

          {(activeSpot.kind === 'audio' || activeSpot.kind === 'video') && (
            <div className="cs-mini-player">
              <button
                type="button"
                className="cs-mini-play-btn"
                title={playingPath === activeSpot.path && isPlaying ? ui("暂停") : ui("播放")}
                onClick={() => {
                  togglePlayAsset(activeSpot)
                }}
              >
                {playingPath === activeSpot.path && isPlaying ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
              </button>
              <div
                className="cs-mini-progress-track"
                {...progressHandlers(activeSpot)}
              >
                <div className="cs-mini-progress-rail">
                  <div className="cs-mini-progress-fill" style={{ width: `${(playingPath === activeSpot.path ? playProgress * 100 : 0).toFixed(1)}%` }} />
                </div>
                <span className="cs-mini-progress-thumb" style={{ left: `${(playingPath === activeSpot.path ? playProgress * 100 : 0).toFixed(1)}%` }} />
              </div>
              <span className="cs-mini-timecode">
                {playingPath === activeSpot.path ? `${formatDuration(currentTime)} / ${formatDuration(duration)}` : formatBytes(activeSpot.sizeBytes)}
              </span>
            </div>
          )}

          <div className="ir-pw-focus-bar">
            <div className="cs-wall-spotlight-meta">
              <strong title={activeSpot.name}>{activeSpot.name}</strong>
              <span>{activeSpot.width && activeSpot.height ? `${activeSpot.width} × ${activeSpot.height} · ` : ''}{formatBytes(activeSpot.sizeBytes)}</span>
            </div>
            <div className="cs-wall-spotlight-actions">
              <button type="button" aria-pressed={activeSpot.favorite} title={activeSpot.favorite ? ui("取消收藏") : ui("收藏")}
                onClick={()=>onToggleFavorite(activeSpot)}>
                <Heart fill={activeSpot.favorite?'currentColor':'none'}/>
              </button>
              <button type="button" title={ui("查看详情 / 参数")} onClick={()=>{onInspectAsset(activeSpot);close()}}>
                <PanelRight/>
              </button>
              {activeSpot.kind==='image' && canOpenPrism(activeSpot) && (
                <button type="button" data-wall-edit title={ui("编辑（IR Prism）")} aria-label={ui("编辑（IR Prism）")}
                  onClick={()=>{if(!blocked&&canOpenPrism(activeSpot))onOpenPrism(activeSpot)}}>
                  <PencilLine/>
                </button>
              )}
              {activeSpot.kind==='image' && <button type="button" title={ui("全屏灯箱")} onClick={()=>{onOpenViewer(activeSpot);close()}}>
                <Maximize2/>
              </button>}
              <button type="button" title={ui("定位文件")} onClick={()=>onRevealAsset(activeSpot)}><FolderOpen/></button>
              {activeSpot.kind==='image' && <button type="button" title={ui("设为背景图")} onClick={()=>onSetBackground(activeSpot)}>
                <ImageIcon/>
              </button>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
