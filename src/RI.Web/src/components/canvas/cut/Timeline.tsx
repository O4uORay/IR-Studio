import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Pointer, type ReactNode } from 'react'
import {
  AudioLines, Captions, ChevronDown, ChevronRight, Circle, Copy, Diamond, Eye, EyeOff, Film, Image,
  Layers, Link2, Lock, LockOpen, Magnet, Maximize, Minus, ChartSpline, Plus,
  RotateCcw, RectangleHorizontal, SlidersHorizontal, Timer, Spline, SplitSquareVertical, Square, Trash2, Type, Unlink2
} from 'lucide-react'
import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage.ts'
import type { SubtitleCue } from '../../../utils/srtSubtitles.ts'
import { clamp, durationOf, frame, type Clip, type CutProps, type Ease, type Media, type Sequence, type Track } from './types.ts'
import { evaluate, getValue } from './automation.ts'
import * as op from './timelineOps.ts'
import { keyShape, pathTitle, propertyGroups, shortcutPaths, watch } from './CurveOps.ts'
import * as edit from './TimelineEdit.ts'
import {editorShortcutHint,useEditorShortcuts} from '../../../utils/editorShortcuts.ts'
import { markKeys, markGroup, useGroups } from './CurveSelection.ts'
import { CurveField } from './CurveFields.tsx'
import CurveGraph from './CurveGraph.tsx'
import Waveform from './Waveform.tsx'
import {keyIcon,propertyDefault} from './propertyReset'
import type {usePropertyReset} from './usePropertyReset'
import './timeline.css'
import {razorCursor} from './razorCursor'
import './razor-cursor.css'

const lanes=[3,2,1,0]
const glyph={ video:Film, audio:AudioLines, image:Image, text:Type, rect:RectangleHorizontal, ellipse:Circle, solid:Square, adjustment:Layers }
const easeLabels:Record<Ease,string>={linear:'线性',in:'缓入',out:'缓出',both:'缓入缓出',hold:'保持',bezier:'贝塞尔'}
const stationary=['x','y','scaleX','scaleY','rotation','opacity']
const clock=(time:number,fps:number)=>{
  const n=Math.max(0,Math.round(time*fps)), f=Math.round(fps)
  return [Math.floor(n/(3600*f)),Math.floor(n/(60*f))%60,Math.floor(n/f)%60,n%f].map(i=>String(i).padStart(2,'0')).join(':')
}
function prefs(key:string,initial:number) {
  try { const value=Number(localStorage.getItem('ir.cut.'+key)); return Number.isFinite(value)&&value>0?value:initial }
  catch { return initial }
}
function store(key:string,n:number){try{localStorage.setItem('ir.cut.'+key,String(n))}catch{/* optional */}}
type Action={name:string;run:()=>void;hot?:string;danger?:boolean}
type Drag=(e:PointerEvent)=>void

function Tool({label,children,on,disabled,action}:{label:string;children:ReactNode;on?:boolean;disabled?:boolean;action:()=>void}) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} aria-pressed={on} onClick={action}>{children}</button>
}

function label(c:Clip){return c.kind==='text' ? c.text.content : c.name}
function clipPaths(c:Clip,paths:string[]){
  const keys=Object.keys(c.keys).filter(p=>c.keys[p].length>0)
  const valid=paths.filter(p=>getValue(c,p)!==undefined)
  return valid.length?valid:keys.length?keys:c.kind==='audio'?['volume','pan']:c.kind==='adjustment'?['opacity']:stationary
}
function trackItems(cs:Clip[],i:number){return cs.filter(c=>c.track===i)}
function divisions(px:number,fps:number){
  const goal=78/px
  return [1/fps,2/fps,5/fps,10/fps,15/fps,1,2,5,10,15,30,60,120,300,600,1200,3600,7200].find(t=>t>=goal)??14400
}

// Static poster URLs can contain large data URIs. Format them only when the
// clip, zoom or source changes, never on every playback tick.
const ClipFace=memo(function ClipFace({c,m,w}:{c:Clip;m?:Media;w:number}){
  const Glyph=glyph[c.kind]
  const poster=c.kind==='audio'?undefined:m?.thumb||(m?.kind==='image'?m.mediaUrl:undefined)
  return <>
    {poster&&w>16&&<div className="ict-film" style={{backgroundImage:'url('+JSON.stringify(poster)+')'}}/>}
    {w>16&&<span className="ict-block-title">
      <Glyph size={12}/>{c.link&&<Link2 size={12}/>}{c.speed!==1&&<b>{c.speed}×</b>}
      <span>{label(c)}</span>
      {c.effects.length>0&&w>68&&<em>ƒx</em>}
      {Object.keys(c.keys).length>0&&w>78&&<Diamond size={10} fill="currentColor"/>}
    </span>}
  </>
})

// Keep pointer updates local to the hovered clip. Resolve preview and press
// from the same lane-relative coordinate, including scroll and live zoom.
function RazorSurface({item,resolve,px,fps,cut,secondsAt}:{item:Clip|SubtitleCue;secondsAt:(x:number)=>number;resolve:(clientX:number,alt:boolean)=>number|undefined;px:number;fps:number;cut:(at:number)=>void}){
  const [pointer,hover]=useState<{clientX:number;alt:boolean}>()
  const over=!!pointer
  useEffect(()=>{
    if(!over)return
    const alt=(e:KeyboardEvent)=>{if(e.key==='Alt')hover(p=>p&&{...p,alt:e.altKey})}
    const clear=()=>hover(undefined)
    window.addEventListener('keydown',alt)
    window.addEventListener('keyup',alt)
    window.addEventListener('blur',clear)
    return ()=>{window.removeEventListener('keydown',alt);window.removeEventListener('keyup',alt);window.removeEventListener('blur',clear)}
  },[over])
  const preview=pointer&&resolve(pointer.clientX,pointer.alt)
  const start='track' in item?item.start:item.startSec
  const stop='track' in item?op.end(item):item.endSec
  const move=(e:Pointer)=>hover({clientX:e.clientX,alt:e.altKey})
  return <div className="ict-blade" style={razorCursor(pointer?.clientX,preview,px,secondsAt)} onPointerEnter={move} onPointerMove={move} onPointerLeave={()=>hover(undefined)}
    onPointerCancel={()=>hover(undefined)} onPointerDown={e=>{
      if(e.button!==0)return
      e.preventDefault();e.stopPropagation()
      const at=resolve(e.clientX,e.altKey)
      if(at!==undefined)cut(at)
    }}>
    {preview!==undefined&&<i data-razor-time={preview} className="ict-razor-line" style={{left:(preview-start)*px}}>
      {((preview-start)*px>96||(stop-preview)*px>109)&&<b style={(preview-start)*px>96?{right:10}:{left:23}}>{clock(preview,fps)}</b>}
    </i>}
  </div>
}

export default function Timeline(api:CutProps & {waveDraft?:Sequence|null;reset?:ReturnType<typeof usePropertyReset>}){
  const {seq:s,media,time,selected,playing,select,seek,commit,notice,drop,previewDraft}=api
  const bindings=useEditorShortcuts()
  const hint=useMemo(()=>{
    const labels=new Map<string,string>()
    return (stroke:string)=>{
      if(!labels.has(stroke))labels.set(stroke,editorShortcutHint('cut',stroke))
      return labels.get(stroke)!
    }
  },[bindings])
  const english=useInterfaceLanguage()==='en'
  const t=(zh:string,en:string)=>english?en:zh
  const area=useRef<HTMLDivElement>(null)
  const holder=useRef<HTMLElement>(null)
  const head=useRef<HTMLDivElement>(null)
  const [headWidth,setHeadWidth]=useState(()=>clamp(prefs('head',184),184,680))
  const [size,setSize]=useState({head:headWidth,w:920})
  const [freeScale,unlink]=useState<Record<string,boolean>>({})
  const [graph,setGraph]=useState(false)
  const [waveform,showWaveform]=useState<Record<string,boolean>>({})
  const [markerEntry,renameMarker]=useState('')
  const [marquee,showMarquee]=useState<edit.Groups>()
  const [draggedKeys,showDragged]=useState<edit.Groups>()
  const keyRef=useRef({key:'',time:0,id:''})
  const [scroll,setScroll]=useState(0)
  const [px,setPx]=useState(()=>clamp(prefs('pps',69),.1,2000))
  const [heights,setHeights]=useState(()=>[0,1,2,3,4].map(i=>clamp(prefs('track'+i,[66,46,42,34,30][i]),28,160)))
  const [level,setLevel]=useState(-1)
  const razor=api.tool==='razor'
  const blade=useMemo(()=>razor?edit.razorTarget(s):null,[razor,s])
  const [snap,setSnap]=useState(true)
  const [expanded,expand]=useState<Record<string,string[]>>({})
  const mark=markKeys
  const [draft,preview]=useState<Sequence|null>(null)
  const [guide,setGuide]=useState<{x:number;lane?:number;bad?:boolean}|null>(null)
  const [box,setBox]=useState<CSSProperties|null>(null)
  const [menu,setMenu]=useState<{x:number;y:number;items:Action[]}|null>(null)
  const [rename,setRename]=useState(-1)
  const [cueId,setCueId]=useState('')
  const stop=useRef<null|(()=>void)>(null)
  const clipboard=useRef<op.Bundle|op.Point[]|null>(null)
  const seq=draft||s
  const waveSeq=draft||(api.waveDraft?.id===s.id?api.waveDraft:s)
  const audioDraft=useMemo(()=>waveSeq!==seq?new Map(waveSeq.clips.map(c=>[c.id,c])):undefined,[waveSeq,seq])
  const active=s.clips.find(c=>c.id===selected[0])
  const sub=s.subtitles.find(c=>c.id===selected[0])
  const primary=seq.clips.find(c=>c.id===selected[0])
  const group=useMemo(()=>op.linked(s.clips,selected),[s.clips,selected])
  const mediaById=useMemo(()=>new Map(media.map(m=>[m.id,m])),[media])
  const locked=active?!op.unlocked(s,group):!!sub&&s.subLocked
  const groupMarks=useGroups(s.clips,active?.id)
  const displayMarks=marquee??draggedKeys??groupMarks
  const marked=active?groupMarks.get(active.id)??[]:[]
  const showGraph=!!active&&graph
  const duration=useMemo(()=>durationOf(seq),[seq])
  const details=showGraph||seq.clips.some(c=>expanded[c.id])
  const minHead=details?245:english?206:184
  const actualHead=clamp(headWidth,minHead,Math.max(minHead,Math.round(size.w*.6)))
  const view=Math.max(1,size.w-size.head)
  const lastTag=seq.markers?.at(-1)?.time??0
  const width=Math.max(view,Math.round(Math.max(duration,lastTag)*px+view*.7),Math.round(12*px))
  const step=divisions(px,s.fps)
  const line=time*px
  const limit=1/s.fps
  const frameAt=(sec:number)=>Math.max(0,frame(sec,s.fps))
  const secondsAt=(x:number)=>(x-(area.current?.getBoundingClientRect().left??0)+(area.current?.scrollLeft??0)-size.head)/px
  const fromX=(x:number)=>frameAt(secondsAt(x))
  function jump(x:number){seek(frameAt(x))}
  function choose(ids:string[]){mark({id:'',points:[]});select(ids)}
  function markMany(groups:edit.Groups,prefer?:string){
    const first=prefer&&groups.has(prefer)?prefer:groups.keys().next().value
    if(first&&first!==active?.id)select([first])
    markGroup(groups,first)
  }
  function guarded(run:()=>void){try{run()}catch(err){notice(err instanceof Error?err.message:String(err))}}
  function apply(run:()=>op.Edit){
    guarded(()=>{const next=run(); if(next.seq!==s)commit(next.seq);choose(next.ids)})
  }
  function track(i:number,change:Partial<Track>,key?:string){commit(op.updateTrack(s,i,change),key)}
  function open(id:string,paths:string[]=[]){expand(old=>({...old,[id]:paths}))}
  function close(id:string){expand(old=>{const next={...old};delete next[id];return next});mark({id:'',points:[]})}
  function toggleWave(c:Clip){
    showWaveform(old=>({...old,[c.track]:!old[c.track]}))
    open(c.id,['volume'])
    setGraph(false)
  }
  function saveKeys(c:Clip,gone:op.Point[],add:op.Point[]){
    if(s.tracks[c.track].locked)return notice(tr('轨道已锁定'))
    commit(op.editKeys(s,c,gone,add))
    mark({id:c.id,points:add})
    if(add.length&&!expanded[c.id])open(c.id)
  }
  function changeEase(c:Clip,points:op.Point[],ease:Ease,groups:edit.Groups=groupMarks){
    if(!points.length&&!groups.size)return notice(t('请先选中关键帧','Select keyframes first'))
    guarded(()=>{
      const chosen=groups.size?groups:new Map([[c.id,points]])
      commit(edit.easeSelection(s,chosen,ease))
      if(!expanded[c.id])open(c.id)
      if(ease==='bezier'&&!api.curveVisible)api.toggleCurve?.()
    })
  }
  function toggleGraph(){
    if(!active)return notice(t('请选择有关键帧的片段','Select an animated clip'))
    setGraph(!graph)
  }
  function resizeHead(e:Pointer){
    const start=e.clientX,w=actualHead
    let next=w
    drag(e,ev=>{
      next=clamp(w+ev.clientX-start,minHead,Math.max(minHead,Math.min(680,size.w*.6)))
      setHeadWidth(next)
    },()=>store('head',next),()=>setHeadWidth(w))
  }
  function remove(ripple=false){
    if(groupMarks.size)return guarded(()=>{
      commit(edit.deleteSelection(s,groupMarks));mark({id:'',points:[]})
    })
    apply(()=>op.removeSelection(s,selected,ripple))
  }
  function copy(cut=false){
    if(!active&&!sub)return
    if(groupMarks.size>1)return notice(tr("请逐个片段复制关键帧"))
    clipboard.current=marked.length?marked:op.bundle(s,selected)
    if(cut)remove()
    else notice(marked.length?t('已复制关键帧','Copied keyframes'):t('已复制片段','Copied clips'))
  }
  function paste(){
    const b=clipboard.current
    if(!b)return
    if(!Array.isArray(b))return apply(()=>op.pasteBundle(s,b,time,media))
    if(!active)return
    guarded(()=>{
      for(const p of b)op.pointAt(active,p.path,0)
      const start=Math.min(...b.map(p=>p.key.t))
      const moved=op.retime(b,time-active.start-start,active.duration)
      if(moved.some(p=>p.key.t<-1e-6||p.key.t>active.duration+1e-6))throw Error(t('片段时长不足','Clip too short'))
      saveKeys(active,[],moved)
    })
  }
  function duplicate(){apply(()=>op.pasteBundle(s,op.bundle(s,selected),time,media,true))}
  const split=(at=time,ids=selected)=>apply(()=>op.splitSelection(s,ids,at))
  function zoom(value:number,anchor=time){
    const scale=clamp(value,.1,Math.min(2000,15000000/Math.max(1,duration)))
    const pixel=anchor*px-scroll
    setPx(scale);store('pps',scale)
    requestAnimationFrame(()=>{if(area.current)area.current.scrollLeft=anchor*scale-(pixel>=0&&pixel<=view?pixel:view/2)})
  }
  useLayoutEffect(()=>{
    const root=area.current
    if(!root||showGraph)return
    const observer=new ResizeObserver(()=>setSize({head:head.current?.offsetWidth||headWidth,w:root.clientWidth}))
    observer.observe(root)
    if(head.current)observer.observe(head.current)
    return ()=>observer.disconnect()
  },[showGraph])
  useEffect(()=>{
    const el=area.current
    if(!el)return
    const onWheel=(e:WheelEvent)=>{
      if(e.ctrlKey||e.altKey){e.preventDefault();zoom(px*(e.deltaY<0?1.18:1/1.18),fromX(e.clientX))}
      else if(e.shiftKey&&e.deltaY){e.preventDefault();el.scrollLeft+=e.deltaY}
    }
    el.addEventListener('wheel',onWheel,{passive:false})
    return ()=>el.removeEventListener('wheel',onWheel)
  })
  useEffect(()=>{
    const el=area.current
    if(!el||!playing)return
    if(line<el.scrollLeft||line>el.scrollLeft+view-15)el.scrollLeft=Math.max(0,line-view*.15)
  },[line,playing,view])
  useEffect(()=>{
    const reveal=(e:Event)=>{
      const {id,path}=(e as CustomEvent<{id:string;path?:string}>).detail
      open(id,path?[path]:[])
      mark({id,path,points:[]})
    }
    window.addEventListener('cut-reveal-keys',reveal)
    return ()=>window.removeEventListener('cut-reveal-keys',reveal)
  },[])
  useEffect(()=>{
    expand({});mark({id:'',points:[]});setGraph(false);setLevel(-1);showWaveform({});renameMarker('');setMenu(null);setCueId('')
    if(area.current)area.current.scrollLeft=0
    return ()=>stop.current?.()
  },[s.id])
  useEffect(()=>{
    if(!active||!expanded[active.id])return
    const el=area.current
    const rows=Array.from(el?.querySelectorAll<HTMLElement>('[data-cut-keyrow]')??[]).filter(row=>row.dataset.owner===active.id)
    if(!el||!rows?.length||showGraph)return
    const first=rows[0].getBoundingClientRect(),last=rows[rows.length-1].getBoundingClientRect(),bounds=el.getBoundingClientRect()
    if(first.top<bounds.top+45||last.bottom>bounds.bottom-8)
      el.scrollTop+=Math.min(first.top-bounds.top-58,last.bottom-bounds.bottom+10)
  },[active?.id,expanded,showGraph])
  useLayoutEffect(()=>{
    const host=area.current
    if(!host||!active||!waveform[active.track]||showGraph)return
    const detail=host.querySelector<HTMLElement>('[data-wave-track="'+active.track+'"]')
    if(!detail)return
    const bounds=host.getBoundingClientRect(),row=detail.getBoundingClientRect()
    if(row.bottom>bounds.bottom-8)host.scrollTop+=row.bottom-bounds.bottom+8
    else if(row.top<bounds.top+50)host.scrollTop+=row.top-bounds.top-50
  },[active?.track,waveform,expanded,showGraph])
  useEffect(()=>{
    function keyboard(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||stop.current||document.querySelector('[data-draft-list]'))return
      const target=e.target as HTMLElement
      if(target?.closest?.('input:not([type=range]):not([type=checkbox]):not([type=color]),textarea,select,[contenteditable=true],.cut-modal,[aria-modal=true]:not(.ir-cut),[data-cut-modal]'))return
      const key=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey
      if(menu){setMenu(null);if(key==='escape'){e.preventDefault();return}}
      if(e.altKey&&ctrl&&key==='b'){
        if(group.length){
          const start=Math.min(...group.map(c=>c.start)),end=Math.max(...group.map(c=>op.end(c)))
          commit({...s,workArea:{start,end}})
        }else if(sub)commit({...s,workArea:{start:sub.startSec,end:sub.endSec}})
        else notice(t('请先选择片段','Select a clip'))
        e.preventDefault();e.stopPropagation();return
      }
      if(e.altKey&&!['[',']'].includes(key))return
      if(!ctrl&&!e.altKey&&(key==='pageup'||key==='pagedown')){
        jump(clamp(time+(key==='pageup'?-1:1)*(e.shiftKey?10:1)/s.fps,0,duration))
      }else if(!ctrl&&!e.altKey&&(e.code==='NumpadMultiply'||key==='*')){
        if(!e.repeat)guarded(()=>commit(edit.setMarker(s,time)))
      }else if(!ctrl&&!e.altKey&&!e.shiftKey&&(key==='b'||key==='n')){
        if(!e.repeat)guarded(()=>commit(edit.setWorkArea(s,key==='b'?'in':'out',time)))
      }else if(!ctrl&&!e.altKey&&!e.shiftKey&&(key==='i'||key==='o')&&(active||sub)){
        jump(active?(key==='i'?active.start:op.end(active)):key==='i'?sub!.startSec:sub!.endSec)
      }else if(!ctrl&&(key==='['||key===']')&&active){
        if(!e.repeat)guarded(()=>commit(edit.alignToCursor(s,selected,key==='['?'in':'out',e.altKey,time,media)))
      }else if(!ctrl&&!e.altKey&&!e.shiftKey&&key==='l'&&active){
        if(e.repeat)return
        if(!mediaById.get(active.mediaId??'')?.hasAudio)return notice(t('该片段没有音频','No sound in this clip'))
        const now=performance.now(),double=!!(e as KeyboardEvent&{cutDouble?:boolean}).cutDouble||keyRef.current.id===active.id&&keyRef.current.key==='l'&&now-keyRef.current.time<470
        keyRef.current={key:double?'':key,time:now,id:active.id}
        if(double)toggleWave(active)
        else if(expanded[active.id]?.join()==='volume')close(active.id)
        else open(active.id,['volume'])
        setGraph(false)
      }else if(key==='f9'&&active){
        if(!e.repeat)changeEase(active,marked,e.shiftKey?(ctrl?'out':'in'):'both')
      }else if(key==='f3'&&e.shiftKey){
        if(!e.repeat)toggleGraph()
      }else if(ctrl){
        if(target?.closest?.('.cut-inspector,.cut-bin,.ci-effects,.cut-curves'))return
        if(key==='k')split()
        else if(key==='x'&&e.shiftKey){
          if(!e.repeat){
            if(groupMarks.size)notice(t('请先取消关键帧选择，再波纹删除片段','Deselect keyframes before ripple deleting clips'))
            else remove(true)
          }
        }else if(key==='x'||key==='c')copy(key==='x')
        else if(key==='v')paste()
        else if(key==='d')duplicate()
        else return
      }else if(key==='delete'||key==='backspace'){
        if(target?.closest?.('.cut-inspector,.cut-bin,.ci-effects,.cut-curves'))return
        remove(e.shiftKey)
      }else if(active&&['p','s','r','t','a','e','u','m','f'].includes(key)){
        if(e.repeat)return
        const now=performance.now()
        const double=!!(e as KeyboardEvent&{cutDouble?:boolean}).cutDouble||(key==='u'||key==='m')&&keyRef.current.id===active.id&&keyRef.current.key===key&&now-keyRef.current.time<470
        keyRef.current={key:double?'':key,time:now,id:active.id}
        const paths=shortcutPaths(active,s,double?key+key:key)
        if(!paths.length){
          if(key==='u')notice(t(double?tr("没有修改过的属性"):tr("还没有添加关键帧"),'No animated or modified properties'))
          if(key==='m'||key==='f')notice(t('片段尚无蒙版','No mask on this clip'))
          if(key==='e')notice(t('片段尚无效果','No effects on this clip'))
          return
        }
        const was=expanded[active.id]
        if(e.shiftKey&&was){
          const all=clipPaths(active,was)
          const next=paths.every(p=>all.includes(p))?all.filter(p=>!paths.includes(p)):Array.from(new Set(all.concat(paths)))
          if(next.length)open(active.id,next);else close(active.id)
        }else if(!double&&was&&clipPaths(active,was).join()===paths.join())close(active.id)
        else open(active.id,paths)
        mark({id:active.id,path:paths[0],points:[]})
        if(graph)setGraph(false)
      }else if(key==='escape'){
        if(level!==-1)setLevel(-1)
        else if(razor)api.setTool?.('select')
        else if(graph)setGraph(false)
        else if(marked.length)mark({id:'',points:[]})
        else choose([])
      }else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown',keyboard)
    return ()=>window.removeEventListener('keydown',keyboard)
  })

  function display(next:Sequence|null){preview(next);previewDraft?.(next)}
  function drag(e:Pointer,move:Drag,done?:Drag,cancel?:()=>void){
    e.stopPropagation();e.preventDefault()
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    holder.current?.focus({preventScroll:true})
    stop.current?.()
    const cleanup=()=>{
      window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up)
      window.removeEventListener('pointercancel',abort);window.removeEventListener('blur',abort)
      window.removeEventListener('keydown',esc,true)
      stop.current=null;display(null);setBox(null);setGuide(null);showMarquee(undefined);showDragged(undefined)
    }
    const abort=()=>{cleanup();cancel?.()}
    const esc=(ev:KeyboardEvent)=>{if(ev.key==='Escape'){abort();ev.stopPropagation()}}
    const up=(ev:PointerEvent)=>{cleanup();done?.(ev)}
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',up)
    window.addEventListener('pointercancel',abort);window.addEventListener('blur',abort);window.addEventListener('keydown',esc,true)
    stop.current=abort
  }
  function sizeRow(e:Pointer,i:number){
    const y=e.clientY,h=heights[i]
    let next=h
    drag(e,ev=>{
      next=clamp(h+ev.clientY-y,28,i===4?85:160)
      setHeights(heights.map((v,k)=>k===i?next:v))
    },()=>store('track'+i,next),()=>setHeights(heights))
  }
  function scrub(e:Pointer){
    if(e.button!==0)return
    const targets=(s.markers??[]).map(m=>m.time)
    const move=(ev:PointerEvent)=>{
      const t=fromX(ev.clientX)
      jump(t+op.snapOffset([t],targets,snap&&!ev.altKey?6/px:0).delta)
    }
    move(e.nativeEvent);drag(e,move)
  }
  function moveMark(e:Pointer,id:string,original:number){
    if(e.button!==0)return
    const targets=edit.timelineTargets({...s,markers:s.markers?.filter(m=>m.id!==id)})
    let next:Sequence|undefined,bad=''
    drag(e,ev=>{
      if(!next&&Math.abs(ev.clientX-e.clientX)<3)return
      const desired=original+(ev.clientX-e.clientX)/px
      const magnet=op.snapOffset([desired],targets,snap&&!ev.altKey?7/px:0)
      try{
        next=edit.setMarker(s,desired+magnet.delta,id)
        preview(next);bad='';setGuide({x:Math.max(0,desired+magnet.delta)})
      }catch(error){next=undefined;bad=(error as Error).message;setGuide({x:desired,bad:true})}
    },()=>{if(bad)notice(bad);else if(next&&next!==s)commit(next);else jump(original)})
  }
  function moveRange(e:Pointer,side:'in'|'out'|'move'){
    if(e.button!==0)return
    const start=edit.playbackWindow(s)
    const original=side==='out'?start.end:start.start
    const targets=edit.timelineTargets(s)
    let next:Sequence|undefined
    drag(e,ev=>{
      const desired=original+(ev.clientX-e.clientX)/px
      const magnet=op.snapOffset([desired],targets,snap&&!ev.altKey?7/px:0)
      const constrained=side==='in'?Math.min(start.end-limit,desired+magnet.delta):
        side==='out'?Math.max(start.start+limit,desired+magnet.delta):desired+magnet.delta
      next=edit.setWorkArea(s,side,constrained)
      preview(next)
    },()=>{if(next)commit(next)})
  }
  function frameBox(e:Pointer,path?:string){
    if(e.button!==0)return
    const grid=area.current!,rect=grid.getBoundingClientRect()
    const x0=e.clientX-rect.left+grid.scrollLeft,y0=e.clientY-rect.top+grid.scrollTop
    const start=fromX(e.clientX),extend=e.shiftKey
    const visible:edit.Location[]=[]
    const boxes:{left:number;right:number;top:number;bottom:number;id:string}[]=[]
    // Collect actual positions including the inset first frame. No repeated layout
    // queries on pointermove and no rounding to a whole frame across a thin box.
    grid.querySelectorAll<HTMLElement>('[data-cut-keyrow]').forEach(row=>{
      const c=s.clips.find(c=>c.id===row.dataset.owner)
      if(!c||s.tracks[c.track].locked)return
      const paths=JSON.parse(row.dataset.cutPaths??'[]') as string[]
      const byTime=new Map<number,op.Point[]>()
      for(const p of paths)for(const key of c.keys[p]??[]){
        const at=Math.round(key.t*1e6),items=byTime.get(at)??[]
        items.push({path:p,key});byTime.set(at,items)
      }
      const bounds=row.getBoundingClientRect()
      const y=bounds.top+bounds.height/2-rect.top+grid.scrollTop
      for(const points of byTime.values())visible.push({id:c.id,x:size.head+Math.max(7,(c.start+points[0].key.t)*px),y,points})
    })
    if(!path)grid.querySelectorAll<HTMLElement>('[data-cut-clip]').forEach(block=>{
      const r=block.getBoundingClientRect()
      boxes.push({id:block.dataset.cutClip!,left:r.left,right:r.right,top:r.top,bottom:r.bottom})
    })
    let moved=false,hitKeys:edit.Groups=new Map()
    drag(e,ev=>{
      const x=ev.clientX-rect.left+grid.scrollLeft,y=ev.clientY-rect.top+grid.scrollTop
      if(!moved&&Math.hypot(x-x0,y-y0)<3)return
      moved=true
      setBox({left:Math.min(x0,x),top:Math.min(y0,y),width:Math.abs(x0-x),height:Math.abs(y0-y)})
      hitKeys=edit.selectKeysInBox(visible,x0,y0,x,y)
      if(extend&&hitKeys.size)hitKeys=edit.mergeGroups(groupMarks,hitKeys)
      showMarquee(hitKeys)
    },ev=>{
      if(!moved){jump(start);if(!extend){if(path)mark({id:'',points:[]});else choose([])}return}
      if(hitKeys.size||path){
        if(hitKeys.size||!extend)markMany(hitKeys,active?.id)
        return
      }
      const ids=boxes.filter(b=>b.right>=Math.min(ev.clientX,e.clientX)&&b.left<=Math.max(ev.clientX,e.clientX)&&
        b.bottom>=Math.min(ev.clientY,e.clientY)&&b.top<=Math.max(ev.clientY,e.clientY)).map(b=>b.id)
      choose(op.linked(s.clips,extend?[...selected,...ids]:ids).map(c=>c.id))
    })
  }
  function shift(e:Pointer,item:Clip|SubtitleCue,edge=''){
    if(e.button!==0)return
    if(razor){e.stopPropagation();return}
    const cue='startSec'in item?item:undefined
    const c='track'in item?item:undefined
    const at=fromX(e.clientX),id=item.id
    const add=!cue&&(e.shiftKey||e.ctrlKey||e.metaKey)
    holder.current?.focus({preventScroll:true})
    if(add&&selected.includes(id)){
      const remove=op.linked(s.clips,[id]).map(x=>x.id)
      choose(selected.filter(x=>!remove.includes(x)));e.stopPropagation();return
    }
    const cs=c?op.linked(s.clips,[id,...(add||selected.includes(id)&&!edge?selected:[])]):[]
    const ids=op.orderedIds(id,cs)
    choose(ids)
    const start=cue?.startSec??c!.start, end=cue?.endSec??op.end(c!)
    if(!playing&&(time<start||time>=end))jump(at)
    if(cue?s.subLocked:!op.unlocked(s,cs)){e.stopPropagation();return}
    const targets=[time,...edit.timelineTargets(s,new Set(ids))]
    let next:Sequence|undefined, bad='', moved=false
    drag(e,ev=>{
      if(!moved&&Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<4)return
      moved=true
      const dt=fromX(ev.clientX)-at
      const points=edge==='in'?[start+dt]:edge==='out'?[end+dt]:[start+dt,end+dt]
      const magnet=op.snapOffset(points,targets,snap&&!ev.altKey?7/px:0)
      const dx=frame(dt+magnet.delta,s.fps)
      const hovered=document.elementFromPoint(ev.clientX,ev.clientY)?.closest<HTMLElement>('[data-track]')?.dataset.track
      const lane=hovered===undefined?c?.track:Number(hovered)
      try{
        if(cue)next=op.moveCue(s,cue,edge,dx)
        else if(c&&(edge==='fadeIn'||edge==='fadeOut')){
          const length=c[op.fadeField(c,edge)]+dt*(edge==='fadeIn'?1:-1)
          next=op.setFade(s,c,edge,length)
        }
        else if(edge==='in'||edge==='out')next=op.trimClips(s,cs,edge,dx,media)
        else if(c)next=op.moveClips(s,cs,dx,(lane??c.track)-c.track)
        bad='';display(next??null);setGuide(magnet.line===undefined?null:{x:magnet.line})
      }catch(err){
        next=undefined;bad=(err as Error).message;display(null);setGuide({x:Math.max(0,start+dx),lane,bad:true})
      }
    },()=>{
      if(bad)notice(bad)
      else if(next&&next!==s)commit(next)
      else if(!moved&&!add&&cs.length>1)choose(op.orderedIds(id,op.linked(cs,[id])))
    })
  }
  function shiftKey(e:Pointer,c:Clip,stack:op.Point[]){
    if(e.button!==0||s.tracks[c.track].locked)return
    const old=groupMarks.get(c.id)??[]
    const includes=(p:op.Point)=>stack.some(k=>op.sameKey(k,p))
    const has=old.some(includes),more=e.shiftKey||e.ctrlKey
    const groups=has||more?new Map(groupMarks):new Map<string,op.Point[]>()
    const points=has?(more?old.filter(p=>!includes(p)):old):[...(more?old:[]),...stack]
    if(points.length)groups.set(c.id,points);else groups.delete(c.id)
    markMany(groups,c.id);jump(c.start+stack[0].key.t)
    if(!points.length||more&&has)return
    const targets=(s.markers??[]).map(m=>m.time)
    const pivots=s.clips.flatMap(v=>groups.get(v.id)?.map(p=>v.start+p.key.t)??[])
    let next:ReturnType<typeof edit.moveSelection>|undefined,bad=''
    drag(e,ev=>{
      if(!next&&Math.abs(ev.clientX-e.clientX)<3)return
      const dt=frame((ev.clientX-e.clientX)/px,s.fps)
      const magnet=op.snapOffset(pivots.map(t=>t+dt),targets,snap&&!ev.altKey?7/px:0)
      try{
        next=edit.moveSelection(s,groups,dt+magnet.delta,e.altKey)
        bad='';display(next.seq);showDragged(next.groups);setGuide(magnet.line===undefined?null:{x:magnet.line})
      }catch(error){
        next=undefined;bad=(error as Error).message;display(null);showDragged(undefined);setGuide(null)
      }
    },()=>{
      if(bad)notice(bad)
      if(next&&next.seq!==s){commit(next.seq);markMany(next.groups,c.id)}
    })
  }
  function showMenu(e:React.MouseEvent,items:Action[]){
    e.stopPropagation();e.preventDefault()
    const root=holder.current!.closest('.ir-cut')?.getBoundingClientRect()
    setMenu({x:clamp(e.clientX,root?.left??0,(root?.right??window.innerWidth)-208),y:clamp(e.clientY-12,Math.max(4,root?.top??0),(root?.bottom??window.innerHeight)-items.length*27-18),items})
  }
  useEffect(()=>{
    if(!menu)return
    const outside=(ev:PointerEvent)=>{if(!(ev.target as HTMLElement)?.closest('.ict-menu'))setMenu(null)}
    window.addEventListener('pointerdown',outside,true)
    return ()=>window.removeEventListener('pointerdown',outside,true)
  },[menu])
  const menuFor=(e:React.MouseEvent,c:Clip)=>{
    const ids=op.orderedIds(c.id,op.linked(s.clips,selected.includes(c.id)?selected:[c.id]))
    choose(ids)
    const list:Action[]=[
      {name:t('在播放头分割','Split at playhead'),hot:hint('Ctrl+K'),run:()=>split(time,ids)},
      {name:t('复制','Copy'),hot:hint('Ctrl+C'),run:()=>{clipboard.current=op.bundle(s,ids)}},
      {name:t('创建副本','Duplicate'),hot:hint('Ctrl+D'),run:()=>apply(()=>op.pasteBundle(s,op.bundle(s,ids),time,media,true))},
      {name:t('显示动画属性','Animation'),hot:hint('U'),run:()=>open(c.id)},
    ]
    if(c.kind!=='audio'){
      list.push({name:t('添加效果','Add effect'),run:()=>api.openEffects?api.openEffects(c.id,e.clientX,e.clientY):window.dispatchEvent(new CustomEvent('cut-open-effects',{detail:{id:c.id,x:e.clientX,y:e.clientY}}))})
      if(c.kind==='image')list.push({name:t('人物抠图','Cut out subject'),run:()=>api.openCutout?api.openCutout(c.id):window.dispatchEvent(new CustomEvent('cut-cutout',{detail:{id:c.id}}))})
    }
    if(mediaById.get(c.mediaId??'')?.hasAudio){
      list.push({name:waveform[c.track]?t('折叠波形','Collapse waveform'):t('展开波形','Expand waveform'),hot:hint('LL'),run:()=>toggleWave(c)})
    }
    if(c.kind==='video'&&media.find(m=>m.id===c.mediaId)?.hasAudio){
      list.push({name:t('分离音频','Separate audio'),run:()=>apply(()=>op.separateAudio(s,c,media))})
      list.push({name:c.muted?t('恢复原声','Restore audio'):t('关闭原声','Mute audio'),run:()=>{if(!s.tracks[c.track].locked)commit(op.withClip(s,{...c,muted:!c.muted}))}})
    }
    if(c.link||ids.length>1)list.push({name:c.link?t('解除链接','Unlink'):t('链接片段','Link clips'),run:()=>apply(()=>op.toggleLink(s,ids))})
    if(c.kind==='video'||c.kind==='audio'){
      list.push({name:t('片段速度','Speed')+' · '+c.speed+'×',run:()=>showMenu(e,[.25,.5,.75,1,1.25,1.5,2,3,4].map(v=>({name:v+'×',run:()=>apply(()=>op.changeSpeed(s,c,v))})))})
    }
    list.push({name:t('波纹删除','Ripple delete'),hot:hint('Ctrl+Shift+X'),run:()=>apply(()=>op.removeSelection(s,ids,true))},
      {name:tr('删除'),hot:hint('Delete'),danger:true,run:()=>apply(()=>op.removeSelection(s,ids,false))})
    showMenu(e,list)
  }


  function handles(item:Clip|SubtitleCue){
    if(blade)return <RazorSurface secondsAt={secondsAt} item={item} px={px} fps={s.fps}
      resolve={(x,alt)=>blade(item,secondsAt(x),time,snap&&!alt?7/px:0)}
      cut={at=>{holder.current?.focus({preventScroll:true});split(at,[item.id])}}/>
    return <><i className="ict-edge" data-edge="in" title={t('拖动入点','Trim start')}/><i className="ict-edge" data-edge="out" title={t('拖动出点','Trim end')}/></>
  }
  function cueRow(cue:SubtitleCue){
    return <div key={cue.id} data-cut-sub={cue.id} className={'ict-clip is-sub'+(selected.includes(cue.id)?' chosen':'')}
      style={{left:cue.startSec*px,width:Math.max(2,(cue.endSec-cue.startSec)*px)}} title={cue.text}
      onDoubleClick={()=>!razor&&!s.subLocked&&setCueId(cue.id)}
      onPointerDown={e=>{e.stopPropagation();if(cueId!==cue.id)shift(e,cue,(e.target as HTMLElement).dataset.edge)}}>
      {cueId===cue.id ? <input autoFocus defaultValue={cue.text} onBlur={e=>{
        const text=e.currentTarget.value.trim()
        if(text&&text!==cue.text)commit(op.updateCueText(s,cue.id,text))
        setCueId('')
      }} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter')e.currentTarget.blur()
        if(e.key==='Escape'){e.currentTarget.value=cue.text;e.currentTarget.blur()}}}/>:
        <><span>{cue.text}</span>{handles(cue)}</>}
    </div>
  }
  function wave(c:Clip,m:Media,w:number,detail=false){
    return <Waveform c={audioDraft?.get(c.id)??c} seq={waveSeq} m={m} w={w}
      px={px} scroll={scroll} view={view} detail={detail}/>
  }
  function waveBlock(c:Clip){
    const m=mediaById.get(c.mediaId??'')
    if(!m?.hasAudio)return null
    const w=Math.max(2,c.duration*px)
    return <div key={c.id} className="ict-wave-block" data-wave-clip={c.id}
      style={{left:c.start*px,width:w}} title={c.name}
      onPointerDown={e=>shift(e,c,(e.target as HTMLElement).dataset.edge)} onContextMenu={e=>menuFor(e,c)}>
      {wave(c,m,w,true)}
      {handles(c)}
    </div>
  }
  function block(c:Clip){
    const m=c.mediaId?mediaById.get(c.mediaId):undefined
    const w=Math.max(2,c.duration*px)
    const enter=(c.kind==='audio'?c.audioIn:c.fadeIn)*px,exit=(c.kind==='audio'?c.audioOut:c.fadeOut)*px
    const adjustable=w>=32&&!razor&&!s.tracks[c.track].locked
    const className='ict-clip is-'+c.kind+(waveform[c.track]?' wave-expanded':'')+(selected.includes(c.id)?' chosen':'')+(m?.missing?' missing':'')
    return <div key={c.id} className={className} data-cut-clip={c.id} data-kind={c.kind}
      style={{left:c.start*px,width:w,'--ict-fill':c.color} as CSSProperties}
      title={label(c)+' · '+clock(c.duration,s.fps)+(m?.missing?' · '+t('素材离线','Offline'):'')}
      onPointerDown={e=>shift(e,c,(e.target as HTMLElement).dataset.edge)}
      onDoubleClick={()=>{if(razor)return;if(expanded[c.id])close(c.id);else open(c.id)}}
      onContextMenu={e=>menuFor(e,c)}>
      <ClipFace c={c} m={m} w={w}/>
      {m?.hasAudio&&(c.kind==='audio'||c.kind==='video'&&!waveform[c.track])&&wave(c,m,w)}
      {enter>0&&<i className="ict-envelope" style={{width:enter}}/>}
      {exit>0&&<i className="ict-envelope right" style={{width:exit}}/>}
      {handles(c)}
      {adjustable&&<>
        <i data-edge="fadeIn" style={{left:clamp(enter,5,w-12)}} className="ict-fade" title={t('拖动淡入时长','Fade in')}/>
        <i data-edge="fadeOut" style={{right:clamp(exit,5,w-12)}} className="ict-fade" title={t('拖动淡出时长','Fade out')}/>
      </>}
    </div>
  }
  function keyRows(c:Clip){
    const groups=propertyGroups(c,clipPaths(c,expanded[c.id]))
    const visibleMarks=displayMarks.get(c.id)??[]
    const local=clamp(time-c.start,0,c.duration)
    const shown=evaluate(c,local)
    const isLocked=s.tracks[c.track].locked
    return groups.map(paths=>{
      const path=paths[0],paired=paths.length===2
      const scale=path.endsWith('scaleX')
      const linkId=c.id+'.'+path
      const linked=scale&&!(freeScale[linkId]??(getValue(shown,path)!==getValue(shown,paths[1])))
      const name=path==='volume'?t('音频电平','Audio gain'):english?path.split('.').at(-1)!:pathTitle(c,path,paired)
      const defaults=paths.map(p=>propertyDefault(s,c,p))
      const supported=defaults.every(v=>v!==undefined)
      const changed=paths.some((p,i)=>getValue(shown,p)!==defaults[i])
      const previewing=api.reset?.active?.clip===c.id&&api.reset.active.path===path
      const resetLabel=previewing?t('退出复位预览','Exit reset preview'):paths.some(p=>c.keys[p]?.length)
        ?t('复位预览，保留关键帧','Preview defaults without editing keys'):t('复位','Reset')
      const times=new Map<number,op.Point[]>()
      paths.forEach(p=>(c.keys[p]??[]).forEach(k=>{
        const time=Math.round(k.t*1000000)
        const stack=times.get(time)??[]
        stack.push({path:p,key:k})
        times.set(time,stack)
      }))
      const stacks=[...times.values()].sort((a,b)=>a[0].key.t-b[0].key.t)
      const here=stacks.find(a=>Math.abs(a[0].key.t-local)<limit*.45)
      const prev=stacks.filter(a=>a[0].key.t<local-limit*.45).at(-1)
      const next=stacks.find(a=>a[0].key.t>local+limit*.45)
      return <div className="ict-row ict-key-row" data-cut-keyrow={path} data-owner={c.id} data-cut-paths={JSON.stringify(paths)} key={path}>
        <div className="ict-hd">
          <Tool label={name+' · '+(stacks.length?t('停止动画','Disable animation'):t('启用动画','Enable animation'))}
            on={!!stacks.length} disabled={isLocked}
            action={()=>guarded(()=>{
              const next=watch(c,paths,local)
              commit(op.withClip(s,next))
              mark({id:c.id,path,points:[]})
            })}><Timer size={13}/></Tool>
          <button className="ict-key-name" title={name} onClick={ev=>{
            if(active?.id!==c.id)select([c.id])
            const group=new Map([[c.id,stacks.flat()]])
            markMany(ev.shiftKey?edit.mergeGroups(groupMarks,group):group,c.id)
          }}>{name}</button>
          {scale&&<Tool label={linked?t('取消等比','Unlink scale'):t('等比缩放','Link scale')} on={linked}
            action={()=>unlink(old=>({...old,[linkId]:linked}))}>{linked?<Link2 size={12}/>:<Unlink2 size={12}/>}</Tool>}
          {supported&&api.reset&&<button type="button" data-cut-reset={path}
            aria-label={name+' · '+resetLabel} title={name+' · '+resetLabel} aria-pressed={previewing}
            disabled={isLocked||(!changed&&!previewing)}
            onClick={()=>guarded(()=>api.reset?.reset(c,paths))}><RotateCcw size={12}/></button>}
          <div className="ict-values">
            {paths.map((p,i)=><CurveField key={p} api={api} c={c} shown={shown} display={previewing?defaults[i]:undefined} path={p} label={name} local={local} also={linked?paths[1-i]:undefined}/>)}
          </div>
          <Tool label={t('上一关键帧','Previous keyframe')} disabled={!prev} action={()=>jump(c.start+prev![0].key.t)}><ChevronRight size={12} style={{transform:'rotate(180deg)'}}/></Tool>
          <Tool label={here?t('移除关键帧','Remove keyframe'):t('插入关键帧','Add keyframe')} on={!!here} disabled={isLocked||time<c.start-1e-5||time>op.end(c)+1e-5}
            action={()=>guarded(()=>saveKeys(c,here??[],here?[]:paths.map(p=>op.pointAt(c,p,local))))}><Diamond fill={here?'currentColor':'none'} size={10}/></Tool>
          <Tool label={t('下一关键帧','Next keyframe')} disabled={!next} action={()=>jump(c.start+next![0].key.t)}><ChevronRight size={12}/></Tool>
        </div>
        <div className="ict-lane" onPointerDown={e=>frameBox(e,path)}>
          <div className="ict-key-zone" style={{left:c.start*px,width:c.duration*px}}/>
          {stacks.map((stack,i)=>{
            const point=stack[0]
            const isSelected=stack.some(p=>visibleMarks.some(q=>op.sameKey(p,q)))
            const glyph=keyShape(c.keys[point.path],c.keys[point.path].indexOf(point.key))
            const icons=stack.map(p=>keyIcon(c.keys[p.path],c.keys[p.path].indexOf(p.key)))
            const symbol=icons.includes('hourglass')?'hourglass':icons.includes('hold')?'hold':'diamond'
            const value=stack.map(p=>typeof p.key.value==='number'?+p.key.value.toFixed(3):p.key.value).join(', ')
            return <button type="button" key={i} className={'ict-point ease-'+glyph} data-key-icon={symbol} aria-pressed={isSelected} data-cut-key={point.path}
              style={{left:Math.max(7,(c.start+point.key.t)*px)}} title={name+' · '+value+' · '+(english?glyph:easeLabels[glyph])}
              onPointerDown={e=>{e.stopPropagation();shiftKey(e,c,stack)}}
              onContextMenu={e=>{
                const selection=isSelected?groupMarks:new Map([[c.id,stack]])
                const points=selection.get(c.id)??stack
                markMany(selection,c.id)
                showMenu(e,[...Object.keys(easeLabels).map(ease=>({name:english?ease:easeLabels[ease as Ease],hot:ease==='both'?hint('F9'):ease==='in'?hint('Shift+F9'):ease==='out'?hint('Ctrl+Shift+F9'):'',run:()=>changeEase(c,points,ease as Ease,selection)})),
                  {name:t('图表编辑器','Graph editor'),hot:hint('Shift+F3'),run:toggleGraph},
                  {name:t('删除关键帧','Remove keyframes'),danger:true,hot:hint('Delete'),run:()=>guarded(()=>{commit(edit.deleteSelection(s,selection));mark({id:'',points:[]})})}])
              }}><i/></button>
          })}
        </div>
      </div>
    })
  }
  const laneClips=useMemo(()=>lanes.map((_,i)=>trackItems(seq.clips,i)),[seq.clips])
  function lane(i:number){
    const row=seq.tracks[i], isActive=primary?.track===i
    const cs=laneClips[i]
    const expandedClips=cs.filter(c=>expanded[c.id])
    const visible=cs.filter(c=>op.end(c)*px>=scroll-view&&c.start*px<=scroll+view*2)
    const wide=waveform[i]&&cs.some(c=>mediaById.get(c.mediaId??'')?.hasAudio)
    return <div key={i}>
      <div className={'ict-row'+(isActive?' activated':'')+(row.locked?' locked':'')} data-track={i} style={{height:Math.max(heights[i],level===i?48:0)}}>
        <div className="ict-hd">
          <Tool label={t('展开动画属性','Animation')} disabled={!cs.length} on={!!expandedClips.length} action={()=>{
            const c=isActive?primary:cs.find(x=>x.start<=time&&op.end(x)>time)||cs[0]
            choose([c.id]);if(expandedClips.length)expandedClips.forEach(v=>close(v.id));else open(c.id)
          }}>{expandedClips.length?<ChevronDown size={13}/>:<ChevronRight size={13}/>}</Tool>
          {rename===i?<input autoFocus defaultValue={row.name} maxLength={28} onBlur={e=>{
            if(e.target.value.trim()&&e.target.value!==row.name)track(i,{name:e.target.value.trim()})
            setRename(-1)
          }} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter')e.currentTarget.blur()
            if(e.key==='Escape'){e.currentTarget.value=row.name;e.currentTarget.blur()}}}/>:
            <span className="ict-track-name" title={row.name+' · '+t('双击重命名','Double-click to rename')} onDoubleClick={()=>setRename(i)}>{row.name}</span>}
          <Tool label={row.visible?t('隐藏画面','Hide video'):t('显示画面','Show video')} on={!row.visible} action={()=>track(i,{visible:!row.visible})}>{row.visible?<Eye size={14}/>:<EyeOff size={14}/>}</Tool>
          <Tool label={t('轨道静音','Mute')} on={row.muted} action={()=>track(i,{muted:!row.muted})}>M</Tool>
          <Tool label={t('独奏','Solo')} on={row.solo} action={()=>track(i,{solo:!row.solo})}>S</Tool>
          <Tool label={row.locked?t('解锁轨道','Unlock'):t('锁定轨道','Lock')} on={row.locked} action={()=>track(i,{locked:!row.locked})}>{row.locked?<Lock size={13}/>:<LockOpen size={13}/>}</Tool>
          <Tool label={t('轨道音量','Track level')+' · '+row.volume+'%'} on={level===i} action={()=>setLevel(level===i?-1:i)}><SlidersHorizontal size={13}/></Tool>
          {level===i&&<label className="ict-level" title={t('轨道音量','Track level')+' · '+row.volume+'%'}>
            <input type="range" min={0} max={200} step={1} value={row.volume} aria-label={t('轨道音量','Track level')+' '+(i+1)}
              onDoubleClick={()=>track(i,{volume:100})} onChange={e=>track(i,{volume:e.target.valueAsNumber},'track-volume-'+i)}/>
            <output>{row.volume}%</output>
          </label>}
          <i className="ict-resize" onPointerDown={e=>sizeRow(e,i)}/>
        </div>
        <div className="ict-lane" onPointerDown={e=>frameBox(e)} onDragOver={e=>{
          e.preventDefault();e.stopPropagation();setGuide({x:fromX(e.clientX),lane:i,bad:row.locked})
        }} onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))setGuide(null)}}
          onDrop={e=>{
            e.preventDefault();e.stopPropagation();setGuide(null)
            if(row.locked)return notice(t('请先解锁轨道','Track locked'))
            drop(e.dataTransfer,i,fromX(e.clientX),e.altKey)
          }}>
          {visible.map(block)}
          {guide?.lane===i&&<div className={'ict-drop'+(guide.bad?' bad':'')} style={{left:guide.x*px}}/>}
        </div>
      </div>
      {expandedClips.map(c=><div key={c.id}>{expandedClips.length>1&&<div className="ict-owner">{label(c)}</div>}{keyRows(c)}</div>)}
      {wide&&<div className={'ict-row ict-wave-detail'+(row.locked?' locked':'')} data-wave-track={i}>
        <div className="ict-hd">
          <button type="button" aria-expanded={true} title={t('折叠波形','Collapse waveform')} onClick={()=>showWaveform(old=>({...old,[i]:false}))}>
            <ChevronDown size={13}/><AudioLines size={14}/>{t('波形','Waveform')}
          </button>
        </div>
        <div className="ict-lane" onPointerDown={scrub}>{visible.map(waveBlock)}</div>
      </div>}
    </div>
  }

  const range=useMemo(()=>edit.playbackWindow(seq),[seq])
  const tags=seq.markers??[]
  const first=Math.max(0,Math.floor(scroll/px/step)-1)
  const count=Math.ceil(view/px/step)+3
  const ticks=useMemo(()=>Array.from({length:count},(_,j)=>{
    const n=j+first
    return <span key={n} style={{left:n*step*px}}>{step<1?clock(n*step,s.fps).slice(3):clock(n*step,s.fps).slice(duration>=3600?0:3,8)}</span>
  }),[count,first,step,px,s.fps,duration])
  const rangeTime=(n:number)=>clock(n,s.fps).slice(actualHead<245&&duration<3600?3:0)
  const period=clock(range.start,s.fps)+' – '+clock(range.end,s.fps)
  return <section ref={holder} style={{'--ict-head':actualHead+'px'} as CSSProperties} tabIndex={-1} className={'cut-timeline'+(razor?' razor':'')} data-vs-timeline="true">
    <div className="ict-tools">
      <output>{clock(time,s.fps)}</output>
      <Tool label={t('吸附 · 按住 Alt 暂停','Snap · hold Alt to bypass')} on={snap} action={()=>setSnap(!snap)}><Magnet size={15}/></Tool>
      <i/>
      <Tool label={t('播放头处分割','Split at playhead')+'  '+hint('Ctrl+K')} disabled={locked||!duration} action={()=>split()}><SplitSquareVertical size={15}/><span>{t('分割','Split')}</span></Tool>
      <Tool label={t('创建副本','Duplicate')+'  '+hint('Ctrl+D')} disabled={locked||!selected.length} action={duplicate}><Copy size={14}/></Tool>
      <Tool label={t('删除','Delete')+'  '+hint('Delete')} disabled={locked||!selected.length} action={()=>remove()}><Trash2 size={15}/></Tool>
      <Tool label={active?.link?t('解除链接','Unlink'):t('链接所选片段','Link selected clips')} disabled={locked||group.length<2} action={()=>apply(()=>op.toggleLink(s,selected))}>{active?.link?<Unlink2 size={15}/>:<Link2 size={15}/>}</Tool>
      <Tool label={t('分离原声','Separate audio')} disabled={locked||active?.kind!=='video'||active.muted||!media.find(m=>m.id===active.mediaId)?.hasAudio} action={()=>active&&apply(()=>op.separateAudio(s,active,media))}><AudioLines size={15}/><span>{t('分离音频','Separate')}</span></Tool>
      <i/>
      <Tool label={t('动画属性','Animation')+'  '+hint('U')} disabled={!active} on={!!active&&!!expanded[active.id]} action={()=>{if(active)expanded[active.id]?close(active.id):open(active.id)}}><Diamond size={14}/><span>{t('关键帧','Keys')}</span></Tool>
      <Tool label={t('图表编辑器','Graph Editor')+'  '+hint('Shift+F3')} action={toggleGraph} on={showGraph} disabled={!active}><ChartSpline size={16}/><span>{t('图表编辑器','Graph')}</span></Tool>

      {active&&marked.length>0&&<select value={keyShape(active.keys[marked[0].path],active.keys[marked[0].path].indexOf(marked[0].key))} aria-label={t('关键帧插值','Interpolation')} onChange={e=>{changeEase(active,marked,e.target.value as Ease);holder.current?.focus()}}>
        {Object.entries(easeLabels).map(([v,k])=><option key={v} value={v}>{english?v:k}</option>)}
      </select>}
      <div className="ict-space"/>
      {groupMarks.size>0&&<small className="ict-count">{[...groupMarks.values()].reduce((n,a)=>n+a.length,0)} {t('个关键帧','keys')}</small>}
      <Tool label={t('适合时间轴','Fit sequence')} action={()=>zoom(Math.max(.1,(view-24)/Math.max(1,duration||12)),0)}><Maximize size={14}/></Tool>
      <Tool label={t('缩小时间轴','Zoom out')} action={()=>zoom(px/1.5)}><Minus size={14}/></Tool>
      <input aria-label={t('时间轴缩放','Zoom')} type="range" min={-3.32} max={10.96} step={.02} value={Math.log2(px)} onChange={e=>zoom(2**e.target.valueAsNumber)}/>
      <Tool label={t('放大时间轴','Zoom in')} action={()=>zoom(px*1.5)}><Plus size={14}/></Tool>
    </div>
    {showGraph&&active&&<CurveGraph key={active.id} c={active} api={api} head={actualHead} resize={resizeHead}/>}
    <div className="ict-scroll" hidden={showGraph} ref={area} onScroll={e=>setScroll(e.currentTarget.scrollLeft)}>
      <div className="ict-sheet" onPointerDown={e=>{if(e.target===e.currentTarget)frameBox(e)}} style={{width:width+size.head,'--ict-step':step*px+'px'} as CSSProperties}>
        <div className="ict-ruler-stack">
        <div className="ict-row ict-ranges">
          <div className="ict-hd">
            <button title={tr("设置工作区起点  ")+hint('B')} disabled={!duration} onClick={()=>commit(edit.setWorkArea(s,'in',time))}>B</button>
            <span title={t('工作区起点与终点','Work area')+' · '+period}>{rangeTime(range.start)} – {rangeTime(range.end)}</span>
            <button title={tr("设置工作区终点  ")+hint('N')} disabled={!duration} onClick={()=>commit(edit.setWorkArea(s,'out',time))}>N</button>
            <button title={tr("添加标记  ")+hint('NumpadMultiply')} data-cut-add-marker onClick={()=>guarded(()=>commit(edit.setMarker(s,time)))}>◆</button>
          </div>
          <div className="ict-lane" onPointerDown={scrub}>
            {duration>0&&<div className={'ict-range'+(seq.workArea?' active':'')} data-cut-range title={tr("拖动工作区 · 双击重置")}
              style={{left:range.start*px,width:(range.end-range.start)*px}}
              onDoubleClick={e=>{e.stopPropagation();commit({...s,workArea:undefined})}}
              onPointerDown={e=>moveRange(e,'move')}>
              <b data-cut-range-start title={tr("工作区起点 · ")+hint('B')} onPointerDown={e=>moveRange(e,'in')}/>
              <b data-cut-range-end title={tr("工作区终点 · ")+hint('N')} onPointerDown={e=>moveRange(e,'out')}/>
            </div>}
          </div>
        </div>
        <div className="ict-row ict-ruler">
          <div ref={head} className="ict-hd"><span>{t('时间轴','Timeline')}</span><b>{s.fps} fps</b><i className="ict-width" title={tr("拖动调整属性栏宽度")} onPointerDown={resizeHead} onDoubleClick={()=>{setHeadWidth(184);store('head',184)}}/></div>
          <div className="ict-scale" onPointerDown={scrub}>
            {ticks}
            {!draft&&api.cacheRanges?.map(([a,b])=>b>a&&b*px>=scroll&&a*px<=scroll+view&&
              <i className="ict-cache-range" key={a} style={{left:a*px,width:(b-a)*px}} aria-hidden/>)}
            <div className="ict-needle" style={{left:line}}/>
            {tags.map(m=>markerEntry===m.id?
              <input key={m.id} className="ict-edit-marker" autoFocus defaultValue={m.name} maxLength={96} aria-label={tr("标记名称")}
                onPointerDown={e=>e.stopPropagation()} onFocus={e=>e.currentTarget.select()}
                style={{left:clamp(m.time*px,scroll,scroll+view-146)}} onKeyDown={e=>{
                  if(e.nativeEvent.isComposing)return
                  if(e.key==='Enter')e.currentTarget.blur()
                  if(e.key==='Escape'){e.currentTarget.value=m.name;e.currentTarget.blur()}
                }} onBlur={e=>{
                  const name=e.currentTarget.value.trim()
                  if(name&&name!==m.name)guarded(()=>commit(edit.setMarker(s,m.time,m.id,name)))
                  renameMarker('')
                }}/>:
              <button key={m.id} type="button" className="ict-marker" data-cut-marker={m.id} title={m.name+' · '+clock(m.time,s.fps)}
                style={{left:Math.max(6,m.time*px)}} onPointerDown={e=>{e.stopPropagation();moveMark(e,m.id,m.time)}}
                onDoubleClick={()=>renameMarker(m.id)}
                onContextMenu={e=>showMenu(e,[
                  {name:t('重命名标记','Rename marker'),run:()=>renameMarker(m.id)},
                  {name:t('删除标记','Delete marker'),danger:true,run:()=>commit(edit.removeMarker(s,m.id))}
                ])}>
                <i/><b>{m.name}</b>
              </button>)}
          </div>
        </div>
        </div>
        <div className={'ict-row'+(sub?' activated':'')+(s.subLocked?' locked':'')} data-sub-track style={{height:heights[4]}}>
          <div className="ict-hd">
            <Captions size={15}/><span>{t('字幕','Subtitles')}</span>
            <Tool label={t('字幕显隐','Toggle subtitles')} on={!s.subVisible} action={()=>commit(op.updateSubtitleTrack(s,{subVisible:!s.subVisible}))}>{s.subVisible?<Eye size={14}/>:<EyeOff size={14}/>}</Tool>
            <Tool label={t('锁定字幕','Lock subtitles')} on={s.subLocked} action={()=>commit(op.updateSubtitleTrack(s,{subLocked:!s.subLocked}))}>{s.subLocked?<Lock size={13}/>:<LockOpen size={13}/>}</Tool>
            <i className="ict-resize" onPointerDown={e=>sizeRow(e,4)}/>
          </div>
          <div className="ict-lane" onPointerDown={scrub}>{seq.subtitles.map(cueRow)}</div>
        </div>
        {lanes.map(lane)}
        {tags.map(m=><div className="ict-tag-guide" key={m.id} style={{left:m.time*px+size.head}}/>)}
        <div className="ict-pointer" style={{left:line+size.head}}/>
        {guide&&<div className={'ict-guide'+(guide.bad?' bad':'')} style={{left:guide.x*px+size.head}}/>}
        {box&&<div className="ict-select-box" style={box}/>}
      </div>
    </div>
    {menu&&<div className="ict-menu" style={{left:menu.x,top:menu.y}} role="menu">
      {menu.items.map(item=><button type="button" key={item.name} className={item.danger?'danger':''} role="menuitem" onClick={()=>{setMenu(null); item.run()}}>{item.name}{item.hot&&<kbd>{item.hot}</kbd>}</button>)}
    </div>}
  </section>
}
