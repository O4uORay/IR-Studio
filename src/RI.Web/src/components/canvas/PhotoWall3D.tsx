import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import type { Section } from '../../App'
import type { Asset, CardSizeOverride, FolderNode } from '../../types'
import { WallEffectsDrawer } from './WallEffectsDrawer'
import { PhotoWallControlIsland } from './photoWall/PhotoWallControlIsland'
import { PhotoWallCard, type CardCommands } from './photoWall/PhotoWallCard'
import { PhotoWallLightbox } from './photoWall/PhotoWallLightbox'
import { WallMediaDock } from './photoWall/WallMediaDock'
import { createWallPreviewBank } from './photoWall/WallStill'
import { useWallResize } from './photoWall/useWallResize'
import { wallLookahead } from '../../utils/photoWall/assetPool.ts'
import { normalizeWallEffects, type WallEffects } from '../../utils/photoWall/effects.ts'
import { DEFAULT_CONFIG } from '../../utils/photoWall/config.ts'
import { createImageTapGate } from '../../utils/photoWall/detail.ts'
import { useWallCamera } from '../../utils/photoWall/useWallCamera.ts'
import { useWallScrim, type WallBackground } from '../../utils/photoWall/useWallScrim.ts'
import { playable, useWallPlayer } from '../../utils/photoWall/useWallPlayer.ts'
import { wallTrack, type WallAudio, type WallCovers } from '../../utils/photoWall/track.ts'
import '../../styles/photowall.css'

const emptySizes = {}

// One stable set of commands per wall. A card reads the latest committed
// actions without resubscribing to every render of the parent.
function useCardCommands(commands:CardCommands):CardCommands{
  const current=useRef(commands)
  useLayoutEffect(()=>{current.current=commands})
  return useMemo<CardCommands>(()=>({
    focusCard:(...args)=>current.current.focusCard(...args),
    activate:(...args)=>current.current.activate(...args),
    togglePlayAsset:(...args)=>current.current.togglePlayAsset(...args),
    skipMedia:(...args)=>current.current.skipMedia(...args),
    onToggleFavorite:(...args)=>current.current.onToggleFavorite(...args),
    handleWallResizeDown:(...args)=>current.current.handleWallResizeDown(...args),
  }),[])
}

export function PhotoWall3D({
  assets,
  breadcrumb,
  sections,
  folders,
  activeSection,
  activeFolderId,
  cardSizes = emptySizes,
  mediaDims = emptySizes,
  audioMetadata = emptySizes,
  audioCovers = emptySizes,
  requestMetadata,
  onContext,
  blocked = false,
  viewerActive = false,
  motionOff = false,
  background = {dark:false},
  wallEffects, onWallEffectsChange,
  wallControlsExpanded=false, onWallControlsExpandedChange,
  onUpdateCardSize,
  onSelectSection,
  onSelectFolder,
  onExitWall,
  onToggleFavorite,
  onInspectAsset,
  onOpenViewer,
  onOpenPrism,
  canOpenPrism,
  onRevealAsset,
  onSetBackground
}: {
  assets: Asset[]
  audioMetadata?: WallAudio
  audioCovers?: WallCovers
  requestMetadata?: (ids:number[])=>void
  background?: WallBackground
  wallControlsExpanded?:boolean
  onWallControlsExpandedChange?:(expanded:boolean)=>void
  wallEffects?:Partial<WallEffects>
  onWallEffectsChange?:(value:WallEffects)=>void
  motionOff?: boolean
  blocked?: boolean
  viewerActive?: boolean
  onContext?: (x:number, y:number, asset:Asset) => void
  breadcrumb: string
  sections: readonly { key: Section; label: string }[]
  folders: FolderNode[]
  activeSection: Section
  activeFolderId?: number
  cardSizes?: Record<string, CardSizeOverride>
  mediaDims?: Record<string, { w: number; h: number }>
  onUpdateCardSize?: (assetId: number, patch: CardSizeOverride | null) => void
  onSelectSection: (s: Section) => void
  onSelectFolder: (id: number) => void
  onExitWall: () => void
  onToggleFavorite: (asset: Asset) => void
  onInspectAsset: (asset: Asset) => void
  onOpenViewer: (asset: Asset, origin?: DOMRect) => void
  onOpenPrism: (asset: Asset) => void
  canOpenPrism: (asset: Asset) => boolean
  onRevealAsset: (asset: Asset) => void
  onSetBackground: (asset: Asset) => void
}) {
  useUiLocale()

  const [effectsOpen,setEffectsOpen]=useState(false)
  const effects=useMemo(()=>normalizeWallEffects(wallEffects),[wallEffects])
  const changeEffects=(next:WallEffects)=>onWallEffectsChange?.(normalizeWallEffects(next))

  const [bank]=useState(createWallPreviewBank)
  const [spotlightPath,setSpotlightPath]=useState<string|null>(null)
  const player=useWallPlayer(assets,spotlightPath)
  const {playingPath,togglePlayAsset}=player
  const activeSpot=useMemo(()=>spotlightPath?assets.find(a=>a.path===spotlightPath):undefined,[assets,spotlightPath])
  const focusArt=activeSpot?.kind==='audio' ? wallTrack(activeSpot,audioMetadata,audioCovers).cover : undefined
  const rootRef=useRef<HTMLDivElement>(null)
  const scrim=useWallScrim(background,rootRef,effects.wallBlur,effects.stageDimStrength)
  const [imageTap]=useState(()=>createImageTapGate((run,ms)=>{
    const token=window.setTimeout(run,ms)
    return ()=>window.clearTimeout(token)
  }))
  const returnCard=useRef<HTMLElement|null>(null)
  const pending=useRef<{id:number;timer:number}|null>(null)
  const cancelTap=(mediaOnly=false)=>{
    if(!mediaOnly)imageTap.cancel()
    if(pending.current)window.clearTimeout(pending.current.timer)
    pending.current=null
  }
  const camera=useWallCamera({
    root:rootRef,assets,dims:mediaDims,focused:activeSpot,view:activeSection+':'+activeFolderId,
    motionOff,blocked,viewerActive,onContext,cancelTap,effects,effectsOpen,onPress:imageTap.press,
    onDismiss:()=>{
      cancelTap()
      if(effectsOpen)setEffectsOpen(false)
      else if(activeSpot)setSpotlightPath(null)
      else if(wallControlsExpanded)onWallControlsExpandedChange?.(false)
      else onExitWall()
    },
    onStep:stepFocus,onActivate:activate,
  })
  const {pool:visiblePool,elements:cardElsRef,locate,viewport}=camera

  useLayoutEffect(()=>()=>bank.clear(),[bank,activeSection,activeFolderId])
  useLayoutEffect(()=>{
    if(viewerActive||activeSpot){bank.prepare([]);return}
    const motion=camera.engine.current?.getSnapshot()
    const next=wallLookahead(visiblePool,assets,motion?.vx??0,motion?.vy??0)
    bank.prepare(next.flatMap(a=>a.thumbUrl && /[?&]thumb=420(?:&|$)/.test(a.thumbUrl) ? [a.thumbUrl] : []))
  },[bank,visiblePool,assets,camera.engine,viewerActive,!!activeSpot])

  const audioIds = useMemo(()=>visiblePool.filter(n=>n.asset.kind==='audio').map(n=>n.asset.id).join(','),[visiblePool])
  useEffect(()=>{
    if(!audioIds||!requestMetadata||activeSpot||viewerActive)return
    // Only request tags for the current pool, not all audio in the library.
    const timer=window.setTimeout(()=>requestMetadata(audioIds.split(',').map(Number)),110)
    return ()=>window.clearTimeout(timer)
  },[audioIds,requestMetadata,viewerActive,!!activeSpot])

  function focusCard(asset:Asset,el?:HTMLElement){
    if(el)returnCard.current=el
    cancelTap()
    setEffectsOpen(false)
    camera.origin.current=el?.getBoundingClientRect()??null
    setSpotlightPath(asset.path)
  }
  function activate(asset:Asset,el:HTMLElement,event?:PointerEvent){
    if(asset.kind==='image'&&event){
      cancelTap(true)
      imageTap.activate(asset.id,()=>{
        if(el.isConnected&&el.dataset.assetId===String(asset.id))focusCard(asset,el)
      },()=>onOpenViewer(asset,el.getBoundingClientRect()))
      return
    }
    if(!playable(asset)||pending.current?.id===asset.id){
      focusCard(asset,el)
      return
    }
    cancelTap()
    pending.current={id:asset.id,timer:window.setTimeout(()=>{
      pending.current=null
      togglePlayAsset(asset)
    },DEFAULT_CONFIG.doubleClickWindowMs)}
  }
  function stepFocus(delta:number){
    if(!activeSpot||assets.length<2)return
    const index=assets.indexOf(activeSpot)
    const next=assets[(index+delta+assets.length)%assets.length]
    locate(next,true)
    focusCard(next)
  }
  function skipMedia(delta:-1|1,fromPath?:string){
    cancelTap()
    const index=assets.findIndex(a=>a.path===(fromPath??playingPath??spotlightPath))
    for(let i=1;i<=assets.length;i++){
      const target=assets[(index+delta*i+assets.length)%assets.length]
      if(!playable(target))continue
      if(playingPath===target.path)togglePlayAsset(target,0)
      else togglePlayAsset(target)
      locate(target,!!activeSpot)
      if(activeSpot)focusCard(target)
      return
    }
  }


  useEffect(()=>()=>cancelTap(),[assets,activeSection,activeFolderId])
  useLayoutEffect(()=>{
    if(activeSpot)return
    if(spotlightPath)setSpotlightPath(null)
    const card=returnCard.current
    returnCard.current=null
    if(!blocked&&card?.isConnected&&document.activeElement===document.body)card.focus({preventScroll:true})
  },[spotlightPath,activeSpot,blocked])

  const {liveWallResize,handleWallResizeDown}=useWallResize(onUpdateCardSize,()=>{
    camera.clearTilt()
    camera.engine.current?.pauseForHidden()
    cancelTap()
  })
  const commands=useCardCommands({focusCard,activate,togglePlayAsset,skipMedia,onToggleFavorite,handleWallResizeDown})

  return (
    <div ref={rootRef} className={`cs-wall-root ir-pw-root ${activeSpot?'ir-pw-root--focused':''}`}
      style={scrim} data-reduced-motion={camera.reduced} data-focused={!!activeSpot}
      aria-label={ui("3D 照片墙")}>
      <div className="ir-pw-scrim-vignette" aria-hidden="true"/>
      <div ref={player.parking} hidden/>
      <PhotoWallControlIsland expanded={wallControlsExpanded} onExpandedChange={onWallControlsExpandedChange}
        breadcrumb={breadcrumb} count={assets.length} sections={sections} folders={folders}
        activeSection={activeSection} activeFolderId={activeFolderId} onSelectSection={onSelectSection}
        onSelectFolder={onSelectFolder} blurred={effects.wallBlur}
        onBlurChange={wallBlur=>changeEffects({...effects,wallBlur})} effectsOpen={effectsOpen}
        onToggleEffects={()=>setEffectsOpen(v=>!v)} onResetView={()=>camera.engine.current?.resetCamera()}
        onExitWall={onExitWall} focused={!!activeSpot}/>
      <WallEffectsDrawer open={effectsOpen} value={effects} onChange={changeEffects} onClose={()=>setEffectsOpen(false)}/>

      {/* 3D Virtual Pool Stage */}
      <div className="ir-pw-stage" inert={!!activeSpot}><div className="ir-pw-world">

        {visiblePool.map(node=>(
          <PhotoWallCard key={node.poolId} node={node} bank={bank} roaming={camera.roaming}
            player={playingPath===node.asset.path?player:undefined} activeSpot={activeSpot}
            cardElsRef={cardElsRef} commands={commands} blocked={blocked} allowHover={effects.enableHoverTilt}
            audioMetadata={audioMetadata} audioCovers={audioCovers} dimensions={mediaDims[node.asset.id]}
            saved={cardSizes[node.asset.id]} resizable={!!onUpdateCardSize}
            liveWallResize={liveWallResize?.assetId===node.asset.id?liveWallResize:null}/>
        ))}
      </div></div>

      <WallMediaDock player={player} audioMetadata={audioMetadata} audioCovers={audioCovers}
        onToggleFavorite={onToggleFavorite} skipMedia={skipMedia} locate={locate}/>
      <PhotoWallLightbox activeSpot={activeSpot} canStep={assets.length>1} stepFocus={stepFocus}
        blocked={blocked} onOpenPrism={onOpenPrism} canOpenPrism={canOpenPrism}
        close={()=>setSpotlightPath(null)} player={player} focusArt={focusArt} origin={camera.origin}
        reduced={camera.reduced} viewport={viewport} mediaDims={mediaDims} onToggleFavorite={onToggleFavorite}
        onInspectAsset={onInspectAsset} onOpenViewer={onOpenViewer} onRevealAsset={onRevealAsset}
        onSetBackground={onSetBackground}/>
    </div>
  )
}
