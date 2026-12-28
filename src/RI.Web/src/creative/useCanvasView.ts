import {useEffect,useLayoutEffect,useRef,useState,type RefObject,type PointerEvent} from 'react'
import {clamp} from './marks'

type Stage=RefObject<HTMLDivElement|null>
export function useCanvasView(stage:Stage,scale:number,zoom:(n:number)=>void){
 const [pan,set]=useState({x:0,y:0})
 const [space,hold]=useState(false)
 const drag=useRef<{id:number;x:number;y:number}|undefined>(undefined)
 const current=useRef({scale,pan})
 current.current={scale,pan}
 const fit=()=>{set({x:0,y:0});zoom(1)}
 const limit=(x:number,y:number,ratio=1)=>{
   const el=stage.current!,paper=el.querySelector<HTMLElement>('.cb-paper')!
   const dx=(el.clientWidth+paper.offsetWidth*ratio)/2-28,dy=(el.clientHeight+paper.offsetHeight*ratio)/2-28
   return {x:clamp(x,-dx,dx),y:clamp(y,-dy,dy)}
 }
 useLayoutEffect(()=>{
   const el=stage.current!
   function wheel(e:WheelEvent){
     e.preventDefault()
     const rect=el.getBoundingClientRect()
     const x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2
     const prev=current.current
     const scale=clamp(prev.scale*Math.pow(1.14,-clamp(e.deltaY/100,-3,3)),.1,32)
     const k=scale/prev.scale
     const pan=limit(x+(prev.pan.x-x)*k,y+(prev.pan.y-y)*k,k)
     current.current={scale,pan}
     zoom(scale);set(pan)
   }
   el.addEventListener('wheel',wheel,{passive:false})
   return ()=>el.removeEventListener('wheel',wheel)
 },[stage,zoom])
 useEffect(()=>{
   const down=(e:KeyboardEvent)=>{
     if(e.isComposing||e.code!=='Space'||(e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]')||
       document.querySelector('[data-output-layer],.cb-shade,[data-draft-list]'))return
     e.preventDefault();hold(true)
   }
   const up=(e:KeyboardEvent)=>{if(e.code==='Space')hold(false)}
   const reset=()=>{hold(false);drag.current=undefined}
   window.addEventListener('keydown',down,true);window.addEventListener('keyup',up);window.addEventListener('blur',reset)
   return ()=>{window.removeEventListener('keydown',down,true);window.removeEventListener('keyup',up);window.removeEventListener('blur',reset)}
 },[])
 function start(e:PointerEvent<HTMLDivElement>){
   if(e.button!==1&&!(e.button===0&&space))return
   e.stopPropagation();e.preventDefault()
   drag.current={id:e.pointerId,x:e.clientX-pan.x,y:e.clientY-pan.y}
   e.currentTarget.setPointerCapture(e.pointerId)
 }
 function move(e:PointerEvent<HTMLDivElement>){
   const d=drag.current
   if(!d||d.id!==e.pointerId)return
   e.stopPropagation();set(limit(e.clientX-d.x,e.clientY-d.y))
 }
 function end(e:PointerEvent<HTMLDivElement>){
   if(drag.current?.id!==e.pointerId)return
   e.stopPropagation();drag.current=undefined
 }
 return {pan,space,fit,events:{onPointerDownCapture:start,onPointerMoveCapture:move,onPointerUpCapture:end,onPointerCancelCapture:end,onLostPointerCapture:end}}
}
