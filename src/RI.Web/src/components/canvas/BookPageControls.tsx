import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useEffect,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,FilePlus2,X} from 'lucide-react'
import type {Book} from '../../utils/notebookBookshelfModel'
import {pageNumber,insertSheet,removeSheet} from '../../utils/bookSheets'
import {useBackdropDismissal} from '../../hooks/useBackdropDismissal'
import type {useBookPagination} from './useBookPagination'

type Page=ReturnType<typeof useBookPagination>
export function BookPageControls({book,page,edit,brush,save,onNavigate,menu,open}:{
  book:Book;page:Page;edit:boolean;brush:boolean;save:(book:Book)=>void
  onNavigate:(p:{id:string;offset:number})=>void;menu:boolean;open:(value:boolean)=>void
}){
  useUiLocale()

  const [value,set]=useState('')
  const [deleting,ask]=useState(false)
  const input=useRef<HTMLInputElement>(null)
  const atEnd=page.end===page.total
  const pos=menu?page.pages.current[page.active-1]?.anchor():undefined
  const sheet=pos&&book.blocks.find(b=>b.id===pos.id)?.sheet
  const close=()=>{ask(false);open(false)}
  const backdrop=useBackdropDismissal(close)
  const dest=pageNumber(value,page.total)
  useEffect(()=>{
    if(!menu){ask(false);return}
    set(String(page.active))
    const frame=requestAnimationFrame(()=>input.current?.select())
    return ()=>cancelAnimationFrame(frame)
  },[menu,page.active])
  function add(append:boolean){
    const before=append?undefined:page.pages.current[page.active]?.anchor()
    const next=insertSheet(book,before)
    close();onNavigate(next.place)
    page.afterChange(next.place,true)
    save(next.book)
    if(edit&&!brush)requestAnimationFrame(()=>{
      const field=document.getElementById('book-'+next.place.id)?.querySelector('textarea')
      field?.focus({preventScroll:true})
    })
  }
  function erase(){
    if(!sheet)return
    const next=removeSheet(book,sheet)
    const i=book.blocks.findIndex(b=>b.sheet===sheet)
    const place={id:next.blocks[i]?.id??next.blocks[i-1]?.id??'',offset:0}
    close();onNavigate(place);page.afterChange(place,false);save(next)
  }
  function jump(n:number){
    const p=page.pages.current[n-1]
    if(!p)return
    close();onNavigate(p.anchor());page.jumpPage(n-1)
  }
  return <>
    <div className="bk-pager">
      <button disabled={brush||page.number===1} onClick={()=>page.step(-1)} title={ui("上一页（← / PageUp）")}><ChevronLeft size={16}/>{ui("上一页")}</button>
      <button className="bk-number" disabled={brush} aria-label={ui("跳转页码")} title={ui("跳转页码 · Ctrl+G")} onClick={()=>open(true)}>
        <output aria-live="polite">{page.number}{page.end>page.number&&<>–{page.end}</>}<span>/</span>{page.total}</output>
      </button>
      <button aria-label={ui("下一页")} disabled={brush||atEnd&&!edit} onClick={()=>atEnd?add(true):page.step(1)}
        title={atEnd&&edit?ui("下一页 · 创建空白书页"):ui("下一页（→ / PageDown）")}>{ui("下一页")}<ChevronRight size={16}/></button>
      {(edit||brush)&&<button className="bk-add-sheet" title={ui("在书末新增空白书页")} aria-label={ui("新增书页")} onClick={()=>add(true)}><FilePlus2 size={16}/><span>{ui("新增书页")}</span></button>}
    </div>
    {menu&&<div className="bk-shade" {...backdrop}>
      <section className="bk-dialog bk-page-jump" role="dialog" aria-label={ui("书页导航")}>
        <div><h2>{deleting?ui("删除手动书页"):ui("前往书页")}</h2><button aria-label={ui("关闭书页导航")} onClick={close}><X size={16}/></button></div>
        {deleting?<><p>{ui("第")} {page.active} {ui("页所在的手动书页及其自动续页将一起移除，包括正文、书签、贴图和笔迹。图库原图会保留。")}</p>
          <footer><button autoFocus onClick={()=>ask(false)}>{ui("取消")}</button><button onClick={erase}>{ui("确认删除书页")}</button></footer></>:
        <><form onSubmit={e=>{e.preventDefault();if(dest)jump(dest)}}>
          <label>{ui("第")} <input ref={input} inputMode="numeric" aria-label={ui("目标页码")} value={value} onChange={e=>set(e.target.value)} autoFocus/> {ui("页，共")} {page.total} {ui("页")}</label>
          <button type="submit" disabled={!dest}>{ui("跳转")}</button>
        </form>
        <div><button onClick={()=>jump(1)}>{ui("首页")}</button><button onClick={()=>jump(page.total)}>{ui("末页")}</button></div>
        {edit&&<small>{ui("当前操作页 · 第")} {page.active} {ui("页")}</small>}
        {edit&&<footer>
          {sheet&&<button className="bk-erase-sheet" onClick={()=>ask(true)}>{ui("删除手动书页")}</button>}
          <button onClick={()=>add(false)}>{ui("在第 {} 页后插入",page.active)}</button>
        </footer>}</>}
      </section>
    </div>}
  </>
}
