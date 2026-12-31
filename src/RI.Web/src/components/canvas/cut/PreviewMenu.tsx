import { EditorThemeChoices } from '../EditorThemeControls'
import type { EditorTheme } from '../useEditorTheme'
import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useLayoutEffect,useState} from 'react'
import { ChevronDown, Clapperboard, SlidersHorizontal, Trash2 } from 'lucide-react'
import {PreviewCache,budgets,MiB,type Range} from './PreviewCache'
import {useAutoPreview} from './useAutoPreview'
import {secondsList,delayList,type AutoOptions} from './previewPlanner'
import {Compositor} from './render'
import {clearMediaProxies,proxyStatus,type ProxyStatus} from './media'
import {playbackWindow} from './TimelineEdit'
import type {CutProps} from './types'
import './preview-menu.css'

type Status={ranges:Range[];size:number;bytes:number;capacity:number}
export function usePreview(api:CutProps,blocked:boolean,rate:number){
  const {seq,media,registry,notice,playing,time}=api
  const [held,hold]=useState(false)
  const [cache]=useState(()=>new PreviewCache())
  const [stats,update]=useState<Status>({ranges:[],size:0,bytes:0,capacity:0})
  const [scale,setScale]=useState(seq.width>2600 ? .25 : .5)
  const [job,start]=useState<{from:number;count:number}>()
  useLayoutEffect(()=>{
    const refresh=()=>update({ranges:cache.ranges(),size:cache.size,bytes:cache.bytes,capacity:cache.capacity})
    cache.observe(refresh);refresh()
    return ()=>{cache.observe();cache.clear()}
  },[cache])
  const area=playbackWindow(seq)
  const first=Math.ceil(area.start*seq.fps-1e-6),last=Math.ceil(area.end*seq.fps-1e-6)
  const count=Math.max(0,Math.min(last-first,stats.capacity))
  const here=Math.round(time*seq.fps)
  const from=seq.workArea?first:Math.min(Math.max(first,here),last-count)
  const status=useAutoPreview(api,cache,scale,blocked||!!job,held,rate)
  function configure(patch:Partial<AutoOptions>){
    if(!cache.configure({...cache.auto,...patch}))notice(ui("自动缓存设置已应用，未能保存到本机"))
    start(undefined);hold(false);update(s=>({...s}))
  }
  useEffect(()=>{start(undefined);hold(false)},[seq,media,registry,scale,time,playing,blocked])
  useEffect(()=>{
    if(!job||playing||blocked)return
    const engine=new Compositor(true),scratch=document.createElement('canvas')
    const version=cache.version
    const abort=new AbortController()
    let cancelled=false
    // One exact frame at a time. Do not steal an interactive decoder or evict
    // the beginning of the requested range when the work area exceeds budget.
    async function fill(){
      const {from,count}=job!
      for(let i=from;i<from+count;i++){
        if(cancelled||cache.version!==version)return
        if(cache.has(i))cache.paint(i,scratch)
        else{
          await engine.render(scratch,seq,media,i/seq.fps,registry,scale)
          if(cancelled||cache.version!==version)return
          await cache.store(i,scratch,version,undefined,abort.signal)
        }
        if(i%4===0)await new Promise(resolve=>setTimeout(resolve,8))
      }
      if(!cancelled)notice(ui("已缓存 ")+count+ui(" 帧 · ")+(from/seq.fps).toFixed(2)+' – '+((from+count)/seq.fps).toFixed(2)+ui(" 秒"))
    }
    void fill().catch(e=>{if(!cancelled)notice(ui("预览缓存中断 · ")+String(e.message||e))})
      .finally(()=>{if(!cancelled)start(undefined)})
    return ()=>{cancelled=true;abort.abort();engine.dispose();scratch.width=scratch.height=0}
  },[job,playing,blocked,cache,notice])
  return {cache,stats,scale,setScale,job,count,from,status,configure,
    start:()=>{hold(true);start({from,count})},stop:()=>{hold(true);start(undefined)}}
}
type Props={theme:EditorTheme;preview:ReturnType<typeof usePreview>;seq:CutProps['seq'];settings:()=>void;pause:()=>void;notice:CutProps['notice']}
export default function PreviewMenu({theme,preview,seq,settings,pause,notice}:Props){
  const {cache,stats,scale,setScale,job,count,from,start,stop,configure}=preview
  const opt=cache.auto
  const [open,show]=useState(false),[disk,setDisk]=useState<ProxyStatus>()
  const [cleaning,busy]=useState(false)
  useEffect(()=>{
    if(!open)return
    const outside=(e:PointerEvent)=>{if(!(e.target as HTMLElement).closest('.cut-preview-menu'))show(false)}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')show(false)}
    window.addEventListener('pointerdown',outside,true)
    window.addEventListener('keydown',key,true)
    void proxyStatus().then(setDisk).catch(()=>setDisk(undefined))
    return ()=>{window.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',key,true)}
  },[open])
  async function clean(){
    stop();busy(true)
    try{setDisk(await clearMediaProxies());notice(ui("兼容副本已清理"))}
    catch(e){notice(String(e))}
    finally{busy(false)}
  }
  return <div className="cut-preview-menu">
    <button type="button" data-cut-menu aria-expanded={open} title={ui("IR Cut · 设置与预览缓存")}
      onClick={()=>{if(!open)pause();show(!open)}}><Clapperboard/>IR Cut<ChevronDown/></button>
    {open&&<section aria-label={ui("预览与性能")}>
      <button type="button" onClick={()=>{show(false);settings()}}><SlidersHorizontal/>{ui("工程与序列设置")}</button>
      <EditorThemeChoices theme={theme} dismiss={()=>show(false)}/>
      <hr/>
      <label>{ui("预览分辨率")}<select value={scale} onChange={e=>setScale(+e.target.value)}>
        <option value={1}>{ui("完整")}</option><option value={.5}>1/2</option><option value={.25}>1/4</option>
      </select></label>
      <label className="cut-auto-switch">{ui("自动预览缓存")}<input type="checkbox" data-auto-cache checked={opt.enabled}
        onChange={e=>configure({enabled:e.target.checked})}/></label>
      {opt.enabled&&<div className="cut-auto-options">
        <label>{ui("播放时留帧")}<input type="checkbox" data-cache-past checked={opt.past} onChange={e=>configure({past:e.target.checked})}/></label>
        <label>{ui("提前缓存")}<input type="checkbox" data-cache-ahead checked={opt.ahead} onChange={e=>configure({ahead:e.target.checked})}/></label>
        <label>{ui("空闲缓存")}<input type="checkbox" data-cache-idle checked={opt.idle} onChange={e=>configure({idle:e.target.checked})}/></label>
        <label>{ui("缓存范围")}<select data-cache-scope value={opt.scope} onChange={e=>configure({scope:e.target.value==='work'?'work':'near'})}>
          <option value="near">{ui("播放头附近")}</option><option value="work">{ui("仅工作区 B/N")}</option>
        </select></label>
        <label>{ui("预缓存时长")}<select data-cache-seconds value={opt.seconds} disabled={!opt.ahead&&!opt.idle}
          onChange={e=>configure({seconds:+e.target.value})}>{secondsList.map(n=><option key={n} value={n}>{n} {ui("秒")}</option>)}</select></label>
        <label>{ui("空闲延迟")}<select data-cache-delay disabled={!opt.idle} value={opt.delay}
          onChange={e=>configure({delay:+e.target.value})}>{delayList.map(n=><option key={n} value={n}>{n} {ui("秒")}</option>)}</select></label>
      </div>}
      <label>{ui("合成帧内存预算")}<select data-cut-budget value={cache.budget} onChange={e=>{
        if(!cache.resize(+e.target.value))notice(ui("当前预算已应用，未能保存到本机"))
      }}>{budgets.map(n=><option key={n} value={n}>{n?n+' MiB':ui("关闭")}</option>)}</select></label>
      <div data-cut-cache-size>{stats.size} {ui("帧 ·")} {(stats.bytes/MiB).toFixed(1)} / {cache.budget} MiB <span>{ui("命中")} {cache.hits} {ui("次")}</span></div>
      <progress max={Math.max(1,cache.budget*MiB)} value={stats.bytes}/>
      <small>{ui("绿条仅标记可复用的合成帧。可用时长受预算限制，解码器和显存另计。清空后移动播放头或播放即可恢复。")}</small>
      <div>
        <button type="button" data-cut-fill disabled={!count||cleaning} onClick={job?stop:start}>
          {job?ui("停止预缓存"):seq.workArea?ui("缓存工作区"):ui("从播放头附近缓存")}</button>
        <button type="button" data-cut-clear disabled={!stats.size&&!job} onClick={()=>{stop();cache.clear()}}><Trash2/>{ui("清空合成帧")}</button>
      </div>
      {count>0&&<small>{ui("本次")} {(from/seq.fps).toFixed(2)} – {((from+count)/seq.fps).toFixed(2)} {ui("秒，最多")} {stats.capacity} {ui("帧")}</small>}
      <hr/>
      <div>{ui("磁盘兼容副本")}{disk?' · '+(disk.bytes/MiB).toFixed(1)+' MiB':ui(" · 未读取")}
        <button type="button" disabled={!disk?.files||!!disk.running||cleaning||!!job} onClick={()=>void clean()}>{ui("清理副本")}</button>
      </div>
      <small>{ui("仅移除可再生成的媒体副本。原片、工程、自动保存、导出及撤销历史保留。")}</small>
    </section>}
  </div>
}
