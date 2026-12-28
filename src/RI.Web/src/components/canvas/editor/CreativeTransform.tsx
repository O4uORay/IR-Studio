import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useState, type PointerEvent } from 'react'
import { measureTextLayer,type CreativeLayer } from '../../../utils/creativeLayers'
import {imageByKey} from '../../../utils/creativeImages'
import {transformable,transformCreative} from '../../../utils/creativeOps'
type Props={layers:CreativeLayer[];ids:string[];w:number;h:number;onDraft:(layers:CreativeLayer[])=>void;onDone:(cancel:boolean)=>void}
function extents(l:CreativeLayer,w:number,h:number){
  const img=l.imageKey?imageByKey(l.imageKey):undefined
  let width=84,height=64
  if(img){
    const k=Math.min(w/img.naturalWidth,h/img.naturalHeight)
    width=img.naturalWidth*k;height=img.naturalHeight*k
  }else if(l.kind==='text'){
    const {boxW,boxH}=measureTextLayer(document.createElement('canvas').getContext('2d')!,l,w)
    width=boxW;height=boxH
  }
  const theta=(l.rotation??0)*Math.PI/180,c=Math.abs(Math.cos(theta)),s=Math.abs(Math.sin(theta))
  const rx=(width*c+height*s)*(l.scale??1)/2,ry=(width*s+height*c)*(l.scale??1)/2
  const x=(l.x??.5)*w,y=(l.y??.5)*h
  return {x:x-rx,y:y-ry,r:x+rx,b:y+ry}
}
export default function CreativeTransform({layers,ids,w,h,onDraft,onDone}:Props){
  const [moving,start]=useState(false)
  const group=layers.filter(l=>ids.includes(l.id)&&transformable(l))
  if(!group.length||!w||!h)return null
  const boxes=group.map(l=>extents(l,w,h))
  const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y))
  const width=Math.max(...boxes.map(b=>b.r))-x,height=Math.max(...boxes.map(b=>b.b))-y
  function down(e:PointerEvent<HTMLElement>,kind:'move'|'rotate'|'scale'){
    if(e.button!==0||moving)return
    const el=e.currentTarget,area=el.closest('[data-creative-transform]')!.getBoundingClientRect()
    const mx=e.clientX,my=e.clientY
    const dx=mx-area.x-area.width/2,dy=my-area.y-area.height/2
    e.preventDefault();e.stopPropagation();el.setPointerCapture(e.pointerId);start(true)
    function move(ev:globalThis.PointerEvent){
      const u=ev.clientX-mx,v=ev.clientY-my
      const r=Math.atan2(dy+v,dx+u)-Math.atan2(dy,dx)
      const angle=180*Math.atan2(Math.sin(r),Math.cos(r))/Math.PI
      const scale=Math.max(.01,Math.hypot(dx+u,dy+v)/Math.max(1,Math.hypot(dx,dy)))
      onDraft(transformCreative(layers,ids,w,h,kind==='move'?u:0,kind==='move'?v:0,kind==='scale'?scale:1,
        kind==='rotate'?(ev.shiftKey?Math.round(angle/15)*15:angle):0,{x:x+width/2,y:y+height/2}))
    }
    const end=(ev:globalThis.PointerEvent)=>{
      el.removeEventListener('pointermove',move);el.removeEventListener('lostpointercapture',end);el.removeEventListener('pointercancel',end)
      start(false);onDone(ev.type==='pointercancel')
    }
    el.addEventListener('pointermove',move);el.addEventListener('lostpointercapture',end);el.addEventListener('pointercancel',end)
  }
  return <div className="creative-frame" data-creative-transform style={{left:x,top:y,width,height}} onPointerDown={e=>down(e,'move')}>
    {[0,1,2,3].map(i=><b key={i} title={ui("等比缩放图层")} onPointerDown={e=>down(e,'scale')}/>)}
    <i title={ui("旋转 · Shift 15°")} onPointerDown={e=>down(e,'rotate')}/>
  </div>
}
