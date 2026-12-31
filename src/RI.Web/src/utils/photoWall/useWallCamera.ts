import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Asset } from '../../types.ts'
import type { WallEffects } from './effects.ts'
import { surfaceAwake } from '../surfaceActivity.ts'
import { DEFAULT_CONFIG, clamp } from './config.ts'
import { buildWallFrame, reuseCardSlots, wallSlot, type MediaDims, type WallItem, type WallNode } from './assetPool.ts'
import { createPhotoWallPhysics, type PhotoWallPhysics, type PhysicsSnapshot } from './physics.ts'
import { computeLayoutMetrics } from './projection.ts'

type Host = {
  root: RefObject<HTMLDivElement | null>
  assets: Asset[]
  dims: MediaDims
  view: string
  focused?: Asset | null
  motionOff: boolean
  effects:WallEffects
  effectsOpen:boolean
  blocked: boolean
  viewerActive: boolean
  onPress: (id?: number) => void
  onDismiss: () => void
  onStep: (by:number) => void
  onActivate: (asset:Asset, card:HTMLElement, event:PointerEvent) => void
  onContext?: (x:number, y:number, asset:Asset) => void
  cancelTap: (mediaOnly?:boolean) => void
}
const initial = {camX:0,camY:0,cameraZoom:1,cameraPitch:0,cameraYaw:0,tiltX:0,tiltY:0}

function paint(el: HTMLElement, item: WallItem, center: boolean, focus?: Asset | null) {
  const { x,y,z,rotateY,rotateX,rotateZ,scale,shade,zIndex } = item
  const behind = !!focus && focus.path !== item.asset.path
  // React can commit the new backing resolution one frame after projection.
  // Use the actual committed layout until the layout effect repaints it.
  const mountedRaster=Number(el.dataset.wallRaster)||item.raster
  const localScale=Math.min(1,scale*item.raster/mountedRaster)
  el.style.transform = `translate3d(${x}px,${y}px,${behind ? z-240 : z}px) rotateY(${rotateY}deg) rotateX(${rotateX}deg) rotateZ(${rotateZ}deg) scale(${behind ? localScale*.84 : localScale})`
  el.style.zIndex = String(zIndex)
  // Updating an inherited CSS variable on the entire card invalidates
  // every child, including all four transport icons. Shade one plane.
  if(el.dataset.wallShade!==String(shade)){
    el.dataset.wallShade=String(shade)
    el.querySelector<HTMLElement>('.ir-pw-shade')?.style.setProperty('--pw-shade',String(shade))
  }
  if(el.dataset.wallZ!==String(z))el.dataset.wallZ=String(z)
  const hero = String(item.focusWeight>.6 && !focus)
  const centered = String(center && !focus)
  if (el.dataset.hero !== hero) el.dataset.hero=hero
  if (el.dataset.focusedCenter !== centered) el.dataset.focusedCenter=centered
}

// React owns asset bindings. Animation frames update the transform of each
// committed slot directly. A new binding is needed only across a pool edge.
export function useWallCamera(input: Host) {
  const {root,assets,dims,view,focused,motionOff,effects}=input
  const host=useRef(input)
  const engine=useRef<PhotoWallPhysics | null>(null)
  const [viewport,setViewport]=useState(()=>({w:typeof window==='undefined'?1200:window.innerWidth||1200,h:typeof window==='undefined'?760:window.innerHeight||760}))
  const [systemReduced,setReduced]=useState(()=>typeof window!=='undefined'&&!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const columnPitch=useMemo(()=>assets.length && assets.every(asset=>asset.kind==='audio') ? 0.84 : 1,[assets])
  const config=useMemo(()=>({...DEFAULT_CONFIG,...effects,columnPitch,reducedMotion:motionOff||systemReduced}),[columnPitch,motionOff,systemReduced,effects])
  const current=useRef({config,viewport})
  const [roaming,setRoaming]=useState(false)
  const [pool,setPool]=useState(()=>reuseCardSlots([],buildWallFrame(assets,dims,viewport,initial,config)))
  const bindings=useRef(pool)
  const transforms=useRef(new Map<string,WallItem>(pool.map(n=>[n.slotKey,n])))
  const elements=useRef(new Map<string,HTMLElement>())
  const hovered=useRef<HTMLElement|null>(null)
  const origin=useRef<DOMRect | null>(null)
  const cancelMotion=useRef<() => void>(()=>{})

  function clearTilt() {
    const tilt=hovered.current
    if(!tilt)return
    tilt.classList.remove('ir-pw-card-tilt--active')
    for(const prop of ['rx','ry'])tilt.style.removeProperty('--pw-hover-'+prop)
    tilt.style.removeProperty('--pw-glare-opacity')
    hovered.current=null
  }

  useLayoutEffect(()=>{
    host.current=input
    current.current={config,viewport}
  })

  useLayoutEffect(()=>{
    const base=root.current!
    const stage=base.querySelector<HTMLElement>('.ir-pw-stage')!
    const world=base.querySelector<HTMLElement>('.ir-pw-world')!
    const reset=base.querySelector<HTMLButtonElement>('.ir-pw-reset-view-btn')!
    let press:{id:number;right:boolean;el:HTMLElement|null;asset?:Asset;x:number;y:number}|undefined
    let lastRight=Number.NEGATIVE_INFINITY
    const draw=(pose:PhysicsSnapshot)=>{
      if(host.current.viewerActive||host.current.focused||!surfaceAwake())return
      const {assets,dims,focused}=host.current
      const {viewport,config}=current.current
      const frame=buildWallFrame(assets,dims,viewport,pose,config)
      const known=transforms.current
      let changed=frame.length!==known.size
      for(const item of frame) {
        const prev=known.get(item.slotKey)
        if(!prev || prev.asset!==item.asset || prev.width!==item.width || prev.height!==item.height ||
          (prev.focusWeight>.6)!==(item.focusWeight>.6))changed=true
      }
      known.clear()
      for(const item of frame){
        known.set(item.slotKey,item)
        const el=elements.current.get(item.slotKey)
        if(el && el.dataset.assetId===String(item.asset.id))paint(el,item,item===frame[0],focused)
      }
      if(changed || config.reducedMotion){
        const next=reuseCardSlots(bindings.current,frame).sort((a,b)=>a.poolId-b.poolId)
        bindings.current=next
        setPool(next)
      }
      world.style.transform=`rotateX(${pose.cameraPitch}deg) rotateY(${pose.cameraYaw}deg)`
      base.dataset.wallZoom=String(pose.cameraZoom)
      base.dataset.wallYaw=String(pose.cameraYaw)
      base.dataset.wallPitch=String(pose.cameraPitch)
      reset.disabled=!pose.cameraOffset || !!focused
    }
    const engineNow=createPhotoWallPhysics({
      raf:cb=>window.requestAnimationFrame(cb),
      cancelRaf:id=>window.cancelAnimationFrame(id),
      now:()=>performance.now(),
      delay:(cb,ms)=>{
        const timer=window.setTimeout(cb,ms)
        return ()=>window.clearTimeout(timer)
      },
      getConfig:()=>current.current.config,
      getMetrics:()=>{
        const {viewport,config}=current.current
        const metrics=computeLayoutMetrics(viewport.w,viewport.h)
        return {spacingX:metrics.spacingX*config.columnPitch,spacingY:metrics.spacingY}
      },
      onFrame:draw,
      onStateChange:p=>{
        base.dataset.wallAwake=String(p.isRunning)
        setRoaming(p.isRunning || (p.mode!=='idle' && p.mode!=='focused'))
        stage.classList.toggle('ir-pw-stage--dragging',p.mode==='dragging')
        stage.classList.toggle('ir-pw-stage--orbiting',p.isOrbiting)
        if(!p.isRunning && p.mode==='idle' && !host.current.viewerActive && !host.current.focused && surfaceAwake()){
          const frame=[...transforms.current.values()]
          if(frame.length){
            const next=reuseCardSlots(bindings.current,frame).sort((a,b)=>a.poolId-b.poolId)
            bindings.current=next
            setPool(next)
          }
        }
      }
    })
    engine.current=engineNow
    base.dataset.wallAwake='false'
    const media=window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync=()=>setReduced(media.matches)
    media.addEventListener('change',sync)
    const measure=()=>{
      const w=base.clientWidth,h=base.clientHeight
      if(w&&h)setViewport(old=>old.w===w&&old.h===h?old:{w,h})
    }
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(base)
    const findCard=(target:EventTarget|null)=>target instanceof Element?target.closest<HTMLElement>('.ir-pw-card'):null
    const itemFor=(el:HTMLElement|null)=>el?transforms.current.get(el.dataset.slotKey!)?.asset:undefined
    const down=(e:PointerEvent)=>{
      if(press || e.isPrimary===false || host.current.focused || host.current.blocked || (e.button!==0&&e.button!==2))return
      if(e.button===0&&(e.target as Element).closest('button,[data-wall-resize],.cs-wall-scrub-zone,.cs-wall-card-controls'))return
      const el=findCard(e.target)
      clearTilt()
      press={id:e.pointerId,right:e.button===2,el,asset:itemFor(el),x:e.clientX,y:e.clientY}
      try{stage.setPointerCapture(e.pointerId)}catch{ /* synthetic inputs can lack a pointer capture */ }
      if(press.right){host.current.cancelTap();engineNow.beginOrbit(e.clientX,e.clientY)}
      else {host.current.onPress(press.asset?.id);engineNow.beginDrag(e.clientX,e.clientY)}
    }
    const move=(e:PointerEvent)=>{
      if(press){
        if(e.pointerId!==press.id || (press.x===e.clientX&&press.y===e.clientY))return
        host.current.cancelTap(true)
        press.x=e.clientX;press.y=e.clientY
        if(press.right)engineNow.moveOrbit(e.clientX,e.clientY)
        else engineNow.moveDrag(e.clientX,e.clientY)
        return
      }
      if(e.buttons || e.pointerType==='touch' || host.current.blocked || host.current.focused || current.current.config.reducedMotion)return
      const card=findCard(e.target)
      const tilt=card?.querySelector<HTMLElement>('.ir-pw-card-tilt')
      if(tilt!==hovered.current)clearTilt()
      if(!tilt || !current.current.config.enableHoverTilt)return
      const box=tilt.querySelector('.ir-pw-card-media')!.getBoundingClientRect()
      if(!box.width||!box.height)return
      const u=clamp((e.clientX-box.left)*2/box.width-1,-1,1)
      const v=clamp((e.clientY-box.top)*2/box.height-1,-1,1)
      const max=current.current.config.hoverTiltMaxDeg
      hovered.current=tilt
      tilt.classList.add('ir-pw-card-tilt--active')
      tilt.style.setProperty('--pw-hover-rx',(-v*max).toFixed(2)+'deg')
      tilt.style.setProperty('--pw-hover-ry',(u*max).toFixed(2)+'deg')

      tilt.style.setProperty('--pw-glare-x',(50+u*44).toFixed(1)+'%')
      tilt.style.setProperty('--pw-glare-y',(50+v*44).toFixed(1)+'%')
      tilt.style.setProperty('--pw-glare-opacity','1')
    }
    const up=(e:PointerEvent)=>{
      if(!press||press.id!==e.pointerId)return
      move(e)
      const {right,asset,el}=press
      press=undefined
      const moved=right?engineNow.endOrbit().wasOrbit:engineNow.endDrag().wasDrag
      if(moved || host.current.blocked || host.current.focused){host.current.cancelTap();return}
      if(!el && right){
        const time=performance.now()
        if(time-lastRight<=current.current.config.rightDoubleClickWindowMs)engineNow.resetCamera()
        lastRight=time
      }
      if(!asset || !el || itemFor(el)?.id!==asset.id || el.dataset.assetId!==String(asset.id)){
        host.current.cancelTap();return
      }
      if(right)host.current.onContext?.(e.clientX,e.clientY,asset)
      else host.current.onActivate(asset,el,e)
    }
    const abort=()=>{
      if(press&&stage.hasPointerCapture(press.id))stage.releasePointerCapture(press.id)
      press=undefined
      clearTilt()
      host.current.cancelTap()
      engineNow.pauseForHidden()
    }
    cancelMotion.current=abort
    const lost=(e:PointerEvent)=>{if(press?.id===e.pointerId)abort()}
    const hide=()=>{if(!surfaceAwake()||document.hidden||document.documentElement.hasAttribute('data-ir-background'))abort()}
    const wheel=(e:WheelEvent)=>{
      if(host.current.blocked||host.current.focused)return
      e.preventDefault()
      clearTilt()
      host.current.cancelTap()
      const unit=e.deltaMode===1?16:e.deltaMode===2?current.current.viewport.h:1
      if(e.ctrlKey||e.metaKey)engineNow.applyZoomDelta(e.deltaY*unit)
      else engineNow.applyWheel(e.deltaX*unit,e.deltaY*unit,e.shiftKey)
    }
    const key=(e:KeyboardEvent)=>{
      if(document.querySelector('[data-wall-panel]'))return
      if(host.current.effectsOpen && e.key==='Escape' && !host.current.blocked){
        host.current.onDismiss(); e.preventDefault();e.stopImmediatePropagation()
        return
      }
      if(e.defaultPrevented||host.current.blocked||e.altKey||e.metaKey||
        (e.target instanceof Element&&e.target.closest('input,select,textarea,[contenteditable=true]'))||
        document.querySelector('[data-asset-menu],.cs-context-menu,[role=dialog][aria-modal=true]'))return
      const k=e.key
      if(k==='Escape')host.current.onDismiss()
      else if(host.current.focused){
        if(k!=='ArrowLeft'&&k!=='ArrowRight')return
        host.current.onStep(k==='ArrowLeft'?-1:1)
      }else if(k==='+'||k==='='||e.code==='NumpadAdd')engineNow.stepZoom(.12)
      else if(k==='-'||k==='_'||e.code==='NumpadSubtract')engineNow.stepZoom(-.12)
      else if(e.ctrlKey)return
      else if(k==='r'||k==='R')engineNow.resetCamera()
      else if(k==='ArrowRight'||k==='ArrowLeft')engineNow.stepBy(k==='ArrowLeft'?-1:1,0)
      else if(k==='ArrowDown'||k==='ArrowUp')engineNow.stepBy(0,k==='ArrowUp'?-1:1)
      else return
      host.current.cancelTap();clearTilt();e.preventDefault();e.stopImmediatePropagation()
    }
    const context=(e:MouseEvent)=>{
      e.preventDefault()
      // Pointer menus are dispatched from release, including on platforms
      // that generate contextmenu on press. Keep keyboard menus available.
      if(e.button!==2 && !press && !host.current.blocked && !host.current.focused){
        const el=findCard(e.target), a=itemFor(el)
        if(el&&a){ const b=el.getBoundingClientRect();host.current.onContext?.(b.left+b.width/2,b.top+b.height/2,a) }
      }
    }
    const lifecycle=new AbortController()
    const options={signal:lifecycle.signal}
    stage.addEventListener('pointerdown',down,options)
    stage.addEventListener('pointermove',move,options)
    stage.addEventListener('pointerup',up,options)
    stage.addEventListener('pointercancel',lost,options)
    stage.addEventListener('lostpointercapture',lost,options)
    stage.addEventListener('pointerleave',clearTilt,options)
    stage.addEventListener('contextmenu',context,options)
    stage.addEventListener('wheel',wheel,{...options,passive:false})
    window.addEventListener('keydown',key,{...options,capture:true})
    window.addEventListener('blur',abort,options)
    document.addEventListener('visibilitychange',hide,options)
    window.addEventListener('ir-visibility',hide,options)
    return ()=>{
      lifecycle.abort()
      observer.disconnect()
      media.removeEventListener('change',sync)
      clearTilt()
      host.current.cancelTap()
      cancelMotion.current=()=>{}
      engineNow.destroy()
      engine.current=null
    }
  },[root,view])

  useLayoutEffect(()=>{
    const api=engine.current!
    clearTilt()
    const locked=!!focused||input.viewerActive
    if(locked){
      cancelMotion.current()
      if(focused && api.getSnapshot().cameraOffset)api.resetCamera(true)
    }
    api.setLocked(locked)
  },[!!focused,input.viewerActive,view])
  useLayoutEffect(()=>{
    if(!input.viewerActive && (input.blocked || config.reducedMotion))cancelMotion.current()
  },[input.blocked,config.reducedMotion,input.viewerActive])
  useLayoutEffect(()=>{
    clearTilt()
    if(!focused&&!input.viewerActive)engine.current!.renderNow()
  },[viewport,assets,dims,config,view])
  useLayoutEffect(()=>{
    if(input.viewerActive)return
    const center=transforms.current.keys().next().value
    for(const [key,el] of elements.current){
      const item=transforms.current.get(key)
      if(item)paint(el,item,key===center,focused)
    }
  },[pool,focused])
  const locate=(asset:Asset,immediate=false)=>{
    const index=assets.findIndex(a=>a.id===asset.id)
    const api=engine.current
    if(index<0||!api)return
    const pose=api.getSnapshot()
    const slot=wallSlot(index,assets.length,pose.camX,pose.camY)
    api.snapTo(slot.col,slot.row,immediate)
  }
  return {pool,roaming,elements,engine,viewport,origin,locate,clearTilt,reduced:config.reducedMotion}
}
