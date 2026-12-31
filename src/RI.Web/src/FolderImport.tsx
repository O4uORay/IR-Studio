import type { PickerView } from './utils/importSelection'
import { MixedImport } from './components/canvas/addAssets/MixedImport'
import type { MixedCommit } from './components/canvas/addAssets/useMixedPlan'
import {ImportReview,type Preview} from './components/canvas/ImportReview'
import {dropMode,dropStorage,saveDropMode} from './utils/dropPreferences'
import { tr as ui, useInterfaceLanguage as useUiLocale } from './utils/uiLanguage.ts'
import { invoke, onFolderProgress } from './bridge'
import type { ImportProgress } from './types'

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ChevronDown, FolderOpen, X } from 'lucide-react'
import { FloatingInkShell } from './components/canvas/FloatingInkShell'
import './folderImport.css'
import './styles/drop-import.css'
import {createPortal} from 'react-dom'

export type ImportHandle = { start: () => void;startFiles:()=>void; browse:()=>void }
function summary(t: ImportProgress) {
  switch (t.phase) {
    case 'waiting': return ui("已接收 · 准备扫描")
    case 'scanning': return ui("正在扫描素材 · 已发现 ") + t.found
    case 'indexing': return t.found ? ui("正在添加 ") + t.processed + '/' + t.found + ' · ' + Math.floor(t.processed*100/t.found) + '%' : ui("正在核对目录")
    case 'cancelled': return t.folderId ? ui("已取消 · 保留新增 ") + t.added : t.name ? ui("已取消扫描") : ui("已取消选择")
    case 'failed': return ui("导入失败 · ") + (t.error || ui("请重试"))
    case 'completed':
      if (t.failed || t.directoryErrors) return ui("部分失败 · 新增 ") + t.added + ui(" · 失败 ") + (t.failed + t.directoryErrors)
      if (t.warnings) return ui("索引完成 · 有 ") + t.warnings + ui(" 项警告")
      if (!t.found) return t.skipped ? ui("没有支持的素材 · 跳过 ") + t.skipped : ui("文件夹为空或没有可见文件")
      if (t.existing === t.found) return ui("素材全部已存在 · ") + t.existing + ui(" 项")
      return ui("索引完成 · 新增 ") + t.added + (t.updated ? ui(" · 更新 ") + t.updated : '')
  }
}

type Props = {
  ref: Ref<ImportHandle>
  pickerView: PickerView
  onPickerViewChange: (view: PickerView) => void
  destination:{name:string;favorite:boolean;album?:string}
  addToAlbum:(id:string,ids:number[])=>void
  onReturn:()=>void
  accepted: () => void
  refresh: () => Promise<boolean>
  view: (id: number) => void
}

export function FolderImport({ref, ...props}: Props) {
  useUiLocale()

  const [browsing,browse]=useState(false)
  const pickerOpen=useRef(false)
  const [excluded,setExcluded]=useState<Set<number>>(new Set())
  const submitting=useRef(false)
  const [decision,ask]=useState(false)
  const [preview,show]=useState<Preview>()
  const [paging,loadingPage]=useState(false)
  const [filter,choose]=useState('all')
  const [dragging,drag]=useState(false)
  const [destination,target]=useState(props.destination)
  const request=useRef(0)
  const [task, setTask] = useState<ImportProgress>()
  const [open, expand] = useState(false)
  const [stopping, stop] = useState(false)
  const [notice, message] = useState('')
  const [pos, move] = useState<[number, number]>([.5, 0])
  const current = useRef<string | null>(null)
  const live = useRef(false)
  const callbacks = useRef(props)
  callbacks.current = props
  const accepted = useRef(false)
  const finalId = useRef('')

  function progress(t: ImportProgress) {
    if (!live.current || current.current !== t.id) return
    if (finalId.current === t.id) return
    if (!accepted.current) {
      accepted.current = true
      callbacks.current.accepted()
    }
    setTask(t)
  }
  async function finish(t: ImportProgress) {
    if (!live.current || current.current !== t.id) return
    if (t.name || t.folderId) progress(t)
    else setTask(t)
    finalId.current = t.id
    if (t.folderId && !await callbacks.current.refresh() && live.current) message(ui("图库刷新未完成，请手动刷新"))
    current.current = null
  }
  useEffect(() => {
    live.current = true
    const off = onFolderProgress(progress)
    let closed = false
    let timer: number | undefined
    // A reloaded WebView has no pending promise for the previous request.
    async function recover(previous?: string) {
      const t = await invoke<ImportProgress | null>('folderImportStatus').catch(() => null)
      if (closed || (current.current && current.current !== previous)) return
      if (!t || (previous && previous !== t.id)) {
        if (previous) { current.current = null; setTask(undefined); message('') }
        return
      }
      if (!previous && t.finished) return
      current.current = t.id
      accepted.current = true
      if (t.finished) void finish(t)
      else { progress(t); timer = window.setTimeout(() => void recover(t.id), 750) }
    }
    void recover()
    return () => { closed = true; live.current = false; off(); clearTimeout(timer) }
  }, [])
  function failed(id:string) {
    if(live.current&&current.current===id){
      current.current=null;show(undefined);setTask(undefined)
      message(ui('无法添加文件夹，请等待其他扫描结束后重试'))
    }
  }
  function openPicker(){
    if(current.current||pickerOpen.current){expand(true);return}
    setTask(undefined)
    message('');stop(false);ask(false)
    target({name:'',favorite:false})
    callbacks.current.accepted()
    pickerOpen.current=true
    browse(true)
  }
  function closePicker(back=false){
    pickerOpen.current=false
    browse(false)
    if(back)callbacks.current.onReturn()
  }

  function start(files?:File[],override?:Props["destination"],picker=false,shift=false) {
    if(pickerOpen.current)return
    if(current.current){expand(true);return}
    setExcluded(new Set())
    const id=crypto.randomUUID()
    target(override??(files?callbacks.current.destination:{name:'',favorite:false}))
    current.current=id
    accepted.current=false
    stop(false);message('');expand(false);setTask(undefined);choose('all')
    ask(false)
    void invoke<Preview|null>(files?'previewDrop':picker?'previewFiles':'previewFolder',{id},files).then(p=>{
      if(!live.current||current.current!==id)return
      setTask(undefined)
      if(p){
        loadingPage(false);callbacks.current.accepted();show(p)
        if(files&&!override&&!p.folder&&p.total){
          const mode=shift?'ask':dropMode()
          if(mode==='gallery'||mode==='edit')void applyDrop(p,mode,false)
          else ask(true)
        }
      }
      else current.current=null
    }).catch(()=>failed(id))
  }
  useImperativeHandle(ref,()=>({browse:openPicker,start:()=>start(),startFiles:()=>start(undefined,undefined,true)}))
  useEffect(()=>{
    const zone=(e:DragEvent)=>e.dataTransfer?.types.includes('Files')&&e.target instanceof Element&&
      e.target.closest<HTMLElement>('[data-import-zone=true],.d04-dropzone,[data-import-target],[data-category-album-id],.cs-vms-stage')
    const over=(e:DragEvent)=>{
      if(!zone(e)){drag(false);return}
      e.preventDefault();drag(true)
      if(e.dataTransfer)e.dataTransfer.dropEffect='copy'
    }
    const leave=(e:DragEvent)=>{if(!e.relatedTarget)drag(false)}
    const drop=(e:DragEvent)=>{
      drag(false)
      const surface=zone(e)
      if(!surface)return
      e.preventDefault();e.stopPropagation()
      const files=Array.from(e.dataTransfer?.files??[])
      const kind=surface.dataset.importTarget
      const album=surface.dataset.categoryAlbumId
      const queue=surface.classList.contains('cs-vms-stage')
      const dest=queue?{album:'@queue',favorite:false,name:ui('播放队列')}:album?{album,favorite:false,
        name:surface.querySelector('.cs-side-label')?.textContent??ui('分类相册')}:
        kind||surface.classList.contains('d04-dropzone')?{favorite:kind==='favorite',name:kind==='favorite'?ui('收藏夹'):ui('素材库')}:undefined
      if(files.length)start(files,dest,false,e.shiftKey)
      else message(ui('请拖入本地素材或文件夹'))
    }
    window.addEventListener('dragover',over,true)
    window.addEventListener('dragleave',leave,true)
    window.addEventListener('drop',drop,true)
    return ()=>{
      window.removeEventListener('dragover',over,true)
      window.removeEventListener('dragleave',leave,true)
      window.removeEventListener('drop',drop,true)
    }
  },[])
  function discard(){
    if(!preview)return
    request.current++
    void invoke('discardPreview',{id:preview.id}).catch(()=>{})
    current.current=null;show(undefined);loadingPage(false)
  }
  async function page(filter:string,offset=0,recursive=preview?.recursive) {
    if(!preview)return
    const seq=++request.current
    loadingPage(true)
    try {
      const p=await invoke<Preview>('previewPage',{id:preview.id,offset,recursive,filter})
      if(seq===request.current){show(p);choose(filter)}
    }catch{failed(preview.id)}finally{if(seq===request.current)loadingPage(false)}
  }
  async function applyDrop(p:Preview,mode:string,save:boolean){
    if(save)saveDropMode(mode)
    ask(false)
    if(mode==='gallery'){
      await confirm(p,dropStorage()!=='link',true);return
    }
    show(undefined)
    try{await invoke('editSelection',{id:p.id});current.current=null}
    catch(e){current.current=null;message(String(e));void invoke('discardPreview',{id:p.id}).catch(()=>{})}
  }
  async function confirm(p:MixedCommit|undefined=preview,copy=false,automatic=false,excludedIds=new Set<number>(),session?:string){
    if(!p||submitting.current)return false
    submitting.current=true
    request.current++
    const {id,recursive}=p
    if(session){
      current.current=id
      accepted.current=true
      stop(false);message('');expand(false)
      setTask({id,kind:'folder',phase:p.direct?'scanning':'indexing',name:'',started:Date.now(),canCancel:true,
        found:0,processed:0,added:0,existing:0,updated:0,skipped:0,failed:0,directoryErrors:0,warnings:0})
    }
    show(undefined)
    try {
      const result=await invoke<ImportProgress&{assetIds?:number[]}>(p.direct?'importMixed':'confirmImport',{
        id,recursive,session,...(p.direct??{copy,excluded:automatic?[]:[...excludedIds]}),
        favorite:!automatic&&destination.favorite,collectIds:!automatic&&!!destination.album
      })
      await finish(result)
      if(!automatic&&destination.album&&result.assetIds?.length)callbacks.current.addToAlbum(destination.album,result.assetIds)
      if(session&&live.current)closePicker()
      return true
    }catch{
      failed(id)
      return false
    }finally{submitting.current=false}
  }
  useEffect(() => {
    if (open || (!task?.finished && task)) return
    const timer = window.setTimeout(() => { setTask(undefined); message('') }, task?.error || notice ? 15000 : 8000)
    return () => clearTimeout(timer)
  }, [task, open, notice])
  const picker=browsing&&<MixedImport view={props.pickerView} onViewChange={props.onPickerViewChange}
    onClose={()=>closePicker()} onBack={()=>closePicker(true)}
    onCommit={(p,excludedIds,session)=>confirm(p,false,false,excludedIds,session)}/>
  if(preview)return <ImportReview excluded={excluded} onExcluded={setExcluded} preview={preview} filter={filter} paging={paging} destination={destination}
    decision={decision} applyDrop={applyDrop} page={page} discard={discard} confirm={selected=>confirm(preview,false,false,selected)}/>
  if(dragging&&!current.current&&!browsing)return createPortal(<div className="ir-import-hover">{ui('松开鼠标预览素材')}</div>,document.body)
  // Keep MixedImport mounted through validation. Unmounting it would revoke the session.
  const feedback=!!task||(!browsing&&!!notice)
  const label = task ? summary(task) : notice
  const known = task && task.phase === 'indexing' && task.found > 0
  const hide = () => { setTask(undefined); message(''); expand(false) }
  return <>{picker}{feedback&&<div className="folder-feedback" data-phase={task?.phase ?? 'error'}>
    <FloatingInkShell pos={pos} defaultPos={[.5,0]} onCommitPos={move} insets={{top:54}}
      folded={false} panelOpen={open} panelKey="folder" onClosePanel={() => expand(false)}
      panelContent={task && <div className="folder-info">
        <strong>{task.name || ui("添加素材文件夹")}</strong>
        <div>{label}</div>
        <div>{ui("发现")} {task.found} {ui("· 已处理")} {task.processed} {ui("· 跳过")} {task.skipped}</div>
        <div>{ui("新增")} {task.added} {ui("· 已存在")} {task.existing} {ui("· 更新")} {task.updated}</div>
        <div>{ui("失败")} {task.failed} {ui("· 目录异常")} {task.directoryErrors} {ui("· 警告")} {task.warnings}</div>
        {task.error && <div>{task.error}</div>}
        {notice && <div>{notice}</div>}
        {task.canCancel && <button data-cancel-import className="cs-ghost-btn" disabled={stopping} onClick={() => {
          stop(true)
          void invoke<boolean>('cancelFolderImport',{id:task.id}).then(ok=>{
            if(!ok)throw Error('cancel')
          }).catch(() => { if(current.current===task.id){stop(false);message(ui("取消请求未送达"))} })
        }}>{stopping ? ui("正在停止…") : ui("取消导入 · 保留已提交项")}</button>}
        {task.finished && task.folderId && <button className="cs-ghost-btn" onClick={() => { props.view(task.folderId!); hide() }}>{ui("查看目录")}</button>}
      </div>}>
      <button disabled={!task} className="folder-summary" aria-expanded={open} onClick={() => expand(!open)}>
        <FolderOpen size={16}/><span role="status" aria-live={task?.canCancel ? "off" : "polite"}>{label}</span>{task && <ChevronDown size={14}/>}
      </button>
      {task?.canCancel ? <div className="folder-track" role="progressbar" aria-label={ui("导入素材")}
        aria-valuenow={known ? task.processed : undefined} aria-valuemax={known ? task.found : undefined}>
        <i style={known ? {width: task.processed/task.found*100+'%'} : undefined}/>
      </div> : <button aria-label={ui("关闭导入结果")} onClick={hide}><X size={14}/></button>}
    </FloatingInkShell>
  </div>}</>
}
