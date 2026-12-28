import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Compositor} from './render'
import type {PreviewCache} from './PreviewCache'
import {autoBounds,nextFrame,planWindow} from './previewPlanner'
import {playbackPlan} from './playbackPlan'
import {playbackWindow} from './TimelineEdit'
import {durationOf,type CutProps} from './types'

// Keep the batch renderer separate from foreground decoding and manual
// preview. One exact frame in flight at most, disposed on any scope change.
export function useAutoPreview({seq,media,registry,time,playing}:CutProps,cache:PreviewCache,
  scale:number,blocked:boolean,held:boolean,rate:number){
  const [status,setStatus]=useState('')
  const [drag,busy]=useState(false)
  const head=useRef(time)
  useLayoutEffect(()=>{head.current=time},[time])
  useEffect(()=>{
    const down=(e:PointerEvent)=>{
      if(!(e.target instanceof Element&&e.target.closest('.cut-preview-menu')))busy(true)
    }
    const up=()=>busy(false)
    window.addEventListener('pointerdown',down,true)
    window.addEventListener('pointerup',up,true)
    window.addEventListener('pointercancel',up,true)
    window.addEventListener('blur',up)
    return ()=>{
      window.removeEventListener('pointerdown',down,true)
      window.removeEventListener('pointerup',up,true)
      window.removeEventListener('pointercancel',up,true)
      window.removeEventListener('blur',up)
    }
  },[])
  const plan=useMemo(()=>playbackPlan(seq),[seq])
  const opts=cache.auto
  const revision=cache.version
  const parked=playing?null:time
  useEffect(()=>{
    setStatus('')
    const fps=seq.fps,area=playbackWindow(seq)
    const total=Math.ceil(durationOf(seq)*fps-1e-6)
    const range=autoBounds(opts,{first:Math.ceil(area.start*fps-1e-6),last:Math.ceil(area.end*fps-1e-6)},total)
    if(!opts.enabled||blocked||held||drag||!cache.budget||!cache.capacity||range.last<=range.first||
      (playing?(!opts.ahead||rate<=0):!opts.idle))return
    const abort=new AbortController(),signal=abort.signal
    let engine:Compositor|undefined,canvas:HTMLCanvasElement|undefined
    let timer=0,resume:number|undefined
    const version=cache.version
    const release=()=>{
      resume=undefined
      engine?.dispose();engine=undefined
      if(canvas){canvas.width=canvas.height=0;canvas=undefined}
    }
    const current=()=>!signal.aborted&&cache.version===version
    const schedule=(delay:number)=>{
      if(current())timer=window.setTimeout(()=>void round(),delay)
    }
    async function round(){
      if(!current()){release();return}
      const now=performance.now(),time=head.current
      const raw=Math.round(time*fps)
      const here=playing?raw:Math.max(range.first,Math.min(raw,range.last-1))
      const next=plan.upcoming(time,opts.seconds)
      if(document.hidden){
        release();setStatus('');schedule(450);return
      }
      if(playing&&(cache.yieldUntil>now||next.some(c=>c.start-time<.34))){
        setStatus(ui("优先播放"));schedule(180);return
      }
      const w=planWindow(range,here,fps,cache.capacity,opts.seconds,playing)
      const index=nextFrame(w,here,i=>cache.has(i),playing,next.map(c=>Math.ceil(c.start*fps-1e-6)),resume)
      if(index===undefined){
        resume=undefined
        setStatus('')
        if(playing){if(here<range.first||here>=range.last)release();schedule(120)}
        else release()
        return
      }
      try{
        setStatus(playing?ui("正在提前缓存"):ui("空闲缓存中"))
        engine??=new Compositor(true,false,true)
        canvas??=document.createElement('canvas')
        await engine.render(canvas,seq,media,index/fps,registry,scale)
        if(!current()){release();return}
        if(!playing||index>=Math.round(head.current*fps)){
          await cache.store(index,canvas,version,w,signal)
          if(playing)resume=index+1
        }
        // Long GOP seeks or expensive effects must yield more time. Never
        // start a new render from within the previous render's microtask.
        const elapsed=performance.now()-now
        schedule(playing?Math.max(14,Math.min(110,elapsed*.5)):Math.min(16,Math.max(3,elapsed*.1)))
      }catch{
        if(current())setStatus(ui("自动缓存暂停，定位后重试"))
        release()
      }
    }
    schedule(playing?220:opts.delay*1000)
    return ()=>{abort.abort();clearTimeout(timer);release()}
  },[seq,media,registry,playing,parked,scale,blocked,held,drag,rate,opts,revision,cache,plan])
  return status
}
