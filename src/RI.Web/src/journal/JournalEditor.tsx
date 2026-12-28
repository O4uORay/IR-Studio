import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { needsConfirmation } from './draftChanges'
import { WhenFields } from './WhenFields'
import { CalendarPlus, Feather, ImagePlus, Link2, Trash2, X } from 'lucide-react'
import { tr as ui } from '../utils/uiLanguage'
import type { NotebookNote } from '../utils/notebookModel'
import { NotebookAssetPickerModal } from '../components/canvas/NotebookAssetPickerModal'
import { changeDay, nextAlert, nextDate, splitOccurrence, validEntry, type Entry, type Occurrence } from './calendar'
import { commitEntries } from './journalStore'
import type { JournalProps } from './JournalWorkspace'

type Props={
  desktop?:{tabs?:React.ReactNode;active:boolean;commit:typeof commitEntries;loadImages:()=>Promise<void>}
  item:Occurrence; source:JournalProps; notes:NotebookNote[]
  assets:Map<number,JournalProps['imageAssets'][number]>
  close:(day?:string)=>void
}
export function JournalEditor({item,source,notes,assets,close,desktop}:Props){
  const base=item.entry
  const series=base.repeat!=='once'
  const [single]=useState(()=>changeDay(base,item.origin,crypto.randomUUID()))
  const canSplit=series&&!!nextDate(base,base.day)
  const [one,scope]=useState(canSplit)
  const [draft,set]=useState(one?single:base)
  const [busy,saving]=useState(false)
  const [message,error]=useState('')
  const [ask,confirm]=useState<'delete'|'cancel'|null>(null)
  const [picking,pick]=useState(false)
  const [links,showLinks]=useState(!!base.noteId)
  const form=useRef<HTMLFormElement>(null)
  const event=draft.kind==='event'
  const dirty=needsConfirmation(one?single:base,draft,base.rev>0)
  const title=event?(base.rev?ui('编辑日程'):ui('新建日程')):(base.rev?ui('编辑日志'):ui('写日志'))
  const note=notes.find(n=>n.id===draft.noteId)
  const patch=(change:Partial<Entry>)=>{error('');set(old=>({...old,...change}))}
  const cancel=()=>{if(!busy){if(dirty)confirm('cancel');else close()}}
  useEffect(()=>{
    if(desktop?.active===false)return
    const key=(e:KeyboardEvent)=>{
      if(picking||e.isComposing)return
      if(e.key==='Escape'){
        e.preventDefault();e.stopImmediatePropagation()
        if(ask)confirm(null);else cancel()
      }else if(e.ctrlKey&&e.key==='Enter'&&!ask&&!busy){
        e.preventDefault();e.stopImmediatePropagation();form.current?.requestSubmit()
      }else if(e.key==='Tab'){
        const buttons=form.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')
        if(!buttons?.length)return
        if(document.activeElement===buttons[e.shiftKey?0:buttons.length-1]){
          e.preventDefault();buttons[e.shiftKey?buttons.length-1:0].focus()
        }
      }
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  })
  async function submit(remove=false){
    if(busy)return
    if(!remove && !dirty && base.rev){close(item.origin);return}
    const entry={...draft,title:draft.title.trim(),body:draft.body.trimEnd()}
    if(!one&&base.repeat==='once'&&entry.day!==base.day&&base.finished?.[base.day]){
      entry.finished={[entry.day]:base.finished[base.day]}
    }
    if(!remove){
      if(!entry.title && (event||(!entry.body.trim()&&!entry.photos.length))){
        error(event?ui('请填写日程名称'):ui('写点内容或添加一张图片'));return
      }
      if(!validEntry(entry) || !nextDate(entry,entry.day) || entry.day<'1000-01-01' || entry.day>'9999-12-31'){
        error(ui('请检查日期和时间'));return
      }
      if(entry.lead>=0 && (!entry.rev || entry.day!==base.day || entry.start!==base.start || entry.allDay!==base.allDay || entry.lead!==base.lead || entry.repeat!==base.repeat)){
        entry.since=Date.now()
        if(!nextAlert(entry,entry.since)){
          error(ui('提醒时间已过，请调整时间或关闭提醒'));return
        }
      }
    }
    saving(true)
    try{
      if(one){
        const changes=splitOccurrence(base,item.origin,entry)
        await (desktop?.commit??commitEntries)(remove?changes.slice(0,1):changes)
      }else await (desktop?.commit??commitEntries)([remove?base:entry],remove)
      source.onShowToast(remove?ui('已删除'):ui('已保存'))
      const target=series&&!one&&base.day===entry.day?item.origin:nextDate(entry,entry.day)??entry.day
      close(remove?item.origin:target)
    }catch{
      error(ui('未保存，请检查磁盘空间或重新载入后重试'))
      confirm(null)
    }finally{saving(false)}
  }
  if(desktop?.active===false)return null
  return createPortal(<div className="jr-backdrop cs-nb-workspace">
    <form role="dialog" aria-modal="true" aria-label={title} className="jr-editor" data-kind={draft.kind} ref={form}
      data-journal-dirty={dirty||busy} onSubmit={e=>{e.preventDefault();if(!ask)void submit()}}>
      <header>{desktop?.tabs||<>{event?<CalendarPlus size={17}/>:<Feather size={17}/>}<strong>{title}</strong></>}
        {series&&<div className="jr-scope">
          <button type="button" aria-pressed={one} disabled={busy||dirty||!canSplit} onClick={()=>{scope(true);set(single)}}>{ui('仅这一次')}</button>
          <button type="button" aria-pressed={!one} disabled={busy||dirty} onClick={()=>{scope(false);set(base)}}>{ui('整个系列')}</button>
        </div>}
        <button type="button" disabled={busy} onClick={cancel} aria-label={ui('关闭')}><X size={17}/></button>
      </header>
      <fieldset disabled={busy||!!ask}>
        <input className="jr-title" aria-label={ui('标题')} placeholder={event?ui('准备做什么？例如，整理旅行照片'):ui('标题（可选）')}
          autoFocus={event} maxLength={240} value={draft.title} onChange={e=>patch({title:e.target.value})}/>
        <WhenFields draft={draft} one={one} patch={patch}/>
        <label className="jr-writing">
          {event&&<span>{ui('备注（可选）')}</span>}
          <textarea aria-label={ui('正文')} placeholder={event?ui('地点、准备事项或回顾…'):ui('今天发生了什么？')}
            value={draft.body} autoFocus={!event} onChange={e=>patch({body:e.target.value})}/>
        </label>
        <div className="jr-attachments">
          <button type="button" onClick={()=>desktop?void desktop.loadImages().then(()=>pick(true)).catch(()=>error(ui('图片不可用'))):pick(true)}><ImagePlus size={15}/>{ui('添加图片')}</button>
          <button type="button" aria-expanded={links} onClick={()=>showLinks(!links)}><Link2 size={14}/>
            {draft.noteId?ui('已关联笔记'):ui('关联笔记或待办')}</button>
          {!event&&<small>{ui('{} 字',Array.from(draft.body.trim()).length)}</small>}
        </div>
        {links&&<div className="jr-fields">
          <label><span><Link2 size={13}/>{ui('关联随手记')}</span>
            <select value={draft.noteId??''} onChange={e=>patch({noteId:e.target.value||undefined,todoId:undefined})}>
              <option value="">{ui('无关联')}</option>
              {draft.noteId&&!note&&<option value={draft.noteId}>{ui('关联内容不可用')}</option>}
              {notes.map(n=><option key={n.id} value={n.id}>{(n.title||n.content||ui('未命名笔记')).slice(0,60)}</option>)}
            </select>
          </label>
          {note && draft.repeat==='once'&&<label>{ui('关联待办')}
            <select value={draft.todoId??''} onChange={e=>patch({todoId:e.target.value||undefined,lead:e.target.value?-1:draft.lead})}>
              <option value="">{ui('无关联')}</option>
              {draft.todoId&&!note.todos.some(t=>t.id===draft.todoId)&&<option value={draft.todoId}>{ui('关联内容不可用')}</option>}
              {note.todos.map(t=><option key={t.id} value={t.id}>{t.text.slice(0,60)}</option>)}
            </select>
          </label>}
        </div>}
        {!!draft.photos.length&&<div className="jr-photos">{draft.photos.map(id=>{
          const asset=assets.get(id)
          return <button type="button" key={id} title={ui('移除图片引用')} onClick={()=>patch({photos:draft.photos.filter(x=>x!==id)})}>
            {asset?<img src={asset.thumbUrl} alt={asset.name}/>:ui('图片不可用')}<X size={14}/>
          </button>
        })}</div>}
      </fieldset>
      {message&&<div role="alert">{message}</div>}
      <footer>
        {ask?<><span>{ask==='cancel'?ui('放弃未保存的修改？'):series&&!one?ui('删除整个系列和所有重复日期？'):one?ui('仅删除这一次日程？'):ui('确定删除这条记录？')}</span>
          <button type="button" disabled={busy} onClick={()=>confirm(null)}>{ui('返回')}</button>
          <button type="button" className="jr-danger" disabled={busy} onClick={()=>ask==='cancel'?close():void submit(true)}>{ask==='cancel'?ui('放弃修改'):ui('确认删除')}</button>
        </>:<>
          {base.rev>0&&<button type="button" className="jr-danger" disabled={busy} onClick={()=>confirm('delete')}><Trash2 size={14}/>{ui('删除')}</button>}
          <button type="button" disabled={busy} onClick={cancel}>{ui('取消')}</button>
          <button className="jr-primary" type="submit" disabled={busy}>{busy?ui('正在保存…'):base.rev?ui('保存修改'):event?ui('创建日程'):ui('保存日志')}</button>
        </>}
      </footer>
    </form>
    {picking&&<NotebookAssetPickerModal open imageAssets={source.imageAssets} folders={source.folders}
      subfolders={source.subfolders??[]} categoryAlbums={source.categoryAlbums} recentAssetPaths={source.recentAssetPaths}
      assetNotes={source.assetNotes} existingAssetIds={new Set(draft.photos)}
      onClose={()=>pick(false)} onConfirm={images=>patch({photos:[...new Set([...draft.photos,...images.flatMap(i=>i.assetId&&assets.has(i.assetId)?[i.assetId]:[])])]})}/>}
  </div>,document.body)
}
