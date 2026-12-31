import {useEffect,useRef,useState,type PointerEvent} from 'react'
import {clamp} from './types'
import {createDividerDrag} from './dividerDrag.ts'
import {invoke} from '../../../bridge'
export const initialCutLayout={bin:true,panel:true,curve:true,left:285,right:290,curveWidth:205}
export type CutLayout=typeof initialCutLayout
export function useCutLayout(standalone:boolean) {
  const [layout,set]=useState(initialCutLayout)
  const [width,updateWidth]=useState(window.innerWidth)
  const [dividerDrag]=useState(()=>createDividerDrag(window))
  const ready=useRef(false)
  const ref=useRef(layout);ref.current=layout
  function persist(current:CutLayout){
    if(standalone)void invoke('cutLayoutSave',current).catch(()=>{})
  }
  function change(patch:Partial<CutLayout>,save=true){
    const next={...ref.current,...patch}
    ref.current=next
    set(next)
    if(save){ready.current=true;persist(next)}
  }
  useEffect(()=>{
    const width=()=>updateWidth(window.innerWidth)
    window.addEventListener('resize',width)
    let alive=true
    if(standalone)void invoke<CutLayout|null>('cutLayoutLoad').then(l=>{
      if(alive&&!ready.current&&l)set({...initialCutLayout,...l})
    }).catch(()=>{})
    return ()=>{alive=false;dividerDrag.dispose();window.removeEventListener('resize',width)}
  },[standalone,dividerDrag])
  const {bin,panel,curve}=layout
  const min=width<1180?[245,155,232]:[255,170,255]
  const base=[bin?min[0]:0,curve?min[1]:0,panel?min[2]:0]
  const desire=[bin?layout.left:0,curve?layout.curveWidth:0,panel?layout.right:0]
  const offsets=desire.map((w,i)=>Math.max(0,w-base[i]))
  const space=Math.max(0,width-base.reduce((a,b)=>a+b,0)-Math.min(width*.36,480)-14)
  const scale=Math.min(1,space/Math.max(1,offsets.reduce((a,b)=>a+b,0)))
  const [left,middle,right]=base.map((w,i)=>Math.round(w+offsets[i]*scale))
  function drag(name:'left'|'curveWidth'|'right',e:PointerEvent){
    if(e.button!==0)return
    const x=e.clientX,start={left,curveWidth:middle,right}[name]
    const move=(ev:globalThis.PointerEvent)=>change({[name]:clamp(Math.round(start+(ev.clientX-x)*(name==='right'?-1:1)),name==='curveWidth'?155:206,name==='curveWidth'?360:520)},false)
    const original=ref.current[name]
    dividerDrag.start(e.pointerId,move,()=>persist(ref.current),()=>change({[name]:original},false))
  }
  return {layout,change,drag,dividerDrag,columns:(bin?left+'px 4px ':'')+(curve?middle+'px 4px ':'')+'minmax(0,1fr)'+(panel?' 4px '+right+'px':'')}
}
