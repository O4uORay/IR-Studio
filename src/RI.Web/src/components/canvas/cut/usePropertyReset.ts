import {useLayoutEffect,useState} from 'react'
import {resetProperty} from './propertyReset.ts'
import type {Clip,CutProps,Sequence} from './types.ts'

type Preview={at:number;source:Sequence;seq:Sequence;clip:string;path:string;selection:string}
export function usePropertyReset(api:CutProps,blocked=false){
  const [preview,set]=useState<Preview>()
  const {time,seq,playing,selected}=api
  const active=preview&&!blocked&&!playing&&time===preview.at&&seq===preview.source&&preview.selection===selected[0]?preview:undefined
  useLayoutEffect(()=>{
    if(!preview)return
    if(!active){set(undefined);return}
    const clear=()=>set(undefined)
    const press=(e:PointerEvent)=>{
      if(!(e.target instanceof Element&&e.target.closest('[data-cut-reset]')))clear()
    }
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault()}
      clear()
    }
    window.addEventListener('pointerdown',press,true)
    window.addEventListener('keydown',key,true)
    window.addEventListener('blur',clear)
    return ()=>{
      window.removeEventListener('pointerdown',press,true)
      window.removeEventListener('keydown',key,true)
      window.removeEventListener('blur',clear)
    }
  },[active,preview])
  function reset(c:Clip,paths:string[]){
    set(undefined)
    if(active?.clip===c.id&&active.path===paths[0])return
    const result=resetProperty(seq,c,paths)
    if(!result||result.seq===seq)return
    if(!result.animated){api.commit(result.seq);return}
    if(playing)api.seek(time)
    set({source:seq,at:time,seq:result.seq,clip:c.id,path:paths[0],selection:selected[0]})
  }
  return {active,reset}
}
