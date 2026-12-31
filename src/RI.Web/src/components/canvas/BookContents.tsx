import { BookOpen, Check, ChevronDown, ChevronRight, FileText, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { uiLanguages } from '../../utils/i18n/languages'
import { useInterfaceLanguage } from '../../utils/uiLanguage'
import type { Book, ContentsEntry } from '../../utils/notebookBookshelfModel'
import type { Place } from '../../utils/bookshelfStore'
import { contentsFor, visibleContents } from '../../utils/bookContents'
import type { useBookPagination } from './useBookPagination'

type Props = {
  book: Book
  index: ReturnType<typeof contentsFor>
  page: ReturnType<typeof useBookPagination>
  active: Place
  edit: boolean
  full?: boolean
  hidden?: boolean
  language?: import('../../utils/uiLanguage').UiLanguage
  title: string
  save: (book: Book)=>void
  jump: (p: Place)=>void
  toggle: ()=>void
  target: ()=>Place
}

export function BookContents({book,index,page,active,edit,full,hidden,language,title,save,jump,toggle,target}:Props) {
  const locale=useInterfaceLanguage()
  const lang = language ?? locale
  const t = (zh:string,en:string) => lang==='en' ? en : uiLanguages[lang].catalog()?.[zh] ?? zh
  const rows = useRef<HTMLDivElement>(null)
  const [folded,fold]=useState<ReadonlySet<string>>(new Set())
  const [draft,change]=useState<(ContentsEntry & {manual?:number})>()
  const showNumbers=!hidden&&book.mode!=='scroll'
  const numbers=useMemo(()=>showNumbers?index.pageNumbers(page.pages.current):null,[page.layout,index,page.pages,showNumbers])
  const current=index.chapterAt(active)
  const visible=useMemo(()=>visibleContents(index.entries,folded),[index,folded])
  useEffect(()=>{
    if(!edit)change(undefined)
  },[edit])
  useEffect(()=>{
    if(full||hidden||!current)return
    const node=rows.current?.querySelector<HTMLElement>('[aria-current="location"]')
    if(!node)return
    const container=node.closest('nav')
    if(!container)return
    const box=container.getBoundingClientRect(), r=node.getBoundingClientRect()
    if(r.top<box.top+50||r.bottom>box.bottom-10)container.scrollTop+=r.top-box.top-box.height*.4
  },[current?.key,full,hidden])
  function start(){
    const pos=target()
    const block=book.blocks.find(b=>b.id===pos.id)??book.blocks[0]
    if(!block)return
    const offset=block.kind==='image'?0:Math.min(pos.offset,block.text.length)
    const name=block.kind==='image'?block.caption:block.text.slice(offset).split('\n',1)[0].replace(/^#{1,3}[ \t]+/,'')
    change({id:block.id,offset,label:name.trim().slice(0,80),level:1})
  }
  function submit(){
    if(!draft||!draft.label.trim())return
    const {manual,...value}=draft
    const next=[...book.toc??[]]
    next[manual??next.length]={...value,label:value.label.trim()}
    save({...book,toc:next})
    fold(new Set())
    change(undefined)
  }
  if(hidden)return null
  const contents=t('目录','Contents')
  return <div className={full?'bk-toc-page':'bk-toc'} ref={rows}>
    {full?<div className="bk-toc-title"><small>{title}</small>
      <h2>{contents}</h2>
      <button type="button" data-toc-read onClick={toggle}><BookOpen size={15}/>{t('阅读正文','Read book')}</button>
    </div>:<div className="bk-toc-bar">
      <strong>{contents}</strong>
      <button type="button" title={t('打开目录页','Open contents page')} aria-label={t('打开目录页','Open contents page')}
        data-toc-open onClick={toggle}><FileText size={15}/></button>
      {edit&&<button type="button" data-toc-add title={t('添加当前位置到目录','Add current location to contents')}
        aria-label={t('添加当前位置到目录','Add current location to contents')} onClick={start}><Plus size={16}/></button>}
    </div>}
    {draft&&edit&&<form className="bk-toc-editor" onSubmit={e=>{e.preventDefault();submit()}}
      onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();change(undefined)}}}>
      <input autoFocus value={draft.label} onFocus={e=>e.target.select()} aria-label={t('目录标题','Entry title')} maxLength={160}
        placeholder={t('目录标题','Entry title')} onChange={e=>change({...draft,label:e.target.value})}/>
      <div>
        <select value={draft.level} aria-label={t('标题层级','Heading level')}
          onChange={e=>change({...draft,level:Number(e.target.value) as ContentsEntry['level']})}>
          <option value={1}>{t('一级','Level 1')}</option><option value={2}>{t('二级','Level 2')}</option>
          <option value={3}>{t('三级','Level 3')}</option>
        </select>
        {draft.manual!==undefined&&<button type="button" data-toc-remove aria-label={t('从目录移除','Remove entry')}
          onClick={()=>{save({...book,toc:book.toc?.filter((_,i)=>i!==draft.manual)});change(undefined)}}><Trash2 size={14}/></button>}
        <button type="button" aria-label={t('取消','Cancel')} onClick={()=>change(undefined)}><X size={15}/></button>
        <button type="submit" data-toc-save disabled={!draft.label.trim()} aria-label={t('保存','Save')}><Check size={15}/></button>
      </div>
    </form>}
    {edit&&!draft&&<p className="bk-toc-help">{t('行首输入 #、## 或 ### 加空格。点 + 标记当前位置。','Start a line with #, ## or ### and a space. Use + to mark your place.')}</p>}
    {!visible.length&&!edit&&<p className="bk-toc-help">{t('在编辑模式中添加章节或标记图文页。','Edit to add headings or mark illustrated pages.')}</p>}
    <div className="bk-toc-list">
      {visible.map(entry=>{
        const expanded=!folded.has(entry.key)
        return <div className="bk-toc-row" key={entry.key} data-level={entry.level}>
          {entry.hasChildren ? <button type="button" className="bk-toc-fold" aria-expanded={expanded}
            aria-label={(expanded?t('收起','Collapse'):t('展开','Expand'))+' '+entry.label}
            onClick={()=>{const next=new Set(folded);if(expanded)next.add(entry.key);else next.delete(entry.key);fold(next)}}>
            {expanded?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
          </button>:<i/>}
          <button type="button" data-toc-jump={entry.key} aria-current={current===entry?'location':undefined}
            title={entry.label} onClick={()=>{change(undefined);jump({id:entry.id,offset:entry.offset})}}>
            <span>{entry.label}</span>{numbers&&page.pages.current.length>0&&<output>{numbers.get(entry.key)}</output>}
          </button>
          {edit&&entry.manual!==undefined&&<button type="button" data-toc-edit aria-label={t('编辑目录项','Edit entry')+' '+entry.label}
            onClick={()=>{change({...book.toc![entry.manual!],manual:entry.manual});rows.current?.closest('nav')?.scrollTo(0,0)}}>
            <Pencil size={13}/></button>}
        </div>
      })}
    </div>
  </div>
}
