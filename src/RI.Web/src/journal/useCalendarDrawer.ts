import {useEffect,useLayoutEffect,useState} from 'react'
import {safeGetJson,safeSetJson} from '../utils/safeStorage'

const key='ir.journal.calendar'
export function useCalendarDrawer(){
  const [panel,attach]=useState<HTMLDivElement|null>(null)
  const [narrow,setNarrow]=useState(false)
  const [pinned,pin]=useState(()=>safeGetJson(key,{open:true}).open!==false)
  const [overlay,show]=useState(false)
  useLayoutEffect(()=>{
    if(!panel)return
    const measure=()=>{
      const compact=panel.clientWidth<=670
      setNarrow(compact)
      if(!compact)show(false)
    }
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(panel)
    return ()=>observer.disconnect()
  },[panel])
  useEffect(()=>{
    if(!overlay)return
    const dismiss=(e:KeyboardEvent)=>{if(e.key==='Escape'){show(false);e.stopPropagation()}}
    window.addEventListener('keydown',dismiss,true)
    return ()=>window.removeEventListener('keydown',dismiss,true)
  },[overlay])
  useEffect(()=>{safeSetJson(key,{open:pinned})},[pinned])
  function toggle(){
    if(narrow)show(v=>!v)
    else pin(v=>!v)
  }
  return {attach,open:narrow?overlay:pinned,narrow,toggle,closeOverlay:()=>show(false)}
}
