import { EditorThemeToggle } from './EditorThemeControls'
import { useEditorTheme } from './useEditorTheme'
import { tr as ui } from '../../utils/uiLanguage.ts'
import {missingFamilies} from '../../utils/fontLibrary'
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {DraftShelf} from '../../drafts/DraftShelf'
import {DraftSlot,identity,listDrafts,type Stored} from '../../drafts/store'
import {Archive,Download,FilePlus2,FolderOpen,Maximize2,Minus,PanelLeft,PanelRight,Plus,Redo2,Save,Settings2,Undo2,X} from 'lucide-react'
import {invoke,onPrismPayload,onPrismCloseRequested,prismConfirmClose,prismReady,prismSetDirty,prismSetTitle,startWindowDrag} from '../../bridge'
import type {Asset} from '../../types'
import {parseCubeLut,type ParsedCubeLut} from '../../utils/cubeLut'
import {parseSrt,serializeSrt,formatTimecode} from '../../utils/srtSubtitles'
import {useInterfaceLanguage} from '../../utils/uiLanguage'
import {placeMedia,type CutRequest} from './cut/viewerPlacement'
import {activeSequence,CutSession,editSequence,importMedia,insertClip} from './cut/session'
import {addCaption,newClip,fitDimensions,fresh,parseProject,sequence,serialize} from './cut/project'
import {frame,clamp,durationOf,uid,type CutProps,type Kind,type Media,type Project,type Sequence} from './cut/types'
import {playbackWindow} from './cut/TimelineEdit'
import CutPen from './cut/CutPen'
import {replaceMedia} from './cut/replaceMedia'
import {useEditorShortcuts,editorShortcutHint,fontOwnsKey} from '../../utils/editorShortcuts'
import {probe,poster,proxyStatus,clearMediaProxies,type ProxyStatus} from './cut/media'
import {exportCut,type ExportSettings} from './cut/export'
import ExportPanel from './cut/ExportPanel'
import FrameTools from './cut/FrameTools'
import {usePropertyReset} from './cut/usePropertyReset'
import Timeline from './cut/Timeline'
import {readWaveform} from './cut/waveformData'
import Inspector,{EffectsPanel} from './cut/Inspector'
import CurvePanel from './cut/CurvePanel'
import Tools,{isShape,shapes} from './cut/Tools'
import { useCutLayout,initialCutLayout } from './cut/layout'
import { type CutTool,type GeoMask } from './cut/types'
import { editClip } from './cut/session'
import { replaceMask } from './cut/geometry'
import { runCutout } from '../../utils/runCutout'
import PreviewMenu,{usePreview} from './cut/PreviewMenu'
import {CutBoundary,recordCutFailure} from './cut/CutBoundary'
import {cancelCurveDrags} from './cut/CurveSelection'
import Stage from './cut/Stage'
import Bin,{dragType,openLibrary} from './cut/Bin'
import '../../styles/video-studio.css'

type Dialog='settings'|'export'|'closing'|'progress'|'recovery'
type Props={standalone?:boolean;initialAsset?:Asset;onClose?:()=>void}
function readable(e:unknown){return e instanceof Error?e.message:String(e)}
type Progress={stage:string;value:number}
type Appearance=Pick<Media,'thumb'|'peaks'>
const modes=[['横屏 · 1080p',1920,1080],['竖屏 · 1080p',1080,1920],['方形',1080,1080],['横屏 · 720p',1280,720],['横屏 · 4K',3840,2160],['标清 · 360p',640,360]] as const
function storedHeight(){try{return Number(localStorage.getItem('ir.cut.height'))||Math.max(285,Math.round(window.innerHeight*.37))}catch{return 300}}

export default function VideoStudio({standalone=false,initialAsset,onClose}:Props){
  const appearance = useEditorTheme('cut')
  useInterfaceLanguage()
  const [drafts,list]=useState(false)
  const archive=useRef<DraftSlot|undefined>(undefined)
  const [archivedNotice,offer]=useState(false)
  const closing=useRef(false)
  useEditorShortcuts()
  const hint=(s:string)=>editorShortcutHint('cut',s)
  const [spaceHeld,hold]=useState(false)
  const hand=useRef({down:false,moved:false})
  const [cache,setCache]=useState<ProxyStatus>()
  const [session]=useState(()=>new CutSession())
  const p=useSyncExternalStore(session.subscribe,session.read)
  const seq=activeSequence(p)
  const [selected,select]=useState<string[]>([])
  const [time,tick]=useState(0),[playing,run]=useState(false),[rate,setRate]=useState(1),[loop,setLoop]=useState(false)
  const [library,setLibrary]=useState<Record<string,Appearance>>({})
  const [registry,replaceLuts]=useState(()=>new Map<string,ParsedCubeLut>())
  const [file,setFile]=useState<string>()
  const [message,show]=useState(''),[dialog,ask]=useState<Dialog>()
  const [progress,setProgress]=useState<Progress>({stage:ui("准备导出"),value:0})
  const [title,setTitle]=useState('')
  const [settings,configure]=useState({width:seq.width,height:seq.height,name:seq.name,fps:seq.fps})
  const [height,resize]=useState(storedHeight)
  const {layout,change,drag,dividerDrag,columns}=useCutLayout(standalone)
  const {bin,panel,curve}=layout
  const [leftTab,left]=useState<'assets'|'effects'>('assets')
  const [draftSeq,previewDraft]=useState<Sequence|null>(null)
  const [tool,setTool]=useState<CutTool>('select')
  const [maskMode,mode]=useState(false),[showControls,controls]=useState(true)
  const [options,style]=useState({fill:'#7ab2ed',stroke:'#ffffff',line:0})
  const [matting,setMatting]=useState('')
  const cutoutJob=useRef<AbortController|null>(null)
  const active=seq.clips.find(c=>c.id===selected[0]&&c.kind!=='audio')
  const canMask=!!active&&time>=active.start-1e-6&&time<active.start+active.duration+1e-6
  const lastShape=useRef<CutTool>('rect')

  const [viewSize,setViewSize]=useState(window.innerHeight)
  const [recovery,setRecovery]=useState('')
  const [saving,setSaving]=useState(false),[savedEpoch,saved]=useState(0)
  const next=useRef<()=>void>(()=>{}),stop=useRef<AbortController|null>(null)
  const busy=useRef(false),saveTimer=useRef<number>(0),toastTimer=useRef<number>(0)
  const mounted=useRef(true),initialized=useRef(false),pending=useRef<CutRequest[]>([])
  const media=useMemo(()=>p.media.map(m=>({...m,...library[m.id]})),[p.media,library])
  const duration=durationOf(seq)
  const notice=useCallback((s:string)=>{
    show(s);clearTimeout(toastTimer.current);toastTimer.current=window.setTimeout(()=>show(''),4200)
  },[])
  const registerLut=useCallback((id:string,lut:ParsedCubeLut)=>replaceLuts(before=>new Map(before).set(id,lut)),[])
  const seek=useCallback((t:number)=>{run(false);tick(clamp(frame(t,activeSequence(session.read()).fps),0,86400))},[session])
  function play(direction?:number){
    if(playing&&direction===undefined){run(false);return}
    if(duration<=0)return
    const dir=direction??1
    if(dir<0&&time<=0)tick(duration)
    if(dir>0&&time>=duration)tick(0)
    setRate(dir);run(true)
  }
  const commit=useCallback((s:Sequence,merge?:string)=>{
    try{
      run(false)
      session.apply(editSequence(()=>s,s.id),{merge})
    }catch(e){notice(readable(e))}
  },[session,notice])
  function choose(t:CutTool){
    run(false);controls(true)
    if(isShape(t)){
      lastShape.current=t
      if(!isShape(tool))mode(canMask)
    }else if(t!=='select'&&t!=='rotate')mode(false)
    setTool(t)
  }
  function draw(kind:'rect'|'roundRect'|'ellipse'|'text',x:number,y:number,width:number,h:number){
    const k=kind==='roundRect'?'rect':kind
    try{
      let id=''
      const base=activeSequence(session.read())
      const clip=newClip(base,k,time)
      id=clip.id
      const placed={...clip,x,y,width,height:h,radius:kind==='roundRect'?Math.min(width,h)*.14:0,
        strokeWidth:options.line,color:options.fill,strokeColor:options.stroke}
      session.apply(editSequence(s=>({...s,clips:[...s.clips,placed]})))
      run(false);select([id]);setTool('select');mode(false)
      if(kind==='text'){
        if(!panel)change({panel:true})
        window.setTimeout(()=>window.dispatchEvent(new CustomEvent('cut-inspect-text',{detail:{id}})),50)
      }
    }catch(e){notice(readable(e))}
  }
  function drawMask(mask:GeoMask){
    if(!active)return
    try{
      session.apply(editClip(active.id,c=>replaceMask(c,mask)))
      if(!panel)change({panel:true})
      setTool('select');mode(true)
      notice(ui("已应用蒙版 · M 查看属性，F 调整羽化"))
    }catch(e){notice(readable(e))}
  }
  function openEffects(id:string,x?:number,y?:number){
    select([id]);left('effects')
    if(!bin)change({bin:true})
    if(x!==undefined)window.setTimeout(()=>window.dispatchEvent(new CustomEvent('cut-fx-menu',{detail:{id,x,y}})),60)
  }
  async function openCutout(id:string){
    const clip=seq.clips.find(c=>c.id===id)
    const item=media.find(m=>m.id===clip?.mediaId)
    if(!clip||clip.kind!=='image'||!item||item.missing)return notice(ui("请选择在线的静态图片"))
    if(seq.tracks[clip.track].locked)return notice(ui("请先解除轨道锁定"))
    if(cutoutJob.current)return
    run(false);setMatting(clip.name)
    const controller=new AbortController()
    cutoutJob.current=controller
    try{
      const cutout=await runCutout(item.path,controller.signal)
      if(controller.signal.aborted)return
      session.apply(editClip(id,c=>{
        if(c.mediaId!==item.id||session.read().media.find(m=>m.id===c.mediaId)?.path!==item.path)throw Error(ui("素材已改变，请重试"))
        return {...c,cutout}
      },seq.id))
      notice(ui("人物已分离 · 可在属性中关闭或移除"))
    }catch(e){if(!controller.signal.aborted)notice(readable(e))}
    finally{cutoutJob.current=null;setMatting('')}
  }
  const queued=useRef(Promise.resolve())
  function warm(m:Media){
    // One auxiliary decode at a time, never hold a full-size poster in history.
    queued.current=queued.current.then(async()=>{
      if(!mounted.current||!session.read().media.includes(m))return
      const patch=(part:Appearance)=>{
        if(mounted.current&&session.read().media.includes(m))setLibrary(v=>({...v,[m.id]:{...v[m.id],...part}}))
      }
      try{const thumb=await poster(m);if(thumb)patch({thumb})}catch{/* preview reports codec errors */}
      if(m.hasAudio)try{
        const packet=await invoke<Parameters<typeof readWaveform>[0]>('cutPeaks',{path:m.path,waveChannels:m.audioChannels===1?1:2})
        patch({peaks:readWaveform(packet)})
      }catch{notice(ui("无法读取波形 · ")+m.name)}
    })
  }
  function add(kind:Kind|'caption',m?:Media,track?:number,at=time){
    try{
      const base=activeSequence(session.read())
      if(kind==='caption'){
        const cue=addCaption(base,at)
        commit({...base,subtitles:[...base.subtitles,cue].sort((a,b)=>a.startSec-b.startSec)})
        select([cue.id])
      }else{
        const state=session.apply(insertClip(kind,at,track,m?.id))
        select([activeSequence(state).clips.at(-1)!.id])
      }
      seek(at);setTool('select');mode(false)
      if(kind==='adjustment'){left('effects');if(!bin)change({bin:true})}
      if(kind==='caption'&&!panel)change({panel:true})
    }catch(e){notice(readable(e))}
  }
  async function importPaths(paths:string[],track?:number,at?:number,auto=false,incoming?:CutRequest){
    const revision=session.revision
    if(!paths.length)return
    if(paths.some(path=>!/\.(png|jpe?g|bmp|webp|avif|tiff?|heic|heif|ico)$/i.test(path))){
      const available=await invoke<boolean>('mediaAvailable').catch(()=>null)
      if(available===false){
        if(!window.confirm(ui('缺少兼容的音视频组件。现在下载约 119 MB 并安装？')))return
        try{notice(ui('正在下载音视频组件…'));await invoke('mediaComponent',{action:'install'})}
        catch(e){notice(String(e));return}
      }
    }
    const source=session.read(),got:Media[]=[],failed:string[]=[]
    const id=source.active
    const seen=[...source.media]
    for(const path of new Set(paths)){
      if(!mounted.current||session.read().active!==id)return
      const exists=seen.find(m=>m.path===path)
      if(exists){got.push(exists);continue}
      try{
        const m=await probe(path,uid());got.push(m);seen.push(m)
      }catch(e){failed.push(readable(e))}
    }
    if(!mounted.current||session.read().active!==id)return
    if(!got.length){notice(failed[0]??ui("没有可导入素材"));return}
    const first=got[0],s=activeSequence(session.read())
    const shouldPlace=track!=null||auto&&!s.clips.length
    try{
      const steps=[importMedia(got)]
      if(incoming?.placement){
        const placed=placeMedia(s,got,time,selected,incoming.placement,incoming.range)
        steps.push(editSequence(()=>placed.seq,s.id))
        session.apply(steps,{revision});select(placed.ids);seek(placed.time)
      }else if(shouldPlace){
        let start=at??0
        for(const m of got){
          steps.push(insertClip(m.kind,start,track,m.id))
          start+=m.kind==='image'?5:Math.max(1,Math.floor(m.durationSec*s.fps+1e-5))/s.fps
        }
      }
      const result=incoming?.placement?session.read():session.apply(steps)
      if(shouldPlace&&!incoming?.placement){select([activeSequence(result).clips[s.clips.length].id]);seek(at??0)}
      left('assets')
      if(!bin)change({bin:true})
      for(const m of got)if(!source.media.includes(m))warm(m)
      if(failed.length)notice(failed[0]+ui(" · 共 ")+failed.length+ui(" 项失败"))
      else if(!shouldPlace&&!incoming?.placement)notice(ui("已加入项目素材 · ")+(got.length>1?got.length+ui(" 项"):first.name))
    }catch(e){notice(readable(e))}
  }
  async function pick(){try{await importPaths(await invoke<string[]>('cutPickMedia'),undefined,0,true)}catch(e){notice(readable(e))}}
  async function relink(m:Media){
    try{
      const [path]=await invoke<string[]>('cutPickMedia')
      if(!path)return
      const item=await probe(path,m.id)
      if(item.kind!==m.kind||item.durationSec<m.durationSec-.001)throw Error(ui("请选择相同类型、时长足够的文件"))
      session.apply(p=>({...p,media:p.media.map(n=>n.id===m.id?item:n)}))
      warm(item)
    }catch(e){notice(readable(e))}
  }
  async function replaceSource(data:DataTransfer,track:number,at:number){
    const target=seq.clips.find(c=>c.track===track&&c.start<=at&&at<c.start+c.duration)
    if(!target)return notice(ui("请按住 Alt 拖到要替换的片段上"))
    const revision=session.revision
    try{
      const raw=data.getData(dragType)
      const payload=raw?JSON.parse(raw):{}
      let item=session.read().media.find(m=>m.id===payload.id)
      if(!item){
        const paths:string[]=payload.path?[payload.path]:data.files.length?await invoke('cutDrop',{},Array.from(data.files)):[]
        if(paths.length!==1)throw Error(ui("请一次拖入一个文件"))
        item=session.read().media.find(m=>m.path===paths[0])??await probe(paths[0],uid())
      }
      const source=item
      session.apply([importMedia([source]),editSequence(s=>replaceMedia(s,target.id,source))],{revision})
      if(!media.some(m=>m.id===source.id))warm(source)
      select([target.id]);seek(at);notice(ui("已替换素材，保留原有时长和适用动画"))
    }catch(e){notice(readable(e))}
  }
  function drop(data:DataTransfer,track?:number,at=time,replace=false){
    if(replace&&track!==undefined){void replaceSource(data,track,at);return}
    const raw=data.getData(dragType)
    if(raw){
      try{
        const {path,id,kind}=JSON.parse(raw)
        const item=media.find(m=>m.id===id)
        if(path)void importPaths([path],track,at)
        else if(item)add(item.kind,item,track,at)
        else if(['solid','text','rect','ellipse','adjustment'].includes(kind))add(kind,undefined,track,at)
      }catch(e){notice(readable(e))}
    }else if(data.files.length){
      void invoke<string[]>('cutDrop',{},Array.from(data.files)).then(paths=>importPaths(paths,track,at,true)).catch(err=>notice(readable(err)))
    }
  }
  async function srt(save:boolean){
    try{
      if(save){
        if(!seq.subtitles.length)throw Error(ui("当前没有字幕"))
        const path=await invoke<string|null>('videoStudioSaveSrt',{name:seq.name+'.srt',content:serializeSrt(seq.subtitles)})
        if(path)notice(ui("已导出 · ")+path)
      }else{
        if(seq.subLocked)throw Error(ui("字幕轨已锁定"))
        const incoming=await invoke<{content:string}|null>('videoStudioPickSrt')
        if(!incoming)return
        const cues=parseSrt(incoming.content)
        if(!cues.length)throw Error(ui("没有找到有效的 SRT 字幕"))
        commit({...seq,subtitles:[...seq.subtitles,...cues].sort((a,b)=>a.startSec-b.startSec)})
        select([cues[0].id]);seek(cues[0].startSec);notice(ui("已导入 ")+cues.length+ui(" 条字幕"))
      }
    }catch(e){notice(readable(e))}
  }
  async function load(json:string,path?:string,restored?:Stored){
    run(false)
    const project=parseProject(json),luts=new Map<string,ParsedCubeLut>()
    let offline=0
    for(const [i,m] of project.media.entries()){
      try{project.media[i]=await probe(m.path,m.id)}catch{offline++}
    }
    for(const s of project.sequences)for(const c of s.clips)for(const n of c.effects){
      if(n.type!=='lut'||!n.params.lutId||luts.has(n.params.lutId))continue
      try{
        const lut=await invoke<{text:string}|null>('imageEditorLoadLut',{lutId:n.params.lutId})
        if(lut)luts.set(n.params.lutId,parseCubeLut(lut.text,n.params.lutName))
      }catch{notice(ui("未找到 LUT · ")+n.params.lutName)}
    }
    clearTimeout(saveTimer.current)
    archive.current=restored?new DraftSlot(identity('cut',restored.path,restored.name,restored.version),restored):undefined
    session.reset(project,!path);replaceLuts(luts);setLibrary({});setFile(path);select([]);seek(0)
    project.media.filter(m=>!m.missing).forEach(warm)
    const families=project.sequences.flatMap(s=>[
      ...s.clips.filter(c=>c.kind==='text').map(c=>c.text.fontFamily),...(s.subtitles.length?[s.subStyle.fontFamily]:[])])
    const unavailable=await missingFamilies(families)
    if(session.read()!==project)return
    const warnings=[offline?offline+ui(" 个素材离线，点击项目素材重新链接"):'',
      unavailable.length?ui("缺少字体 ")+unavailable.slice(0,3).join('、')+ui("，保留原名并临时替代"):'']
    if(warnings.some(Boolean))notice(warnings.filter(Boolean).join(' · '))
  }
  async function open(){
    try{
      const result=await invoke<{path:string;json:string}|null>('cutOpen')
      if(result)await load(result.json,result.path)
    }catch(e){notice(readable(e))}
  }
  async function save(as=false){
    if(busy.current)return false
    busy.current=true;setSaving(true)
    try{
      const snapshot=session.read()
      const path=await invoke<string|null>('cutSave',{json:serialize(snapshot),name:snapshot.name,path:as?undefined:file})
      if(!path)return false
      setFile(path);session.markSaved(snapshot)
      if(!session.dirty){
        await archive.current?.save('').catch(()=>notice(ui('旧草稿仍保留')))
        archive.current=undefined
      }
      saved(n=>n+1);notice(ui("工程已保存 · ")+path)
      return !session.dirty
    }catch(e){notice(readable(e));return false}
    finally{busy.current=false;setSaving(false)}
  }
  // Cut keeps its existing crash checkpoint while editing. At a normal
  // document boundary, retain a named, independently recoverable draft first.
  async function archiveProject(){
    const snapshot=session.read()
    if(session.dirty){
      const path=file||snapshot.media[0]?.path||''
      const name=file?snapshot.name:snapshot.media[0]?.name||snapshot.name
      const slot=archive.current??=new DraftSlot(identity('cut',path,name,crypto.randomUUID()))
      slot.item.name=name
      await slot.save(serialize(snapshot))
    }
    if(standalone&&wrote.current){
      await invoke('cutAutosave',{json:'{}'})
      wrote.current=false
    }
    return session.read()===snapshot
  }
  function request(action:()=>void){
    run(false)
    if(stop.current||busy.current||closing.current||draftSeq||dialog==='recovery'||dialog==='closing'){
      notice(ui("请先结束当前任务"));if(standalone)void prismConfirmClose(false);return
    }
    clearTimeout(saveTimer.current)
    if(!session.dirty&&!wrote.current){action();return}
    closing.current=true
    void archiveProject().then(ok=>{
      closing.current=false
      if(ok)action()
      else request(action)
    },()=>{
      closing.current=false
      next.current=action
      ask('closing')
    })
  }
  function close(){
    if(standalone)void prismConfirmClose(true)
    else onClose?.()
  }
  function beginNew(){archive.current=undefined;session.reset(fresh());select([]);seek(0);setFile(undefined);setLibrary({});replaceLuts(new Map())}
  function newSeq(){
    const s=sequence(p.sequences.length+1,seq.width,seq.height,seq.fps)
    session.apply(p=>({...p,sequences:[...p.sequences,s],active:s.id}))
    select([]);seek(0)
  }
  function settingsDialog(){void proxyStatus().then(setCache).catch(()=>{});setTitle(p.name);run(false);configure({name:seq.name,width:seq.width,height:seq.height,fps:seq.fps});ask('settings')}
  function applySettings(){
    try{
      session.apply([p=>({...p,name:title.trim()||p.name}),editSequence(s=>({
        ...(settings.width===s.width&&settings.height===s.height?s:fitDimensions(s,settings.width,settings.height)),
        fps:settings.fps,name:settings.name.trim()||s.name}))])
      ask(undefined);seek(time)
    }catch(e){notice(readable(e))}
  }
  async function render(format:ExportSettings){
    const controller=new AbortController()
    stop.current=controller
    run(false);setProgress({stage:ui("选择保存位置"),value:0});ask('progress')
    try{
      const result=await exportCut(p,registry,format,controller.signal,value=>setProgress({stage:value>=.99?ui("写入音频与文件"):ui("正在合成画面"),value}))
      if(result)notice(ui("导出完成 · ")+result.path)
    }catch(e){notice(controller.signal.aborted?ui("已取消导出"):readable(e))}
    finally{stop.current=null;ask(undefined)}
  }
  const panelFault=useCallback(()=>{
    run(false);previewDraft(null);select([]);hold(false)
    hand.current={down:false,moved:false}
  },[])
  const recoveryActions={onFault:panelFault,saveCopy:()=>void save(true)}
  useEffect(()=>{
    if(!standalone)return
    const report=(area:'event'|'async',error:unknown)=>{
      recordCutFailure(area,error)
      cancelCurveDrags()
      panelFault()
      notice(ui("操作中断 · 请检查画面并另存当前工程"))
    }
    const fault=(e:ErrorEvent)=>{if(e.error)report('event',e.error)}
    const rejected=(e:PromiseRejectionEvent)=>{if(e.reason?.name!=='AbortError')report('async',e.reason)}
    window.addEventListener('error',fault)
    window.addEventListener('unhandledrejection',rejected)
    return ()=>{window.removeEventListener('error',fault);window.removeEventListener('unhandledrejection',rejected)}
  },[standalone,panelFault,notice])
  function receive(requested:CutRequest){
    if(!initialized.current){pending.current.push(requested);return}
    if(requested.project){
      const project=requested.project
      request(()=>void load(project.json,project.path).catch(e=>notice(readable(e))))
      return
    }
    const batch=requested.paths??(requested.path?[requested.path]:[])
    if(!batch.length){
      if(!session.dirty)void listDrafts().then(s=>offer(s.rows.some(row=>row.kind==='cut'))).catch(()=>{})
      return
    }
    offer(false)
    if(requested.placement==='new'){
      request(()=>{beginNew();void importPaths(batch,undefined,0,true,requested)})
      return
    }
    if(requested.placement){
      void importPaths(batch,undefined,time,false,requested)
      return
    }
    const empty=!activeSequence(session.read()).clips.length
    void importPaths(batch,undefined,0,!!requested.place||!!requested.path).then(()=>{
      if(empty&&requested.seconds&&activeSequence(session.read()).clips.length)seek(requested.seconds)
    })
  }
  const callbacks=useRef({request,close,importPaths,receive})
  callbacks.current={request,close,importPaths,receive}
  useEffect(()=>{
    mounted.current=true
    const size=()=>setViewSize(window.innerHeight)
    window.addEventListener('resize',size)
    const off=onPrismPayload(raw=>callbacks.current.receive(raw as CutRequest))
    const offClose=onPrismCloseRequested(()=>callbacks.current.request(callbacks.current.close))
    let live=true
    async function init(){
      if(standalone){
        void invoke<number>('cutTimelineHeight').then(value=>{if(live&&value>=155)resize(value)}).catch(()=>{})
        try{
          const data=await invoke<string|null>('cutRecover')
          if(!live)return
          if(data&&JSON.parse(data).version===1){setRecovery(data);ask('recovery')}
          else initialized.current=true
        }catch{initialized.current=true}
        if(live)void prismReady()
      }else if(live&&initialAsset)void callbacks.current.importPaths([initialAsset.path],undefined,0,true)
    }
    queueMicrotask(()=>{if(live)void init()})
    return ()=>{live=false;mounted.current=false;off();offClose();window.removeEventListener('resize',size);clearTimeout(saveTimer.current);clearTimeout(toastTimer.current);stop.current?.abort();cutoutJob.current?.abort()}
  },[])
  async function recover(restore:boolean){
    try{if(restore){await load(recovery);wrote.current=true}else await invoke('cutAutosave',{json:'{}'})}
    catch(e){notice(readable(e));return}
    ask(undefined);setRecovery('');initialized.current=true
    for(const queued of pending.current.splice(0))callbacks.current.receive(queued)
  }
  useEffect(()=>{
    if(!standalone)return
    void prismSetDirty(session.dirty||dialog==='progress')
    void prismSetTitle('IR Cut · '+p.name+(session.dirty?' *':''))
  },[p,dialog,standalone,savedEpoch])
  const wrote=useRef(false)
  useEffect(()=>{
    if(!standalone||recovery||closing.current)return
    clearTimeout(saveTimer.current)
    if(!session.dirty&&!wrote.current)return
    saveTimer.current=window.setTimeout(()=>{
      const dirty=session.dirty
      wrote.current=dirty
      void invoke('cutAutosave',{json:dirty?serialize(session.read()):'{}'}).catch(e=>notice(ui("恢复副本写入失败 · ")+readable(e)))
    },session.dirty?350:0)
    return ()=>clearTimeout(saveTimer.current)
  },[p,standalone,savedEpoch,recovery])
  async function resolvePrompt(choice:'save'|'discard'|'stay'){
    if(choice==='stay'){ask(undefined);if(standalone)void prismConfirmClose(false);return}
    if(choice==='save'&&!(await save()))return
    clearTimeout(saveTimer.current)
    if(standalone)await invoke('cutAutosave',{json:'{}'}).catch(()=>{})
    if(choice==='discard')await archive.current?.save('').catch(()=>{})
    wrote.current=false;ask(undefined);next.current()
  }
  function history(redo=false){run(false);if(redo)session.redo();else session.undo();select([])}
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(drafts||e.defaultPrevented||e.isComposing||fontOwnsKey(e))return
      if(dialog){
        if(e.key==='Escape'&&dialog!=='progress'&&dialog!=='recovery'){if(dialog==='closing')void resolvePrompt('stay');else ask(undefined)}
        if(!(e.target as HTMLElement)?.closest('.cut-modal'))e.stopImmediatePropagation()
        return
      }
      const ctrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
      if(k!==' '&&document.querySelector('[data-cut-pen]'))return
      if(ctrl&&k==='s'){e.preventDefault();void save(e.shiftKey);return}
      if((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]'))return
      if(ctrl&&k==='z')history(e.shiftKey)
      else if(ctrl&&k==='y')add(e.altKey?'adjustment':'solid')
      else if(ctrl&&k==='t')choose('text')
      else if(ctrl&&e.shiftKey&&k==='h')controls(v=>!v)
      else if(ctrl&&k==='o')request(()=>void open())
      else if(ctrl&&k==='i')void pick()
      else if(ctrl&&k==='e'){run(false);if(duration>0)ask('export');else notice(ui("请先添加片段"))}
      else if(ctrl)return
      else if(!e.altKey&&!e.shiftKey&&['v','c','h','z','y','w','q','g'].includes(k)){
        if(k==='q')choose(isShape(tool)?shapes[(shapes.indexOf(tool)+1)%shapes.length]:lastShape.current)
        else choose(({v:'select',c:'razor',h:'hand',z:'zoom',y:'anchor',w:'rotate',g:'pen'} as Record<string,CutTool>)[k])
      }
      else if(k===' '){
        if(!e.repeat&&!hand.current.down){hand.current={down:true,moved:false};hold(true)}
      }
      else if(k==='arrowright'||k==='arrowleft')seek(time+(k==='arrowright'?1:-1)/seq.fps)
      else if(k==='j')play(-1)
      else if(k==='k')run(false)
      else if(k==='l'&&e.shiftKey)play(1)
      else return
      e.preventDefault();e.stopPropagation()
    }
    function release(e?:KeyboardEvent){
      if(e&&e.key!==' ')return
      const start=hand.current.down&&!hand.current.moved&&!dialog&&!document.querySelector('[data-cut-pen]')&&(!e||!fontOwnsKey(e))
      hand.current.down=false;hold(false)
      if(start&&e){e.preventDefault();play()}
    }
    const blur=()=>release()
    window.addEventListener('keydown',key,true);window.addEventListener('keyup',release,true);window.addEventListener('blur',blur)
    return ()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('keyup',release,true);window.removeEventListener('blur',blur)}
  })
  const api:CutProps={seq,media,time,playing,selected,select,seek,commit,notice,drop,registry,registerLut,
    spaceHeld,handDrag:()=>{hand.current.moved=true},
    tool,setTool:choose,maskMode:maskMode&&canMask,showControls,previewDraft,draw,drawMask,openCutout,openEffects,
    curveVisible:curve,toggleCurve:()=>change({curve:!curve})}
  if(tool==='pen')api.penOverlay=view=><CutPen api={api} view={view} exit={()=>{setTool('select');mode(true)}}/>
  function divider(k:'left'|'right'|'curveWidth'){
    return <div className="ct-divider" role="separator" title={ui("拖动调整宽度 · 双击恢复")} onPointerDown={e=>drag(k,e)}
      onDoubleClick={()=>change({[k]:initialCutLayout[k]})}/>
  }
  const modal=!!dialog||drafts
  const reset=usePropertyReset(api,modal||!!draftSeq)
  const preview=usePreview({...api,media:p.media},modal||!!draftSeq||!!reset.active,rate)
  const openedHeight=clamp(height,155,Math.max(155,viewSize-346))
  function rememberHeight(h:number){
    const value=Math.round(clamp(h,155,Math.max(155,viewSize-320)))
    resize(value)
    try{localStorage.setItem('ir.cut.height',String(value))}catch{}
    if(standalone)void invoke('setCutTimelineHeight',{height:value}).catch(e=>notice(readable(e)))
  }
  function resizeStart(e:React.PointerEvent<HTMLDivElement>){
    const y=e.clientY
    const next=(ev:PointerEvent)=>openedHeight+y-ev.clientY
    dividerDrag.start(e.pointerId,
      ev=>resize(clamp(next(ev),155,Math.max(155,viewSize-320))),
      ev=>rememberHeight(next(ev)),
      ()=>resize(height))
  }

  return <main className="ir-cut" data-theme={appearance.tone} onDragOver={e=>e.preventDefault()} onDrop={e=>{
    e.preventDefault();e.stopPropagation();if(!modal)drop(e.dataTransfer)
  }}>
    <CutBoundary area="workspace" {...recoveryActions}>
    <div className="cut-shell" inert={modal} style={{gridTemplateRows:'38px 34px minmax(0,1fr) 5px 28px '+openedHeight+'px'}}>
      <header className="cut-header">
        <PreviewMenu theme={appearance} preview={preview} seq={seq} settings={settingsDialog} pause={()=>run(false)} notice={notice}/>
        <button data-cut-drafts title={ui("本地草稿")} aria-label={ui('本地草稿')} onClick={()=>{run(false);list(true);offer(false)}}><Archive/>{archivedNotice&&ui('本地草稿')}</button>
        <button title={ui("新建工程")} onClick={()=>request(beginNew)}><FilePlus2/></button>
        <button title={ui("打开工程  Ctrl O")} onClick={()=>request(()=>void open())}><FolderOpen/></button>
        <button title={ui("保存工程  ")+hint('Ctrl+S')} disabled={saving} onClick={()=>void save()}><Save/></button>
        <button title={ui("工程另存为  Ctrl Shift S")} onClick={()=>void save(true)}>{ui("另存为")}</button>
        <em/>
        <button title={ui("撤销  ")+hint('Ctrl+Z')} disabled={!session.canUndo} onClick={()=>history()}><Undo2/></button>
        <button title={ui("重做  ")+hint('Ctrl+Shift+Z')} disabled={!session.canRedo} onClick={()=>history(true)}><Redo2/></button>
        <div className="cut-drag" onMouseDown={e=>{if(standalone&&e.button===0&&e.detail===1)void startWindowDrag()}} onDoubleClick={()=>void invoke('windowMaximize')}>
          <span title={file}>{p.name}{session.dirty?' •':''}</span>
        </div>
        <EditorThemeToggle theme={appearance}/>
        <button title={ui("素材面板")} aria-pressed={bin} onClick={()=>change({bin:!bin})}><PanelLeft/></button>
        <button title={ui("属性面板")} aria-pressed={panel} onClick={()=>change({panel:!panel})}><PanelRight/></button>
        <FrameTools api={api} stop={()=>run(false)}/>
        <button className="cut-cta" data-cut-export title={ui("导出序列  Ctrl E")} disabled={!duration} onClick={()=>{run(false);ask('export')}}><Download/>{ui("导出")}</button>
        {standalone&&<><button title={ui("最小化")} onClick={()=>void invoke('windowMinimize')}><Minus/></button>
          <button title={ui("最大化或还原")} onClick={()=>void invoke('windowMaximize')}><Maximize2/></button></>}
        <button title={ui("关闭")} onClick={()=>request(close)}><X/></button>
      </header>
      <Tools api={api} tool={tool} choose={choose} add={add} mask={maskMode&&canMask} canMask={canMask} mode={mode}
        options={options} style={style} guides={()=>controls(v=>!v)}/>
      <div className="cut-deck" style={{gridTemplateColumns:columns}}>
        {bin&&<><aside className="cut-bin">
          <div className="cut-tabs">
            <button aria-pressed={leftTab==='assets'} onClick={()=>left('assets')}>{ui("项目")}</button>
            <button data-open-effects aria-pressed={leftTab==='effects'} onClick={()=>left('effects')}>{ui("效果控件")}</button>
          </div>
          {leftTab==='effects'?<CutBoundary area="effects" {...recoveryActions}><EffectsPanel {...api}/></CutBoundary>:<Bin media={media} library={()=>{run(false);openLibrary(notice)}} add={add} pick={()=>void pick()} relink={m=>void relink(m)} notice={notice} srt={save=>void srt(save)}/>}
        </aside>{divider('left')}</>}
        {curve&&<><CutBoundary area="curve" {...recoveryActions}><CurvePanel {...api}/></CutBoundary>{divider('curveWidth')}</>}
        <CutBoundary area="stage" {...recoveryActions}><Stage {...api} resetPreview={reset.active?.seq} draft={!!reset.active||draftSeq?.id===seq.id} media={p.media} scale={preview.scale} setScale={preview.setScale} cache={preview.cache} seq={draftSeq?.id===seq.id?draftSeq:seq} play={play} tick={tick} rate={rate} loop={loop} toggleLoop={()=>setLoop(!loop)} refresh={savedEpoch}/></CutBoundary>
        {panel&&<>{divider('right')}<CutBoundary area="inspector" {...recoveryActions}><Inspector {...api}/></CutBoundary></>}
      </div>
      <div className="cut-separator" role="separator" title={ui("拖动调整时间轴高度")} onPointerDown={resizeStart} onDoubleClick={()=>rememberHeight(Math.round(viewSize*.37))}/>
      <div className="cut-sequences">
        {!preview.job&&preview.status&&<small className="cut-auto-status" data-auto-status>{preview.status}</small>}
        {preview.job&&<button onClick={preview.stop} title={ui("停止预缓存")}>{ui("停止预缓存 ·")} {preview.stats.size} {ui("帧")}</button>}
        {p.sequences.map(s=><button key={s.id} aria-pressed={s.id===p.active} title={s.name+ui(" · 双击设置")}
          onDoubleClick={settingsDialog} onClick={()=>{if(s.id!==p.active){session.apply(p=>({...p,active:s.id}));select([]);seek(0)}}}>{s.name}</button>)}
        <button title={ui("新建序列")} onClick={newSeq}><Plus/></button>
        <button title={ui("序列设置")} onClick={settingsDialog}><Settings2/></button>
        <i/><small>{ui("时长")}　{formatTimecode(duration)}</small>
      </div>
      <CutBoundary area="timeline" {...recoveryActions}><Timeline {...api} reset={reset} waveDraft={draftSeq??reset.active?.seq} cacheRanges={preview.stats.ranges}/></CutBoundary>
    </div>
    </CutBoundary>
    {drafts&&<DraftShelf kind="cut" active={archive.current?.item.key} close={()=>list(false)}
      restore={async item=>{
        parseProject(item.body)
        request(()=>void load(item.body,undefined,item).catch(e=>notice(readable(e))))
      }}/>}
    {dialog&&<div className="cut-scrim"><section role="dialog" aria-modal="true" className="cut-modal">
      {dialog==='settings'&&<>
        <h2>{ui("工程与序列设置")}</h2>
        <label>{ui("工程名称")}<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={100}/></label>
        <label>{ui("序列名称")}<input value={settings.name} onChange={e=>configure({...settings,name:e.target.value})} maxLength={64}/></label>
        <label>{ui("画面尺寸")}<select value={settings.width+'x'+settings.height} onChange={e=>{const [width,height]=e.target.value.split('x').map(Number);configure({...settings,width,height})}}>
          {modes.map(([label,w,h])=><option key={label} value={w+'x'+h}>{ui(label)}　{w} × {h}</option>)}</select></label>
        <label>{ui("帧率")}<select value={settings.fps} onChange={e=>configure({...settings,fps:Number(e.target.value)})}>{[24,25,30,50,60].map(x=><option key={x} value={x}>{x} fps</option>)}</select></label>
        {cache&&<label>{ui("兼容预览缓存 ·")} {(cache.bytes/1048576).toFixed(1)} MB
          <button type="button" disabled={!cache.files||!!cache.running} onClick={()=>void clearMediaProxies().then(setCache).catch(e=>notice(readable(e)))}>{ui("清理缓存")}</button></label>}
        <footer><button onClick={()=>ask(undefined)}>{ui("取消")}</button><button className="cut-cta" onClick={()=>applySettings()}>{ui("应用")}</button></footer>
      </>}
      {dialog==='closing'&&<>
        <h2>{ui('本次修改尚未安全保存')}</h2><p>{ui('请检查草稿空间，或先保存剪辑工程。')}</p>
        <footer><button onClick={()=>void resolvePrompt('stay')}>{ui("继续编辑")}</button><button onClick={()=>void resolvePrompt('discard')}>{ui("不保存")}</button>
          <button className="cut-cta" disabled={saving} onClick={()=>void resolvePrompt('save')}>{ui("保存工程")}</button></footer>
      </>}
      {dialog==='recovery'&&<>
        <h2>{ui("上次剪辑还有未保存的内容")}</h2><p>{ui("恢复副本保留了时间轴、关键帧和效果。打开后可以另存为新工程。")}</p>
        <footer><button onClick={()=>void recover(false)}>{ui("放弃副本")}</button><button className="cut-cta" onClick={()=>void recover(true)}>{ui("恢复工程")}</button></footer>
      </>}
      {dialog==='export'&&<ExportPanel seq={seq} selected={selected} workArea={seq.workArea?playbackWindow(seq):undefined} onCancel={()=>ask(undefined)} onExport={opts=>void render(opts)}/>}
      {dialog==='progress'&&<><h2>{progress.stage}</h2><progress value={progress.value} max={1}/><footer>{Math.floor(progress.value*100)}%<button onClick={()=>stop.current?.abort()}>{ui("取消导出")}</button></footer></>}
    </section></div>}
    {matting&&<output className="cut-notice ct-job">{ui("本地抠图 ·")} {matting} <button onClick={()=>cutoutJob.current?.abort()}>{ui("取消")}</button></output>}
    {message&&<output className="cut-notice" role="status" onClick={()=>show('')}>{message}</output>}
  </main>
}

// Recorded once, on module evaluation (including the sketchbook return path).
if (typeof window !== 'undefined') window.performance?.mark?.('ir:cut-module')
