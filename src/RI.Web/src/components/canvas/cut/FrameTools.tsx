import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useRef,useState} from 'react'
import {Camera,ChevronDown,ClipboardCopy,FileImage,FolderPlus,SlidersHorizontal,LoaderCircle} from 'lucide-react'
import {invoke} from '../../../bridge'
import {captureFrame} from './render'
import {clamp,durationOf,type CutProps} from './types'
import './frame-tools.css'

const actions=[
  ['copy','复制当前帧',ClipboardCopy],['prism','发送到 IR Prism',SlidersHorizontal],
  ['save','保存 PNG…',FileImage],['library','保存并加入素材库…',FolderPlus]
] as const

async function pngBody(blob:Blob){
  if(blob.size>32*1024*1024)throw Error(ui("当前帧 PNG 超过 32 MiB，请降低序列尺寸"))
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject(Error(ui("读取当前帧失败")))
    reader.readAsDataURL(blob)
  })
}

export default function FrameTools({api,stop}:{api:CutProps;stop:()=>void}){
  const {seq,media,notice,time,registry}=api
  const [open,toggle]=useState(false),[busy,setBusy]=useState(false)
  const holder=useRef<HTMLDivElement>(null),job=useRef<AbortController|null>(null)
  const frames=Math.ceil(durationOf(seq)*seq.fps-1e-6)
  const index=clamp(Math.round(time*seq.fps),0,Math.max(0,frames-1))
  const visual=seq.clips.some(c=>c.kind!=='audio')||!!seq.subtitles.length
  useEffect(()=>()=>job.current?.abort(),[])
  useEffect(()=>{
    if(!open)return
    function outside(e:Event){if(!holder.current?.contains(e.target as Node))toggle(false)}
    function escape(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();e.stopPropagation();toggle(false)}}
    document.addEventListener('pointerdown',outside,true)
    window.addEventListener('keydown',escape,true)
    return ()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',escape,true)}
  },[open])
  async function run(action:typeof actions[number][0]){
    if(!frames||job.current)return
    stop();toggle(false);setBusy(true)
    const task=new AbortController()
    job.current=task
    try{
      const blob=await captureFrame({version:1,name:seq.name,sequences:[seq],active:seq.id,media},
        {frame:index,registry,signal:task.signal})
      const base64=await pngBody(blob)
      task.signal.throwIfAborted()
      const name=seq.name+'-'+String(index).padStart(6,'0')+'.png'
      if(action==='copy'){
        await invoke('cutoutCopy',{base64})
        notice(ui("已复制当前帧 · ")+seq.width+' × '+seq.height)
      }else if(action==='prism'){
        await invoke('cutFramePrism',{base64,name})
        notice(ui("已发送到 IR Prism"))
      }else{
        const library=action==='library'
        const result=await invoke<{path:string;indexed:boolean}|null>('cutFrameSave',{base64,name,library})
        if(result)notice((result.indexed?ui("已保存并加入素材库"):library?ui("已保存副本，未能加入素材库"):ui("已保存 PNG"))+' · '+result.path)
      }
    }catch(e){if(!task.signal.aborted)notice(e instanceof Error?e.message:String(e))}
    finally{job.current=null;if(!task.signal.aborted)setBusy(false)}
  }
  return <div className="ct-frame-tools" ref={holder}>
    <button type="button" data-cut-frame disabled={!frames||!visual||busy} title={busy?ui("正在提取当前帧"):ui("当前帧 · 复制、保存或发送到 IR Prism")}
      aria-label={ui("当前帧")} aria-haspopup="menu" aria-expanded={open} onClick={()=>{stop();toggle(!open)}}>
      {busy?<LoaderCircle/>:<Camera/>}<span>{ui("当前帧")}</span><ChevronDown/>
    </button>
    {open&&<div className="ct-frame-menu" role="menu">
      <small>{ui("第 {} 帧",index+1)} ·　{seq.width} × {seq.height}</small>
      {actions.map(([action,label,Icon])=><button type="button" role="menuitem" key={action} data-frame-action={action}
        onClick={()=>void run(action)}><Icon/>{ui(label)}</button>)}
    </div>}
  </div>
}
