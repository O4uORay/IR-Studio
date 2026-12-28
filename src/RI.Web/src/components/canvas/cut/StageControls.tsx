import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect, useRef, useState, type RefObject, type PointerEvent as ReactPointer} from 'react'
import {bounds, transform} from './render'
import {visualMatrix} from './geometry'
import {tracePath} from '../../../utils/penPath'
import {evaluate, setValue} from './automation'
import {clamp, type Clip, type CutProps, type GeoMask, type Sequence, type ShapeTool} from './types'
import {withClip} from './timelineOps'
import './stage-controls.css'

type XY = {x:number;y:number}
type Rect = {matrix:DOMMatrix; w:number; h:number; kind?:ShapeTool; radius?:number}
type Layer = {raw:Clip; shown:Clip; local:number; fx:DOMMatrix; box:Rect; mask?:Rect}
type Tool = NonNullable<CutProps['tool']>
const handles = [[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]]
const cursors = ['nwse','ns','nesw','ew']
const point=(m:DOMMatrix,p:XY)=>m.transformPoint(p)
const sub=(a:XY,b:XY)=>({x:a.x-b.x,y:a.y-b.y})
const round=(v:number)=>Math.round(v*1000)/1000
const valid=(p:XY)=>Number.isFinite(p.x)&&Number.isFinite(p.y)
const isShape=(tool:Tool):tool is ShapeTool=>tool==='rect'||tool==='roundRect'||tool==='ellipse'

function geometry(raw:Clip,s:Sequence,time:number,ctx:CanvasRenderingContext2D):Layer{
  const local=clamp(time-raw.start,0,raw.duration),shown=evaluate(raw,local)
  const {w,h}=bounds(shown,s,ctx)
  const fx=visualMatrix(shown,s)
  const matrix=raw.kind==='adjustment'?new DOMMatrix():fx.multiply(transform(shown,w,h))
  const m=shown.mask
  const mask=m?.enabled&&m.kind!=='path'?{
    w:m.width,h:m.height,kind:m.kind,radius:m.radius,
    matrix:matrix.translate(w/2+m.x,h/2+m.y).rotate(m.rotation).translate(-m.width/2,-m.height/2)
  }:undefined
  return {raw,shown,local,fx,box:{w,h,matrix},mask}
}
function inside(rect:Rect,at:XY){
  const p=point(rect.matrix.inverse(),at)
  if(!valid(p)||rect.w<=0||rect.h<=0)return false
  if(rect.kind==='ellipse')return Math.hypot(p.x/rect.w-.5,p.y/rect.h-.5)<=.5
  return p.x>=0&&p.x<=rect.w&&p.y>=0&&p.y<=rect.h
}

// Hit test a pen mask in the same local space used for rendering, including holes.
function outsidePath(layer:Layer,at:XY,ctx:CanvasRenderingContext2D){
  const m=layer.shown.mask
  if(!m?.enabled||m.kind!=='path'||!m.path)return false
  const {matrix,w,h}=layer.box
  const basis=matrix.translate(w/2+m.x,h/2+m.y).rotate(m.rotation).translate(-m.width/2,-m.height/2)
  const p=point(basis.inverse(),at)
  ctx.save()
  try{
    ctx.resetTransform();ctx.beginPath();tracePath(ctx,m.path,m.width,m.height)
    return ctx.isPointInPath(p.x,p.y,'evenodd')===m.invert
  }finally{ctx.restore()}
}

function Outline({rect,factor,guide=false,anchor,interactive}:{
  rect:Rect;factor:number;guide?:boolean;anchor?:XY;interactive:boolean
}){
  const {matrix:m,w,h,kind,radius}=rect
  const toScreen=(x:number,y:number)=>point(new DOMMatrix().scale(factor).multiply(m),{x,y})
  const top=toScreen(w/2,0),center=toScreen(w/2,h/2)
  const dist=Math.max(1,Math.hypot(top.x-center.x,top.y-center.y))
  const rot={x:top.x+(top.x-center.x)*9/dist,y:top.y+(top.y-center.y)*9/dist}
  const origin=anchor&&toScreen(anchor.x,anchor.y)
  const scale='scale('+factor+') matrix('+[m.a,m.b,m.c,m.d,m.e,m.f].join(' ')+')'
  return <svg className={'cut-outline'+(kind?' is-mask':'')+(guide?' is-drawing':'')} aria-hidden
      data-cut-overlay={guide?'draw':kind?'mask':'transform'}>
    <g transform={scale}>
      {kind==='ellipse'
        ?<ellipse cx={w/2} cy={h/2} rx={w/2} ry={h/2} vectorEffect="non-scaling-stroke"/>
        :<rect width={w} height={h} rx={kind==='roundRect'?radius:0} vectorEffect="non-scaling-stroke"/>}
    </g>
    {interactive&&<>
      {handles.map(([dx,dy],i)=>{
        const p=toScreen(w*(dx+1)/2,h*(dy+1)/2)
        return <rect key={i} className="cut-grip" width="7" height="7" x={p.x-3.5} y={p.y-3.5}
          style={{cursor:cursors[i%4]+'-resize'}} data-cut-grip={i}><title>{kind?ui("调整蒙版尺寸"):ui("缩放")}</title></rect>
      })}
      <line x1={top.x} x2={rot.x} y1={top.y} y2={rot.y}/>
      <circle className="cut-grip" data-cut-grip="rotate" cx={rot.x} cy={rot.y} r="4" style={{cursor:'grab'}}><title>{ui("旋转 · 按住 Shift 吸附 15°")}</title></circle>
      {origin&&<g transform={'translate('+origin.x+' '+origin.y+')'}>
        <path d="M-9 0H9M0 -9V9"/>
        <circle className="cut-pivot" data-cut-grip="anchor" r="5" style={{cursor:'crosshair'}}><title>{ui("锚点 · Y")}</title></circle>
      </g>}
    </>}
  </svg>
}

type DragUpdate=(ev:PointerEvent)=>void
export function useStageControls(api:CutProps,canvas:RefObject<HTMLCanvasElement|null>,fit:number){
  const {seq:s,time,playing,select,selected,commit,notice,maskMode,showControls=true,previewDraft}=api
  const tool:Tool=api.spaceHeld?'hand':api.tool??'select'
  const [pan,setPan]=useState<XY>({x:0,y:0})
  const [zoom,setZoom]=useState(1)
  const [guide,setGuide]=useState<Rect>()
  const [gesture,setGesture]=useState('')
  const abort=useRef<()=>void>(()=>{})
  const factor=fit*zoom
  const ctx=canvas.current?.getContext('2d')
  const active=(c:Clip)=>c.kind!=='audio'&&s.tracks[c.track].visible&&time>=c.start-1e-6&&time<=c.start+c.duration+1e-6
  const raw=s.clips.find(c=>c.id===selected[0]&&active(c))
  const layer=raw&&ctx?geometry(raw,s,time,ctx):undefined
  const editMask=!!(maskMode&&layer?.mask)
  const rect=editMask?layer?.mask:layer?.shown.kind!=='adjustment'?layer?.box:undefined
  const interactive=tool==='select'||tool==='rotate'||tool==='anchor'
  function resetZoom(z=1){setZoom(z);setPan({x:0,y:0})}
  useEffect(()=>{resetZoom()},[s.id])
  useEffect(()=>()=>abort.current(),[s.id,api.tool,playing,maskMode])
  // Scale around the pointer, independent of the fit ratio and any previous pan.
  function zoomAt(x:number,y:number,value:number){
    if(!canvas.current||!factor)return
    const area=canvas.current.getBoundingClientRect(),z=clamp(value,.25,8)
    const dx=x-area.left-area.width/2,dy=y-area.top-area.height/2
    setPan({x:pan.x+dx*(1-z/zoom),y:pan.y+dy*(1-z/zoom)})
    setZoom(z)
  }
  useEffect(()=>{
    const element=canvas.current?.closest<HTMLElement>('.cut-view')
    if(!element)return
    const wheel=(e:WheelEvent)=>{
      if(gesture||e.deltaY===0)return
      e.preventDefault()
      zoomAt(e.clientX,e.clientY,zoom*(e.deltaY>0?1/1.2:1.2))
    }
    element.addEventListener('wheel',wheel,{passive:false})
    return ()=>element.removeEventListener('wheel',wheel)
  },[canvas,gesture,fit,zoom,pan])

  // Capture one gesture against a frozen start transform. Draft frames never enter history.
  function capture(e:ReactPointer<HTMLDivElement>,mode:string,move:DragUpdate,finish:(commit:boolean)=>void){
    abort.current()
    const target=e.currentTarget,pointer=e.pointerId
    const cleanup=(ok:boolean)=>{
      abort.current=()=>{}
      target.removeEventListener('pointermove',motion)
      target.removeEventListener('pointerup',up)
      target.removeEventListener('lostpointercapture',cancel)
      target.removeEventListener('pointercancel',cancel)
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('blur',cancel)
      if(target.hasPointerCapture(pointer))target.releasePointerCapture(pointer)
      setGesture('')
      finish(ok)
    }
    const motion=(ev:PointerEvent)=>{if(ev.pointerId===pointer)move(ev)}
    const up=(ev:PointerEvent)=>{if(ev.pointerId===pointer){move(ev);cleanup(true)}}
    const cancel=()=>cleanup(false)
    const escape=(ev:KeyboardEvent)=>{if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();cancel()}}
    abort.current=cancel
    setGesture(mode)
    target.setPointerCapture(pointer)
    target.addEventListener('pointermove',motion)
    target.addEventListener('pointerup',up)
    target.addEventListener('lostpointercapture',cancel)
    target.addEventListener('pointercancel',cancel)
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',cancel)
  }

  function pointer(e:ReactPointer<HTMLDivElement>){
    if(!e.isPrimary||!canvas.current||!ctx||!factor||gesture||![0,1].includes(e.button))return
    const area=canvas.current.getBoundingClientRect()
    const pointerAt=(event:XY)=>({x:(event.x-area.x)/factor,y:(event.y-area.y)/factor})
    const mx=e.clientX,my=e.clientY,start=pointerAt({x:mx,y:my})
    const delta=(ev:PointerEvent)=>({x:(ev.clientX-mx)*(ev.ctrlKey ? .1 : 1)/factor,y:(ev.clientY-my)*(ev.ctrlKey ? .1 : 1)/factor})
    if(tool==='hand'||e.button===1){
      e.preventDefault()
      let moved=false
      capture(e,'pan',ev=>{
        if(!moved&&Math.hypot(ev.clientX-mx,ev.clientY-my)<2)return
        if(!moved&&api.spaceHeld)api.handDrag?.()
        moved=true
        setPan({x:pan.x+ev.clientX-mx,y:pan.y+ev.clientY-my})
      },ok=>{if(!ok)setPan(pan)})
      return
    }
    if(tool==='zoom'){
      e.preventDefault()
      zoomAt(mx,my,zoom*(e.altKey ? .5 : 2))
      return
    }
    if(playing||tool==='razor'||tool==='pen')return
    if(tool==='text'){
      api.draw?.('text',round(start.x),round(start.y),s.width*.3,s.height*.12)
      return
    }
    if(isShape(tool)){
      if(maskMode&&!layer){notice(ui("请在播放头处选择一个可见的画面片段"));return}
      if(maskMode&&layer&&s.tracks[layer.raw.track].locked){notice(ui("轨道已锁定"));return}
      const base=maskMode&&layer?layer.box.matrix:new DOMMatrix()
      const inverse=base.inverse()
      const begin=point(inverse,start)
      if(!valid(begin)){notice(ui("当前图层缩放为零，无法绘制蒙版"));return}
      let draft:Rect|undefined,center:XY|undefined
      capture(e,'draw',ev=>{
        const diff=delta(ev)
        const end=point(inverse,{x:start.x+diff.x,y:start.y+diff.y})
        let dx=end.x-begin.x,dy=end.y-begin.y
        if(ev.shiftKey){
          const length=Math.max(Math.abs(dx),Math.abs(dy))
          dx=dx<0?-length:length;dy=dy<0?-length:length
        }
        const w=Math.abs(dx)*(ev.altKey?2:1),h=Math.abs(dy)*(ev.altKey?2:1)
        center=ev.altKey?begin:{x:begin.x+dx/2,y:begin.y+dy/2}
        draft={kind:tool,w,h,radius:tool==='roundRect'?Math.min(w,h)*.14:0,matrix:base.translate(center.x-w/2,center.y-h/2)}
        setGuide(draft)
      },ok=>{
        setGuide(undefined)
        if(!ok||!draft||!center)return
        if(Math.min(draft.w,draft.h)*factor<2){notice(ui("按住鼠标拖出形状，Shift 等比，Alt 从中心绘制"));return}
        const width=Math.max(1,round(draft.w)),height=Math.max(1,round(draft.h))
        if(layer&&maskMode){
          const mask:GeoMask={kind:tool,x:round(center.x-layer.box.w/2),y:round(center.y-layer.box.h/2),
            width,height,radius:draft.radius??0,rotation:0,feather:0,opacity:100,enabled:true,invert:false}
          api.drawMask?.(mask)
        }else api.draw?.(tool,round(center.x),round(center.y),width,height)
      })
      return
    }

    const grip=(e.target as Element).getAttribute('data-cut-grip')
    let hit=layer
    if(grip===null&&tool==='select'&&!(editMask&&rect&&inside(rect,start))){
      hit=undefined
      for(const clip of s.clips.slice().sort((a,b)=>b.track-a.track)){
        if(!active(clip)||clip.kind==='adjustment'||s.tracks[clip.track].locked)continue
        const candidate=geometry(clip,s,time,ctx)
        const region=clip.kind==='ellipse'?{...candidate.box,kind:'ellipse' as const}:candidate.box
        if(!inside(region,start)||outsidePath(candidate,start,ctx))continue
        if(candidate.mask&&inside(candidate.mask,start)===!!candidate.shown.mask?.invert)continue
        hit=candidate;break
      }
    }
    if(!hit){select([]);return}
    if(s.tracks[hit.raw.track].locked){notice(ui("轨道已锁定"));return}
    if(hit.raw.id!==selected[0])select([hit.raw.id])
    const {shown,box,local,raw:original,fx}=hit
    const mask=hit.raw.id===selected[0]&&editMask?shown.mask:undefined
    if(!mask&&shown.kind==='adjustment')return
    if(tool==='anchor'&&mask){notice(ui("蒙版绕自身中心旋转，请切换到图层模式调整锚点"));return}
    const region=mask&&hit.mask?hit.mask:box
    const mode=tool==='anchor'?'anchor':tool==='rotate'?'rotate':grip??'move'
    const input=(mask?box.matrix:fx).inverse()
    const inv=region.matrix.inverse()
    const origin=point(input,start),localOrigin=point(inv,start)
    if(!valid(origin)||!valid(localOrigin)){notice(ui("当前缩放为零，请先调整缩放值"));return}
    const pivot=mask?{x:box.w/2+mask.x,y:box.h/2+mask.y}:shown
    let previousAngle=Math.atan2(origin.y-pivot.y,origin.x-pivot.x),rotation=0
    let draft:Sequence|undefined
    capture(e,mode,ev=>{
      if(!draft&&Math.hypot(ev.clientX-mx,ev.clientY-my)<1)return
      const d=delta(ev),p={x:start.x+d.x,y:start.y+d.y}
      const cursor=point(input,p),drag=sub(cursor,origin),localDelta=sub(point(inv,p),localOrigin)
      const values:Record<string,number>={}
      if(mode==='move'){
        values.x=(mask??shown).x+drag.x
        values.y=(mask??shown).y+drag.y
      }else if(mode==='anchor'){
        if(box.w<1||box.h<1)return
        values.anchorX=shown.anchorX+100*localDelta.x/box.w
        values.anchorY=shown.anchorY+100*localDelta.y/box.h
        values.x=shown.x+drag.x;values.y=shown.y+drag.y
      }else if(mode==='rotate'){
        const nextAngle=Math.atan2(cursor.y-pivot.y,cursor.x-pivot.x)
        const step=nextAngle-previousAngle
        rotation+=Math.atan2(Math.sin(step),Math.cos(step))*180/Math.PI
        previousAngle=nextAngle
        const angle=(mask??shown).rotation+rotation
        values.rotation=ev.shiftKey?Math.round(angle/15)*15:angle
      }else{
        const [hx,hy]=handles[Number(mode)]
        if(mask){
          const amount=ev.altKey?2:1
          let width=Math.max(1,mask.width+hx*localDelta.x*amount)
          let height=Math.max(1,mask.height+hy*localDelta.y*amount)
          if(ev.shiftKey&&hx&&hy){
            const ratio=Math.max(width/mask.width,height/mask.height)
            width=mask.width*ratio;height=mask.height*ratio
          }
          const x=ev.altKey?0:hx*(width-mask.width)/2,y=ev.altKey?0:hy*(height-mask.height)/2
          const shift=point(new DOMMatrix().rotate(mask.rotation),{x,y})
          Object.assign(values,{width,height,x:mask.x+shift.x,y:mask.y+shift.y})
        }else{
          const deltaX=box.w*((hx+1)/2-shown.anchorX/100),deltaY=box.h*((hy+1)/2-shown.anchorY/100)
          let kx=hx&&Math.abs(deltaX)>.001?1+localDelta.x/deltaX:1
          let ky=hy&&Math.abs(deltaY)>.001?1+localDelta.y/deltaY:1
          if(hx&&hy&&!ev.shiftKey)kx=ky=Math.hypot(cursor.x-pivot.x,cursor.y-pivot.y)/Math.max(.001,Math.hypot(origin.x-pivot.x,origin.y-pivot.y))
          if(hx)values.scaleX=clamp(shown.scaleX*kx,.1,1000)
          if(hy)values.scaleY=clamp(shown.scaleY*ky,.1,1000)
        }
      }
      let next=original
      for(const [name,value] of Object.entries(values)){
        if(!Number.isFinite(value))return
        next=setValue(next,(mask?'mask.':'')+name,local,round(value))
      }
      draft=withClip(s,next)
      previewDraft?.(draft)
    },ok=>{
      previewDraft?.(null)
      if(ok&&draft)commit(draft)
    })
  }

  function doubleClick(){
    if(tool==='hand'||tool==='zoom'){resetZoom();return}
    if(tool==='select'&&raw?.kind==='text'&&!playing&&!s.tracks[raw.track].locked)
      window.dispatchEvent(new CustomEvent('cut-inspect-text',{detail:{id:raw.id}}))
  }
  const guideVisible=!playing&&!!factor&&showControls&&tool!=='pen'
  const anchor=layer&&!editMask?{x:layer.box.w*layer.shown.anchorX/100,y:layer.box.h*layer.shown.anchorY/100}:undefined
  const overlay=guideVisible&&<>
    {rect&&!guide&&<Outline rect={rect} factor={factor} anchor={anchor} interactive={interactive}/>}
    {guide&&<Outline rect={guide} factor={factor} guide interactive={false}/>}
  </>
  return {pointer,doubleClick,overlay,pan,zoom,resetZoom,factor,gesture,tool}
}

