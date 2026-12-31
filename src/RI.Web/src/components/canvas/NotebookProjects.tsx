import { tr as ui } from '../../utils/uiLanguage.ts'
import {useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {ArrowDownToLine,ArrowUpFromLine,BookOpen,NotebookText,X} from 'lucide-react'
import {useInterfaceLanguage} from '../../utils/uiLanguage'
import type {Book} from '../../utils/notebookBookshelfModel'
import type {NotebookNote,PersistedNotebookState} from '../../utils/notebookModel'
import {NOTEBOOK_STORAGE_KEY} from '../../utils/notebookModel'
import {notebookStore} from '../../utils/notebookStore'
import {safeSetJson} from '../../utils/safeStorage'
import {acceptImportedShelf,allPlaces,ensureShelfLoaded,readPlace} from '../../utils/bookshelfStore'
import {exportPortable,importPortable} from '../../utils/portableProjects'
import {packNotes,unpackNotes,packBook,unpackBook,shareable,type BookPackage,type NotePackage} from '../../utils/notebookTransfer'
import '../../styles/notebook-projects.css'

type Toast=(s:string)=>void
type Scope='current'|'pick'|'category'|'all'
const message=(error:unknown)=>error instanceof Error?error.message:String(error)
function useText(){
  const en=useInterfaceLanguage()==='en'
  return (cn:string,english:string)=>en?english:ui(cn)
}

// Native dialog keeps keyboard focus in the export choices. It is destroyed
// on close, so no selections leak into the next export.
function ExportDialog({book,title,close,children,run,disabled,toast}:{
  book?:boolean;title:string;close:()=>void;children:ReactNode;run:()=>Promise<string|null>;disabled?:boolean;toast:Toast
}){
  const t=useText()
  const ref=useRef<HTMLDialogElement>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  useLayoutEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  async function submit(){
    if(disabled||busy)return
    setBusy(true);setError('')
    try{
      const path=await run()
      if(path){close();toast(t('工程已导出 · ','Project saved · ')+path)}
    }catch(e){setError(message(e))}
    finally{setBusy(false)}
  }
  return createPortal(<dialog ref={ref} className="ir-writing-transfer" aria-label={title}
      onCancel={e=>{e.preventDefault();if(!busy)close()}} onPointerDown={e=>e.stopPropagation()}>
    <header>
      {book?<BookOpen size={20}/>:<NotebookText size={20}/>}
      <h2>{title}</h2><code>{book?'.irbook':'.irnote'}</code>
      <button type="button" title={t('关闭','Close')} aria-label={t('关闭','Close')} disabled={busy} onClick={close}><X size={17}/></button>
    </header>
    <section>{children}</section>
    {error&&<p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={close}>{t('取消','Cancel')}</button>
      <button type="button" data-note-save={book?undefined:true} data-book-save={book?true:undefined}
        className="ir-writing-confirm" disabled={disabled||busy} onClick={()=>void submit()}>
        <ArrowUpFromLine size={15}/>{busy?t('正在导出…','Exporting…'):t('导出工程','Export project')}
      </button>
    </footer>
  </dialog>,document.body)
}

export function NoteProjects({state,categoryId,note,toast,onImported}:{
  state:PersistedNotebookState;categoryId:string;note?:NotebookNote;toast:Toast;onImported?:()=>void
}){
  const t=useText()
  const [scope,setScope]=useState<Scope>()
  const [picked,pick]=useState<Set<string>>(new Set())
  const [category,choose]=useState(categoryId)
  async function load(){
    try{
      let imported=0
      const ok=await importPortable<NotePackage>('irnote',payload=>{
        const result=unpackNotes(notebookStore.getSnapshot().state,payload)
        imported=result.count
        return {section:'notebookV1',value:result.state,apply:()=>{
          safeSetJson(NOTEBOOK_STORAGE_KEY,result.state)
          notebookStore.acceptImportedNotes(result.state,result.first)
        }}
      })
      if(ok){onImported?.();toast(t(ui("已导入笔记 · ")+imported+ui(" 篇，提醒默认关闭"),'Imported '+imported+' notes with reminders turned off'))}
    }catch(e){toast(message(e))}
  }
  function show(){
    choose(categoryId)
    pick(new Set(note?[note.id]:[]))
    setScope(note?'current':'category')
  }
  const available=scope?state.notes.filter(shareable):[]
  const selected=available.filter(n=>scope==='current'?note?.id===n.id:scope==='category'?n.categoryId===category:scope==='pick'?picked.has(n.id):true)
  const current=state.categories.find(c=>c.id===category)
  const choices:[Scope,string][]=[
    ...(note?[['current',t('本篇','Current')] as [Scope,string]]:[]),
    ['category',t('按分类','Category')],['pick',t('多选','Select')],['all',t('全部','All')]]
  const label=t('导出笔记工程','Export notes')
  return <>
    {!note&&<button className="cs-nb-btn" type="button" data-note-import title={t('导入笔记工程 .irnote','Import notes · .irnote')}
        onClick={()=>void load()}><ArrowDownToLine size={14}/>{t('导入','Import')}</button>}
    {(!note||shareable(note))&&<button type="button" title={label} aria-label={label} data-note-export={note?undefined:true}
        data-note-export-current={note?true:undefined} className={'cs-nb-btn'+(note?' ghost icon-only':'')} onClick={show}>
      <ArrowUpFromLine size={14}/>{!note&&t('导出','Export')}
    </button>}
    {scope&&<ExportDialog title={label} close={()=>setScope(undefined)} disabled={!selected.length} toast={toast}
      run={()=>exportPortable('irnote',selected.length===1?selected[0].title||t('未命名笔记','Untitled note'):
        scope==='category'?current?.name||t('笔记分类','Category'):t('笔记合集','My notes'),
        packNotes(notebookStore.getSnapshot().state,new Set(selected.map(n=>n.id))))}>
      <div className="ir-writing-scopes">{choices.map(([id,name])=>
        <button type="button" key={id} data-note-scope={id} aria-pressed={scope===id} onClick={()=>setScope(id)}>{name}</button>)}</div>
      {scope==='category'&&<select data-note-category aria-label={t('分类','Category')} value={category} onChange={e=>choose(e.target.value)}>
        {state.categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select>}
      <div className="ir-writing-list">
        {(scope==='pick'?available:selected).map(n=><label key={n.id} className="ir-writing-row">
          {scope==='pick'&&<input type="checkbox" data-note-pick={n.id} checked={picked.has(n.id)} onChange={e=>{
            const next=new Set(picked)
            if(e.target.checked)next.add(n.id);else next.delete(n.id)
            pick(next)
          }}/>}
          <span title={n.title}>{n.title.trim()||t('未命名笔记','Untitled note')}</span>
          <small>{state.categories.find(c=>c.id===n.categoryId)?.name}</small>
        </label>)}
        {!(scope==='pick'?available:selected).length&&<small>{t('没有可导出的笔记','No notes to export')}</small>}
      </div>
      <strong>{t(ui("已选 ")+selected.length+ui(" 篇"),'Selected '+selected.length)} · {selected.reduce((sum,n)=>sum+n.images.length,0)} {t('张参考图','images')}</strong>
      <small>{t('附带笔记中的图片与待办。导入时提醒保持关闭。分享前请核对所选内容，不含内置开发记录。','Images and tasks are included. Reminders stay off on import. Check the selection before sharing. Built-in progress notes are excluded.')}</small>
    </ExportDialog>}
  </>
}

export function ImportBook({toast}:{toast:Toast}){
  const t=useText()
  async function load(){
    try{
      let title=''
      const ok=await importPortable<BookPackage>('irbook',payload=>{
        const current=ensureShelfLoaded()
        if(!current)throw Error(t('书架暂时无法写入','Bookshelf unavailable'))
        const {shelf,book,place}=unpackBook(current,payload)
        title=book.title
        const positions=place?{...allPlaces(),[book.id]:place}:undefined
        return {section:'bookshelfV1',value:shelf,positions,apply:()=>acceptImportedShelf(shelf,positions)}
      })
      if(ok)toast(t('已导入书本 · ','Imported book · ')+title)
    }catch(e){toast(message(e))}
  }
  return <button type="button" data-book-import title={t('导入书本工程 .irbook','Import book · .irbook')} onClick={()=>void load()}>
    <ArrowDownToLine size={15}/>{t('导入工程','Import project')}
  </button>
}

export function ExportBook({book,toast,disabled}:{book:Book;toast:Toast;disabled?:boolean}){
  const t=useText()
  const [open,show]=useState(false)
  const [marks,keepMarks]=useState(true)
  const [progress,keepProgress]=useState(false)
  const label=t('导出书本工程','Export book')
  const place=open?readPlace(book.id):undefined
  return <>
    <button type="button" data-book-export={book.id} title={label} aria-label={label} disabled={disabled}
      onClick={()=>{keepMarks(true);keepProgress(false);show(true)}}><ArrowUpFromLine size={15}/></button>
    {open&&<ExportDialog book title={label} close={()=>show(false)} toast={toast}
      run={()=>exportPortable('irbook',book.title,packBook(book,marks,progress&&place?place:undefined))}>
      <strong className="ir-writing-title">{book.title}</strong>
      <small>{t('包含目录、正文、封面、插图、贴图和画笔笔迹。导入后可继续编辑。','Includes contents, editable text, cover, illustrations, stickers and ink.')}</small>
      {!!book.marks?.length&&<label><input type="checkbox" data-book-marks checked={marks} onChange={e=>keepMarks(e.target.checked)}/>
        {t('包含书签','Include bookmarks')} · {book.marks.length}</label>}
      {place?.id&&<label><input type="checkbox" data-book-place checked={progress} onChange={e=>keepProgress(e.target.checked)}/>
        {t('包含阅读进度','Include reading position')}</label>}
    </ExportDialog>}
  </>
}

