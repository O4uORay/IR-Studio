import {useLayoutEffect,useRef,useState,useSyncExternalStore,type RefObject} from 'react'
import {ZoomIn,ZoomOut} from 'lucide-react'
import { tr as localLabel, useInterfaceLanguage} from '../../../utils/uiLanguage'
import {position,project,zoomAt,type CutoutView,type XY} from '../../../utils/cutoutCamera'
import './cutout-viewport.css'

function viewportStore(){
  let value:CutoutView=null
  const listeners=new Set<()=>void>()
  function subscribe(listener:()=>void){
    listeners.add(listener)
    return ()=>{listeners.delete(listener)}
  }
  return {subscribe,get:()=>value,set:(view:CutoutView)=>{value=view;listeners.forEach(listener=>listener())}}
}

export type CutoutViewRef=RefObject<ReturnType<typeof viewportStore>|null>
type Stage=RefObject<HTMLDivElement|null>

export function useCutoutViewport(root:Stage,width:number,height:number,viewportRef?:CutoutViewRef){
  const [store]=useState(()=>viewportRef?.current??viewportStore())
  const [box,resize]=useState({width:640,height:420})
  const [maximized,setMaximized]=useState(false)
  const view=useSyncExternalStore(store.subscribe,store.get,store.get)
  const image={width,height}
  const camera=project(image,box,view)
  useLayoutEffect(()=>{
    if(viewportRef)viewportRef.current=store
    const stage=root.current
    if(!stage)return
    const observer=new ResizeObserver(([record])=>{
      const {width,height}=record.contentRect
      if(width>0&&height>0)resize({width,height})
    })
    observer.observe(stage)
    return ()=>observer.disconnect()
  },[store,viewportRef,root])
  function focus(x:number,y:number){
    const bounds=root.current!.getBoundingClientRect()
    return {x:x-bounds.left-bounds.width/2,y:y-bounds.top-bounds.height/2}
  }
  function zoom(value:number,point={x:0,y:0}){store.set(zoomAt(image,box,store.get(),value,point))}
  function step(factor:number,point?:XY){
    zoom(project(image,box,store.get()).scale*factor,point)
  }
  useLayoutEffect(()=>{
    const stage=root.current
    if(!stage||!width||!height)return
    function wheel(event:WheelEvent){
      event.preventDefault()
      event.stopPropagation()
      if(event.deltaY===0||event.buttons!==0)return
      const px=event.deltaY*(event.deltaMode===1?32:event.deltaMode===2?box.height:1)
      step(Math.pow(1.2,-Math.min(3,Math.max(-3,px/100))),focus(event.clientX,event.clientY))
    }
    stage.addEventListener('wheel',wheel,{passive:false})
    return ()=>stage.removeEventListener('wheel',wheel)
  },[store,width,height,box,root])
  function fit(){store.set(null)}
  function actual(){zoom(1)}
  function toggleAt(clientX:number,clientY:number){
    if(view&&Math.abs(camera.scale-1)<.00001)fit()
    else zoom(1,focus(clientX,clientY))
  }
  return {...camera,isFit:view===null,maximized,setMaximized,zoom,step,fit,actual,toggleAt,
    pan:(p:XY)=>store.set(position(image,box,project(image,box,store.get()).scale,p))}
}

export function CutoutZoom({camera}:{camera:ReturnType<typeof useCutoutViewport>}){
  const en=useInterfaceLanguage()==='en'
  const [draft,edit]=useState<string>()
  const discard=useRef(false)
  const percent=String(Math.round(camera.scale*1000)/10)
  function commit(){
    const value=draft?.trim().replace(/[%％]$/,'').replace(',','.')
    if(!discard.current&&value&&Number.isFinite(Number(value)))camera.zoom(Number(value)/100)
    discard.current=false
    edit(undefined)
  }
  const buttons=[[-1,ZoomOut,en?'Zoom out':localLabel('缩小')],[1,ZoomIn,en?'Zoom in':localLabel('放大')]] as const
  function control([direction,Icon,name]:typeof buttons[number]){
    return <button type="button" aria-label={name} title={name}
      disabled={direction<0?camera.scale<=.05:camera.scale>=32}
      onClick={()=>camera.step(direction<0?1/1.2:1.2)}><Icon size={15}/></button>
  }
  return <div className="ir-cutout-zoom" role="group" aria-label={en?'Zoom':localLabel('缩放')}>
    {control(buttons[0])}
    <label title={en?'Enter zoom (5–3200%)':localLabel('输入缩放比例（5%–3200%）')}>
      <input type="text" data-cutout-zoom inputMode="decimal" spellCheck={false} maxLength={8}
        aria-label={en?'Zoom percent':localLabel('缩放百分比')} value={draft??percent}
        onFocus={e=>e.currentTarget.select()} onChange={e=>edit(e.target.value)}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return
          if(e.key==='Enter'||e.key==='Escape'){
            discard.current=e.key==='Escape';e.preventDefault();e.stopPropagation();e.currentTarget.blur()
          }
        }} onBlur={commit}/>%</label>
    {control(buttons[1])}
    <button type="button" title={en?'Fit (Ctrl+0)':localLabel('适合窗口 (Ctrl+0)')} aria-pressed={camera.isFit}
      data-cutout-fit onClick={camera.fit}>{en?'Fit':localLabel('适合')}</button>
    <button type="button" title={en?'Actual size (Ctrl+1)':localLabel('实际大小 (Ctrl+1)')}
      aria-pressed={!camera.isFit&&camera.scale===1} data-cutout-actual onClick={camera.actual}>100%</button>
  </div>
}
