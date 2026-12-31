import { useLayoutEffect, useRef, type RefObject } from 'react'
import { fitViewer, wheelPose, type ViewerPose, type WheelStep } from './imageMotion.ts'

type NodeRef<T> = RefObject<T|null>

// Apply one compositor transform to the raw image and its live edit overlay
// per frame. The toolbar and high-quality editor only need the settled zoom.
export function useViewerImageMotion(
  path: string | undefined, stage: NodeRef<HTMLDivElement>, image: NodeRef<HTMLImageElement>,
  canvas: NodeRef<HTMLCanvasElement>, report: (scale:number)=>void, wake: ()=>void,
) {
  const pose=useRef<ViewerPose>(fitViewer)
  const set=useRef<(next:ViewerPose)=>void>(()=>{})
  useLayoutEffect(()=>{
    const box=stage.current, node=image.current
    if(!path||!box||!node)return
    const steps: WheelStep[]=[]
    let frame:number|undefined, timer:number|undefined
    let drag:{id:number;x:number;y:number;start:ViewerPose}|undefined
    const paint=()=>{
      frame=undefined
      if(steps.length){
        const rect=box.getBoundingClientRect()
        for(const step of steps)pose.current=wheelPose(pose.current,step,rect)
        steps.length=0
      }
      const {x,y,scale}=pose.current
      const transform=`translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${scale})`
      node.style.transform=transform
      if(canvas.current)canvas.current.style.transform=transform
      node.classList.toggle('can-pan',scale>1.02)
    }
    const schedule=()=>{frame??=requestAnimationFrame(paint)}
    const flush=()=>{
      if(frame!==undefined){cancelAnimationFrame(frame);paint()}
      if(timer!==undefined){clearTimeout(timer);timer=undefined}
      report(pose.current.scale)
    }
    set.current=next=>{
      steps.length=0
      pose.current=next
      flush()
      schedule()
    }
    pose.current=fitViewer
    paint()
    const wheel=(event:WheelEvent)=>{
      if(event.target instanceof Element&&event.target.closest('.cs-ep-drawer,.cs-episode-drawer,.cs-gif-clip-bar,.cs-speed-popover,.cs-vid-popover,.cs-sv-params,.iv-panel,.iv-dock,.vqe-bar,[data-edit-board]'))return
      event.preventDefault()
      if(!event.deltaY||drag)return
      if(timer===undefined)wake()
      else clearTimeout(timer)
      steps.push({x:event.clientX,y:event.clientY,delta:event.deltaY})
      schedule()
      timer=window.setTimeout(flush,110)
    }
    const release=(event?:PointerEvent)=>{
      if(!drag||event&&event.pointerId!==drag.id)return
      const {id}=drag
      drag=undefined
      if(node.hasPointerCapture(id))node.releasePointerCapture(id)
      node.classList.remove('panning')
    }
    const down=(event:PointerEvent)=>{
      if(drag||!event.isPrimary||event.button!==0)return
      flush()
      if(pose.current.scale<=1.01)return
      event.preventDefault()
      event.stopPropagation()
      try{node.setPointerCapture(event.pointerId)}catch{return}
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,start:pose.current}
      node.classList.add('panning')
    }
    const move=(event:PointerEvent)=>{
      if(!drag||event.pointerId!==drag.id)return
      if(!(event.buttons&1)){release(event);return}
      pose.current={scale:drag.start.scale,x:drag.start.x+event.clientX-drag.x,y:drag.start.y+event.clientY-drag.y}
      schedule()
    }
    const stop=()=>{release();flush()}
    const lifetime=new AbortController()
    const options={signal:lifetime.signal}
    box.addEventListener('wheel',wheel,{...options,passive:false})
    node.addEventListener('pointerdown',down,options)
    node.addEventListener('pointermove',move,options)
    node.addEventListener('pointerup',release,options)
    node.addEventListener('pointercancel',release,options)
    node.addEventListener('lostpointercapture',release,options)
    window.addEventListener('blur',stop,options)
    document.addEventListener('visibilitychange',stop,options)
    return ()=>{
      lifetime.abort()
      release()
      if(frame!==undefined)cancelAnimationFrame(frame)
      if(timer!==undefined)clearTimeout(timer)
      steps.length=0
      set.current=()=>{}
    }
  },[path,stage,image,canvas,report,wake])
  return {
    pose,
    reset:(scale=1)=>set.current({...fitViewer,scale}),
    zoom:(by:number)=>set.current({...pose.current,scale:Math.min(8,Math.max(.1,pose.current.scale*by))}),
  }
}
