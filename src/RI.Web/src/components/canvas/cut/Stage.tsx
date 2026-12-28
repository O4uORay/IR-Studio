import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Maximize, Minimize, SkipBack, SkipForward, StepBack, StepForward, Volume2, VolumeX, Play, Pause, Repeat2, Scan, Crosshair} from 'lucide-react'
import type {PreviewCache} from './PreviewCache'
import {Compositor} from './render'
import {clockStep,playbackFrame} from './playbackPlan'
import {playbackWindow} from './TimelineEdit'
import {editorShortcutHint,useEditorShortcuts} from '../../../utils/editorShortcuts'
import {retryMedia,cancelMediaProxy,watchMediaProxy} from './media'
import {clamp,durationOf,type CutProps} from './types'
import {useStageControls} from './StageControls'
import {formatTimecode} from '../../../utils/srtSubtitles'

type Props=CutProps & {resetPreview?:CutProps['seq'];cache:PreviewCache;draft?:boolean;scale:number;setScale:(n:number)=>void;play:(dir?:number)=>void; tick:(n:number)=>void; rate:number; loop:boolean;toggleLoop:()=>void;refresh:number}
export default function Stage(props:Props){
  useEditorShortcuts()
  const {seq:s,media,time,playing,rate,seek,play,tick,registry}=props
  const {scale,setScale,cache,draft,resetPreview}=props
  const [muted,setMuted]=useState(false),[safe,setSafe]=useState(false),[large,setLarge]=useState(false)
  const [view,setView]=useState({w:0,h:0})
  const host=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),engine=useRef<Compositor|null>(null)
  const [error,setError]=useState('')
  const [jobs,jobsChanged]=useState<readonly {path:string;name:string}[]>([])
  const [attempt,retry]=useState(0)
  useEffect(()=>watchMediaProxy(jobsChanged),[])
  const end=durationOf(s)
  const last=useRef(props);last.current=props
  useLayoutEffect(()=>{
    const monitor=host.current!
    const observer=new ResizeObserver(([entry])=>setView({w:entry.contentRect.width,h:entry.contentRect.height}))
    observer.observe(monitor)
    const renderer=new Compositor();engine.current=renderer
    return ()=>{observer.disconnect();renderer.dispose();engine.current=null}
  },[])
  useLayoutEffect(()=>{
    if(!playing)return
    const pool=engine.current!.pool
    pool.startAudio()
    const range=props.loop?playbackWindow(s):{start:0,end}
    const span=range.end-range.start
    if(span<=0){seek(0);return}
    let previous=performance.now()
    let at=last.current.time
    if(props.loop&&(at<range.start||at>=range.end))at=rate>0?range.start:range.end-1/s.fps
    if(at!==last.current.time)tick(at)
    const wrap=(time:number)=>range.start+((time-range.start)%span+span)%span
    let raf=0
    const step=(now:number)=>{
      const t=clockStep(at,(now-previous)/1000,rate,pool.position())
      previous=now
      at=t
      if(props.loop){
        at=wrap(t)
        const next=playbackFrame(at,s.fps,rate>0)
        if(next>=range.end&&rate>0)at=range.start
        tick(next>=range.end?range.start:Math.max(range.start,next))
      }else if((rate>0&&t>=end)||(rate<0&&t<=0)){seek(clamp(t,0,end));return}
      else tick(playbackFrame(t,s.fps,rate>0))
      raf=requestAnimationFrame(step)
    }
    raf=requestAnimationFrame(step)
    return ()=>{cancelAnimationFrame(raf);pool.pause()}
  },[playing,rate,end,s.fps,s.id,s.workArea,props.loop])
  // A transient edit has no cache identity. Keep the last committed frames
  // available for Escape; invalidate once when a real sequence is published.
  useLayoutEffect(()=>{
    if(!draft)cache.sync(s,media,scale,registry)
  },[s,media,scale,registry,cache,draft])
  useLayoutEffect(()=>{
    let current=true
    void engine.current!.render(canvas.current!,resetPreview??s,media,time,registry,scale,playing,rate,!muted,draft?undefined:cache).then(()=>{
      if(current)setError('')
    }).catch(e=>{if(current)setError(e.message)})
    return ()=>{current=false}
  },[s,media,time,registry,scale,playing,rate,muted,props.refresh,attempt,props.loop,draft,resetPreview])
  const fit=Math.max(0,Math.min((view.w-26)/s.width,(view.h-26)/s.height))
  const {pan,zoom,factor,resetZoom,pointer,doubleClick,overlay,gesture,tool}=useStageControls(props,canvas,fit)
  const label={pen:ui("钢笔"),select:'',hand:ui("拖动画面 · 双击复位"),zoom:ui("点击放大 · Alt 缩小"),anchor:ui("移动锚点"),rotate:ui("旋转 · Shift 15°"),razor:'',text:ui("点击输入文字"),rect:ui("矩形"),roundRect:ui("圆角矩形"),ellipse:ui("椭圆")}[tool]
  return <div className={'cut-monitor'+(large?' expanded':'')} onKeyDown={e=>{if(e.key==='Escape')setLarge(false)}}>
    <div className="cut-subhead"><span>{ui("节目 ·")} {s.name}</span>{resetPreview&&<span className="cut-tool-caption">{ui("复位预览 · 已保留关键帧")}</span>}<i/>{label&&<span className="cut-tool-caption">{label}</span>} {s.width} × {s.height}　{s.fps} fps</div>
    <div className="cut-view" ref={host} data-cut-tool={tool} data-cut-gesture={gesture} onPointerDown={pointer} onDoubleClick={doubleClick}>
      <div style={{width:s.width*factor,height:s.height*factor,position:'relative',flex:'none',transform:'translate('+pan.x+'px,'+pan.y+'px)'}}>
        <canvas ref={canvas} data-cut-preview width={1} height={1}/>
        {!s.clips.length&&!s.subtitles.length&&<div className="cut-blank"><Scan size={36} strokeWidth={1.15}/><span>{ui("将素材拖到时间轴，或创建图层")}</span></div>}
        {safe&&<div className="cut-safe"><i/><Crosshair size={14}/></div>}
        {!resetPreview&&overlay}
        {props.penOverlay?.({factor,canvas:canvas.current,pan,zoom})}
      </div>
      {jobs.length>0?<div className="cut-media-state" role="status" onPointerDown={e=>e.stopPropagation()}>
        {jobs.map(job=><div key={job.path}><span>{ui("制作兼容预览 ·")} {job.name}</span>
          <button type="button" onClick={()=>cancelMediaProxy(job.path)}>{ui("取消")}</button></div>)}
      </div>:error&&<div className="cut-media-state" role="alert" onPointerDown={e=>e.stopPropagation()}>
        <div><span>{error}</span><button type="button" onClick={()=>{cache.clear();retryMedia();setError('');retry(n=>n+1)}}>{ui("重试")}</button></div>
      </div>}
    </div>
    <div className="cut-transport">
      <time>{formatTimecode(time)}</time>
      <select title={ui("画面缩放")} value={pan.x||pan.y?"panned":zoom} onChange={e=>resetZoom(+e.target.value)}>
        {(pan.x!==0||pan.y!==0)&&<option value="panned" disabled>{+((zoom*100).toFixed(1))}{ui("% · 平移")}</option>}
        <option value={1}>{ui("适合")}</option>
        {Array.from(new Set([.25,.5,1.5,2,4,8,zoom])).filter(n=>n!==1).sort((a,b)=>a-b).map(z=><option key={z} value={z}>{+((z*100).toFixed(1))}%</option>)}
      </select>
      <i/>
      <button title={ui("回到开头")} onClick={()=>seek(0)}><SkipBack/></button>
      <button title={ui("上一帧  ←")} onClick={()=>seek(time-1/s.fps)}><StepBack/></button>
      <button className="cut-play" data-cut-play title={(playing?ui("暂停"):ui("播放"))+'  '+editorShortcutHint('cut','Space')} onClick={()=>play()}>{playing?<Pause/>:<Play/>}</button>
      <button title={ui("下一帧  →")} onClick={()=>seek(Math.min(end,time+1/s.fps))}><StepForward/></button>
      <button title={ui("末尾")} onClick={()=>seek(end)}><SkipForward/></button>
      <button title={s.workArea?ui("循环播放工作区"):ui("循环播放")} aria-pressed={props.loop} onClick={props.toggleLoop}><Repeat2/></button>
      <i/>
      <select title={ui("预览质量")} value={scale} onChange={e=>setScale(+e.target.value)}>
        <option value={1}>{ui("完整")}</option><option value={.5}>1/2</option><option value={.25}>1/4</option>
      </select>
      <button title={ui("安全框")} aria-pressed={safe} onClick={()=>setSafe(!safe)}><Scan/></button>
      <button title={ui("静音预览")} onClick={()=>setMuted(!muted)}>{muted?<VolumeX/>:<Volume2/>}</button>
      <button title={ui("放大预览")} onClick={()=>setLarge(!large)}>{large?<Minimize/>:<Maximize/>}</button>
    </div>
  </div>
}
