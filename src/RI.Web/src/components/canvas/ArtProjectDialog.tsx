import {useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {ArrowUpFromLine, Layers, X} from 'lucide-react'
import {type Book, isSketchbook} from '../../utils/notebookBookshelfModel'
import {acceptImportedShelf,ensureShelfLoaded} from '../../utils/bookshelfStore'
import {flushPendingSketchPages} from '../../utils/sketchbookStore'
import {exportPortable,importPortable} from '../../utils/portableProjects'
import { tr as ui,useInterfaceLanguage} from '../../utils/uiLanguage'
import '../../styles/art-project.css'

export async function importArtProject(){
  let title=''
  const ok=await importPortable<{version:1;book:Book}>('irart',data=>{
    const shelf=ensureShelfLoaded(),b=data.book
    if(!shelf||!isSketchbook(b)||!b.sketchPages?.length||!b.id||typeof b.title!=='string'||!Number.isInteger(b.tone)||
       b.sketchPages.some(p=>typeof p.id!=='string'||(p.name!==undefined&&typeof p.name!=='string')||
       (p.paper!==undefined&&typeof p.paper!=='string')||!Number.isFinite(p.updated)||!Number.isFinite(p.strokeCount))||
       shelf.books.some(item=>item.id===b.id))throw Error(ui('画册数据不完整，已取消导入'))
    const existing=new Set(shelf.books.map(item=>item.title))
    const raw=b.title.trim().slice(0,90)||ui('未命名画本')
    title=raw
    for(let k=1;existing.has(title);k++)title=raw+ui(' · 副本')+(k===1?'':' '+k)
    const book:Book={id:b.id,kind:'sketchbook',title,subtitle:typeof b.subtitle==='string'?b.subtitle:'',tone:b.tone,
      blocks:[],updated:Date.now(),sketchPages:b.sketchPages,coverPageId:b.coverPageId}
    const value={...shelf,books:[...shelf.books,book]}
    return {section:'bookshelfV1',value,apply:()=>acceptImportedShelf(value)}
  })
  return ok?title:null
}

export function ArtProjectDialog({book,current,close,toast}:{
  book:Book;current?:string;close:()=>void;toast:(s:string)=>void
}){
  const en=useInterfaceLanguage()==='en'
  const txt=(zh:string,english:string)=>en?english:ui(zh)
  const ref=useRef<HTMLDialogElement>(null)
  const [mode,setMode]=useState<'all'|'single'|'pick'>(current?'single':'all')
  const [chosen,pick]=useState(()=>new Set(current?[current]:[]))
  const [err,fail]=useState(''),[busy,lock]=useState(false)
  const pages=book.sketchPages??[]
  const selected=pages.filter(p=>mode==='all'||(mode==='single'?p.id===current:chosen.has(p.id)))
  useLayoutEffect(()=>{
    const panel=ref.current!
    panel.showModal()
    return ()=>panel.close()
  },[])
  async function run(){
    if(busy||!selected.length)return
    lock(true);fail('')
    try{
      await flushPendingSketchPages(book.id)
      const latest=ensureShelfLoaded()?.books.find(b=>b.id===book.id)
      if(!latest?.sketchPages)throw Error(ui('请重新打开画册'))
      const ids=new Set(selected.map(p=>p.id))
      const sketchPages=latest.sketchPages.filter(p=>ids.has(p.id))
      if(sketchPages.length!==selected.length)throw Error(ui('画页发生变化，请重新选择'))
      const {id,kind,title,subtitle,tone,updated,coverPageId}=latest
      const payload={version:1,book:{id,kind,title,subtitle,tone,updated,blocks:[],sketchPages,
        coverPageId:coverPageId&&ids.has(coverPageId)?coverPageId:undefined}}
      const path=await exportPortable('irart',title+(mode==='all'?'':' · '+selected.length+'页'),payload)
      if(path){close();toast(txt('工程已导出 · ','Project saved · ')+path)}
    }catch(e){fail(e instanceof Error?e.message:String(e))}
    finally{lock(false)}
  }
  return createPortal(<dialog ref={ref} className="ir-art-share" onCancel={e=>{e.preventDefault();if(!busy)close()}}
    onKeyDown={e=>e.stopPropagation()} aria-label={txt('导出画册工程','Export sketchbook')}>
    <header><Layers size={18}/><strong>{txt('导出画册工程','Export sketchbook')}</strong><code>.irart</code>
      <button type="button" disabled={busy} onClick={close} title={txt('关闭','Close')}><X size={16}/></button></header>
    <h3>{book.title}</h3>
    <section>{(['all','single','pick'] as const).map(k=>k==='single'&&!current?null:
      <button type="button" key={k} data-art-scope={k} aria-pressed={k===mode} onClick={()=>setMode(k)}>
      {k==='all'?txt('整本画册','All pages'):k==='single'?txt('当前画页','Current page'):txt('选择画页','Select pages')}</button>)}</section>
    {mode==='pick'&&<div className="ir-art-page-list">{pages.map((p,i)=><label key={p.id}>
      <input type="checkbox" data-art-pick={i} checked={chosen.has(p.id)} onChange={()=>pick(prev=>{
        const next=new Set(prev);if(!next.delete(p.id))next.add(p.id);return next
      })}/><span>{p.name||txt('第 '+(i+1)+' 页','Page '+(i+1))}</span><small>{p.width} × {p.height}</small>
    </label>)}</div>}
    <p>{txt('保留图层、笔迹、蒙版和图片。分享前请核对隐藏图层。','Includes layers, strokes, masks and images. Check hidden layers before sharing.')}</p>
    {err&&<p role="alert">{err}</p>}
    <footer><small>{selected.length} / {pages.length} {txt('页','pages')}</small>
      <button type="button" disabled={busy} onClick={close}>{txt('取消','Cancel')}</button>
      <button type="button" data-art-save disabled={busy||!selected.length} onClick={()=>void run()}>
        <ArrowUpFromLine size={14}/>{txt('导出工程','Export')}</button></footer>
  </dialog>,document.body)
}
