import {useLayoutEffect, useRef, useState} from 'react'
import {fitDetail, panDetail, zoomDetail, type DetailView} from '../utils/photoWall/detail.ts'

// Both views use the same normalized frame. Wheel and drag updates only touch
// the two image transforms. A new pair always starts at fit-to-window.
export function useComparison(a?:number,b?:number){
  const panes=useRef<HTMLDivElement>(null)
  const command=useRef<(scale:number)=>void>(()=>{})
  const [scale,report]=useState(1)
  useLayoutEffect(()=>{
    report(1)
    const container=panes.current
    if(!container||a==null||b==null)return
    const layers=container.querySelectorAll<HTMLElement>('.dd-zoom-layer')
    let pose:DetailView=fitDetail
    let drag:{id:number;start:DetailView;x:number;y:number;node:HTMLElement}|undefined
    let pending:number|undefined
    const draw=()=>{
      pending=undefined
      for(const el of layers)el.style.transform='translate3d('+pose.x+'px,'+pose.y+'px,0) scale('+pose.scale+')'
      report(pose.scale)
    }
    const schedule=()=>{pending??=requestAnimationFrame(draw)}
    const frame=(target:EventTarget|null)=>target instanceof Element?target.closest<HTMLElement>('[data-dd-frame]'):null
    const change=(value:number,node=layers[0],x=0,y=0)=>{
      pose=value<=1?fitDetail:zoomDetail(pose,{width:node.clientWidth,height:node.clientHeight},{x,y},value)
      schedule()
    }
    command.current=scale=>change(scale)
    const ctl=new AbortController()
    const options={signal:ctl.signal}
    container.addEventListener('wheel',e=>{
      const node=frame(e.target)
      if(!node||!e.deltaY)return
      e.preventDefault()
      const r=node.getBoundingClientRect()
      const delta=e.deltaY*(e.deltaMode?32:1)
      change(pose.scale*Math.exp(-Math.min(240,Math.max(-240,delta))*.0025),node,
        e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
    },{...options,passive:false})
    container.addEventListener('pointerdown',e=>{
      const node=frame(e.target)
      if(!node||pose.scale<=1||e.button!==0||!e.isPrimary)return
      node.setPointerCapture(e.pointerId)
      drag={node,id:e.pointerId,start:pose,x:e.clientX,y:e.clientY}
    },options)
    container.addEventListener('pointermove',e=>{
      if(!drag||drag.id!==e.pointerId)return
      pose=panDetail(drag.start,{width:drag.node.clientWidth,height:drag.node.clientHeight},e.clientX-drag.x,e.clientY-drag.y)
      schedule()
    },options)
    const release=()=>{drag=undefined}
    for(const event of ['lostpointercapture','pointerup','pointercancel'])container.addEventListener(event,release,options)
    const resize=new ResizeObserver(()=>{
      if(pose.scale>1)change(pose.scale)
    })
    resize.observe(container)
    draw()
    return ()=>{
      ctl.abort()
      resize.disconnect()
      if(pending!=null)cancelAnimationFrame(pending)
      command.current=()=>{}
    }
  },[a,b])
  return {panes,scale,set:(s:number)=>command.current(s)}
}
