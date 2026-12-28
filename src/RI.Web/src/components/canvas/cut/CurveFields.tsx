import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useLayoutEffect,useRef,useState,type PointerEvent as Pointer } from 'react'
import {type Clip,type CutProps,type Sequence} from './types.ts'
import {getValue,setValue} from './automation.ts'
import {bounded,numericRange} from './CurveOps.ts'
import {gainDb,gainPercent,displayGain} from './TimelineEdit.ts'
import {withClip} from './timelineOps.ts'
import {useCurveDrag} from './CurveSelection.ts'

type Props={api:CutProps;c:Clip;path:string;label:string;shown:Clip;local:number;also?:string;display?:number|string}
function unit(path:string){
  const key=path.split('.').at(-1)
  if(key==='rotation'||key==='hue')return '°'
  return key&&['opacity','scaleX','scaleY','strength','volume','anchorX','anchorY'].includes(key)?'%':''
}
export function CurveField({api,c,path,label,local,shown,also,display}:Props){
  const [entry,edit]=useState<string|null>(null)
  const [draft,show]=useState<number>()
  const saved=useRef(false)
  const begin=useCurveDrag()
  const cancelDrag=useRef<(()=>void)|undefined>(undefined)
  useLayoutEffect(()=>()=>cancelDrag.current?.(),[api.seq,c.id,path])
  const gain=path==='volume'
  const value=display??getValue(shown,path),locked=api.seq.tracks[c.track].locked
  const name=label+(/X$|\.x$|^x$|width$/.test(path)?' X':/Y$|\.y$|^y$|height$/.test(path)?' Y':'')
  function update(n:number){
    const next=setValue(c,path,local,gain?gainPercent(n):bounded(path,n))
    return withClip(api.seq,also?setValue(next,also,local,bounded(also,n)):next)
  }
  function start(e:Pointer){
    if(locked||typeof value!=='number')return
    if(e.button!==0||e.isPrimary===false)return
    if(api.playing)api.seek(api.time)
    const start=e.clientX
    let next:number|undefined,displayed:number|undefined,raf=0
    const exit=()=>{
      cancelAnimationFrame(raf);cancelDrag.current=undefined
      api.previewDraft?.(null);show(undefined)
    }
    function read(ev:PointerEvent){
      const dx=ev.clientX-start
      if(!Number.isFinite(dx)||(next===undefined&&Math.abs(dx)<2))return
      const speed=ev.ctrlKey ? .1 : ev.shiftKey ? 10 : 1
      const original=Number(value)
      return gain?Math.min(gainDb(200),Math.max(-96,gainDb(original)+dx*.2*speed)):
        bounded(path,original+dx*numericRange(path)[2]*speed)
    }
    cancelDrag.current=begin(e,ev=>{
      const v=read(ev)
      if(v===undefined||v===next)return
      next=v
      if(!raf)raf=requestAnimationFrame(()=>{
        raf=0
        if(next===undefined||next===displayed)return
        displayed=next
        show(next);api.previewDraft?.(update(next))
      })
    },ev=>{
      const final=read(ev)??next
      exit()
      if(final!==undefined){
        if(final!==(gain?gainDb(value):value))api.commit(update(final))
      }else{saved.current=false;edit(String(+(gain?gainDb(value):value).toFixed(4)))}
    },exit)
  }
  function finish(){
    if(saved.current)return
    saved.current=true
    if(entry?.trim()&&Number.isFinite(+entry))api.commit(update(+entry))
    edit(null)
  }
  if(typeof value==='string')return /^#[\da-f]{6}$/i.test(value)
    ?<input className="ict-tint" aria-label={name} title={name} type="color" value={value} disabled={locked}
      onChange={e=>api.commit(withClip(api.seq,setValue(c,path,local,e.target.value)),c.id+'.'+path)}/>
    :<span title={value} className="ict-text">{value}</span>
  if(typeof value!=='number')return null
  if(entry!==null)return <input type="text" inputMode="decimal" className="ict-entry" aria-label={name} autoFocus
    onFocus={e=>e.currentTarget.select()} value={entry} onChange={e=>edit(e.target.value)}
    onBlur={finish} onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return
      if(e.key==='Enter')finish()
      if(e.key==='Escape'){saved.current=true;edit(null)}
    }}/>
  const n=+(draft??(gain?gainDb(value):value)).toFixed(2)
  return <button type="button" className="ict-value" data-key-value={path}
    aria-label={name} title={name+ui(" · 点击输入，横拖调节，Shift 快速，Ctrl 精细")} disabled={locked}
    onKeyDown={e=>{if(e.key==='Enter'){saved.current=false;edit(String(n))}}}
    onPointerDown={start}>{gain?(draft===undefined?displayGain(value):n)+' dB':n+unit(path)}</button>
}
