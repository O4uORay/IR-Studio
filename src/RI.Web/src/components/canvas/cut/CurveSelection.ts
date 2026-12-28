import {useEffect,useRef,useSyncExternalStore,type PointerEvent as ReactPointer} from 'react'
import type { Point } from './timelineOps.ts'
import type { Groups } from './TimelineEdit.ts'
import type { Clip } from './types.ts'
import { sameKey } from './timelineOps.ts'

type Focus={ id:string; points:Point[]; path?:string;groups?:Groups }
const listeners=new Set<()=>void>()
let current:Focus={id:'',points:[]}
export function markKeys(focus:Focus){
  current={...focus,path:focus.path??focus.points.at(-1)?.path}
  listeners.forEach(f=>f())
}
function listen(f:()=>void){listeners.add(f);return ()=>{listeners.delete(f)}}
export function markGroup(groups:Groups,primary?:string){
  const id=primary&&groups.has(primary)?primary:groups.keys().next().value??''
  markKeys({id,groups,points:groups.get(id)??[]})
}
export function useGroups(clips:Clip[],primary?:string):Groups{
  const marks=useSyncExternalStore(listen,()=>current)
  const output:Groups=new Map()
  if(!primary||marks.id!==primary)return output
  for(const c of clips){
    const points=marks.groups?.get(c.id)??(c.id===marks.id?marks.points:[])
    const currentPoints=points.flatMap(p=>{
      const key=c.keys[p.path]?.find(k=>sameKey(p,{path:p.path,key:k}))
      return key?[{path:p.path,key}]:[]
    })
    if(currentPoints.length)output.set(c.id,currentPoints)
  }
  return output
}
export function useKeys(clip?:Clip){
  const marks=useSyncExternalStore(listen,()=>current)
  const points=marks.id===clip?.id?marks.points.flatMap(p=>{
    const key=clip.keys[p.path]?.find(k=>sameKey({path:p.path,key:k},p))
    return key?[{path:p.path,key}]:[]
  }):[]
  const preferred=clip&&marks.id===clip.id?marks.path:undefined
  const path=preferred&&clip?.keys[preferred]?.length ?preferred:Object.keys(clip?.keys??{}).find(k=>(clip?.keys[k]?.length??0)>=2)
  return {points,path}
}
// A drag belongs to its initiating pointer until release or cancellation.
// The host may also cancel all transient edits when a panel fails.
export function cancelCurveDrags(){
  window.dispatchEvent(new Event('cut-cancel-gesture'))
}
export function useCurveDrag(){
  const stop=useRef<(()=>void)|undefined>(undefined)
  useEffect(()=>()=>stop.current?.(),[])
  return (e:ReactPointer,move:(ev:PointerEvent)=>void,commit:(ev:PointerEvent)=>void,cancel:()=>void)=>{
    if(e.button!==0||e.isPrimary===false)return
    e.preventDefault();e.stopPropagation()
    stop.current?.()
    const id=e.pointerId,target=e.currentTarget
    const clean=()=>{
      window.removeEventListener('pointermove',motion,true)
      window.removeEventListener('pointerup',up,true)
      window.removeEventListener('pointercancel',lost,true)
      target.removeEventListener('lostpointercapture',lost)
      window.removeEventListener('blur',abort)
      window.removeEventListener('cut-cancel-gesture',abort)
      window.removeEventListener('keydown',key,true)
      stop.current=undefined
      if(target.hasPointerCapture(id))target.releasePointerCapture(id)
    }
    const abort=()=>{clean();cancel()}
    const lost=(ev:Event)=>{if((ev as PointerEvent).pointerId===id)abort()}
    const motion=(ev:PointerEvent)=>{if(ev.pointerId===id)move(ev)}
    const key=(k:KeyboardEvent)=>{
      if(k.key==='Escape'){k.stopPropagation();abort()}
      else if((k.ctrlKey||k.metaKey)&&['s','z','y','o'].includes(k.key.toLowerCase()))abort()
    }
    const up=(ev:PointerEvent)=>{if(ev.pointerId===id){clean();commit(ev)}}
    stop.current=abort
    if(target.isConnected&&e.nativeEvent.isTrusted)target.setPointerCapture(id)
    window.addEventListener('pointermove',motion,true)
    window.addEventListener('pointerup',up,true)
    window.addEventListener('pointercancel',lost,true)
    target.addEventListener('lostpointercapture',lost)
    window.addEventListener('blur',abort)
    window.addEventListener('cut-cancel-gesture',abort)
    window.addEventListener('keydown',key,true)
    return abort
  }
}
