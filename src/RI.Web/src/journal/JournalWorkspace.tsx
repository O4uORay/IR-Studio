import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from 'react'
import { visibleInterval } from '../utils/surfaceActivity.ts'
import { useCalendarDrawer } from './useCalendarDrawer'
import { LayoutGrid, ArrowUpRight, Bell, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Feather, NotebookPen, Pencil, Plus, Repeat2, Search, X } from 'lucide-react'
import {uiDateLocale, tr as ui, useInterfaceLanguage } from '../utils/uiLanguage'
import { notebookStore } from '../utils/notebookStore'
import { openShelf } from '../utils/bookshelfStore'
import type { NotebookWorkspace } from '../components/canvas/NotebookWorkspace'
import { addDays, dateKey, dayItems, localDate, monthGrid, nextDate, pad, shiftMonth, type Entry, type Occurrence } from './calendar'
import { createEntry, leadText, monthIndex, nameOf, publicNotes, repeatText, taskDays, upcoming, type Task } from './entryTools'
import { myDay,describeTime,type DayRow } from './myDay'
import { completeEvent,loadJournal, mountJournal, useJournal } from './journalStore'
import { manageWidgets } from '../widgets/WidgetRuntime'
import { useStudioFeature } from '../hooks/useStudioFeature.ts'
import { QuickAdd } from './QuickAdd'
import { daysUntil } from './quickPlan'
import { JournalEditor } from './JournalEditor'
import './journal.css'

export type JournalProps = ComponentProps<typeof NotebookWorkspace>
type Props = JournalProps & {target:{day?:string;capture?:number}}
const viewNote=(id:string)=>{notebookStore.openNote(id,{markRead:true});openShelf(false)}

function TodoLine({task,withTime=false}:{task:Task;withTime?:boolean}){
  const {note,todo}=task
  const at=todo.alarm && new Date(todo.alarm.triggerAt)
  return <div className="jr-task">
    <button type="button" role="checkbox" aria-checked={todo.done} aria-label={todo.text}
      onClick={()=>notebookStore.toggleTodo(note.id,todo.id)}>{todo.done&&<Check size={12}/>}</button>
    {withTime && at && <time>{pad(at.getHours())}:{pad(at.getMinutes())}</time>}
    <span className={todo.done?'done':''}>{todo.text}</span>
    <button type="button" onClick={()=>viewNote(note.id)} title={note.title||ui('随手记')}>{ui('随手记')}<ArrowUpRight size={13}/></button>
  </div>
}
function EntryLine({item,assets,note,edit,preview,noteMap,status,clock,en,failed}:{
  status?:DayRow;clock:number;en:boolean;failed:()=>void
  noteMap:Map<string,Task['note']>
  item:Occurrence;assets:Map<number,JournalProps['imageAssets'][number]>;note?:Task['note']
  edit:()=>void;preview:JournalProps['onPreviewAsset']
}){
  const {entry:e,continued}=item
  const todo=note?.todos.find(t=>t.id===e.todoId)
  return <article className={'jr-line '+e.kind} data-journal-entry={e.id}>
    <div className="jr-time">{e.allDay?<time>{ui('全天')}</time>:e.kind==='event'?<>
      <time>{continued?'00:00':e.start}</time>
      {!e.point&&<small>{!continued&&e.end<e.start&&<span>{ui('次日')}</span>}{e.end}</small>}
    </>:<Feather size={17}/>}</div>
    <div className="jr-record">
      <div className="jr-event-title" data-done={status?.done}>
        {status&&<button type="button" className="jr-complete" role="checkbox" aria-label={status.title} aria-checked={status.done}
          onClick={()=>void completeEvent(e.id,item.origin,!status.done).catch(failed)}>{status.done&&<Check size={13}/>}</button>}
      <button className="jr-entry-open" type="button" onClick={edit}>
        <strong>{e.title||ui('日志')}</strong><Pencil size={14}/>
      </button>
      </div>
      {status&&<small className="jr-state">{status.done?(status.at?ui('完成于 {}',new Date(status.at).toLocaleString(uiDateLocale(),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})):ui('已完成')):describeTime(status.start,status.end,clock,en)}</small>}
      {(continued||e.repeat!=='once'||e.lead>=0)&&<div className="jr-facts">
        {continued&&<span>{ui('从前一天延续')}</span>}
        {e.repeat!=='once'&&<span><Repeat2 size={12}/>{repeatText(e.repeat)}</span>}
        {e.lead>=0&&<span><Bell size={12}/>{leadText(e.lead)}</span>}
      </div>}
      {e.body&&<div className="jr-body">{e.body}</div>}
      {e.photos.length>0&&<div className="jr-photos">{e.photos.map(id=>{
        const asset=assets.get(id)
        return asset?<button key={id} title={asset.name} onClick={()=>preview(asset)}>
          <img src={asset.thumbUrl} alt={asset.name} loading="lazy"/></button>:<small key={id}>{ui('图片不可用')}</small>
      })}</div>}
      {e.tasks?.map(ref=>{
        const source=noteMap.get(ref.noteId)
        const task=source?.todos.find(t=>t.id===ref.todoId)
        return source&&task?<TodoLine key={ref.todoId} task={{note:source,todo:task}}/>:<small key={ref.todoId}>{ui('关联内容不可用')}</small>
      })}
      {e.noteId&&(note && (!e.todoId || todo)?todo?<TodoLine task={{note,todo}}/>:
        <button className="jr-source" onClick={()=>viewNote(note.id)}><NotebookPen size={14}/>{note.title||ui('随手记')}<ArrowUpRight size={13}/></button>
        :<small>{ui('关联内容不可用')}</small>)}
    </div>
  </article>
}

export function JournalWorkspace({target,...props}:Props){
  const lang=useInterfaceLanguage()
  const widgetsEnabled=useStudioFeature('widgets')
  const locale=uiDateLocale()
  const {entries,today,status,alarmError}=useJournal()
  const drawer=useCalendarDrawer()
  const snap=useSyncExternalStore(notebookStore.subscribe,notebookStore.getSnapshot)
  const [day,select]=useState(target.day??dateKey())
  const [text,search]=useState('')
  const [limit,more]=useState(40)
  const [draft,edit]=useState<Occurrence|null>(null)
  const [clock,setClock]=useState(()=>new Date())
  useEffect(()=>{
    const release=mountJournal()
    const stopClock=visibleInterval(()=>setClock(new Date()),60000)
    return ()=>{stopClock();release()}
  },[])
  useEffect(()=>{if(target.day){select(target.day);search('')}},[target])
  const notes=useMemo(()=>publicNotes(snap.state.notes),[snap.state.notes])
  const noteMap=useMemo(()=>new Map(notes.map(n=>[n.id,n])),[notes])
  const tasks=useMemo(()=>taskDays(notes),[notes])
  const byAsset=useMemo(()=>new Map(props.imageAssets.map(a=>[a.id,a])),[props.imageAssets])
  const month=day.slice(0,7)
  const days=useMemo(()=>monthGrid(month+'-01'),[month])
  const marks=useMemo(()=>monthIndex(entries,days,tasks),[entries,days,tasks])
  const near=useMemo(()=>upcoming(entries,clock),[entries,clock])
  const items=useMemo(()=>dayItems(entries,day),[entries,day])
  const plan=useMemo(()=>myDay(entries,notes,day,lang==='en'),[entries,notes,day,lang])
  const states=new Map(plan.filter(r=>r.event).map(r=>[r.event+'@'+r.origin,r]))
  const daily=plan.flatMap(row=>{
    if(row.event||!row.todo||!row.note||(!row.start&&day!==today)||
       items.some(i=>i.entry.tasks?.some(ref=>ref.noteId===row.note&&ref.todoId===row.todo)||
          i.entry.kind==='log'&&i.entry.noteId===row.note&&i.entry.todoId===row.todo))return []
    const note=noteMap.get(row.note),todo=note?.todos.find(t=>t.id===row.todo)
    return note&&todo?[{note,todo}]:[]
  })
  const summary=plan.filter(row=>row.event||row.start||day===today)
  const count=summary.filter(row=>row.done).length
  const q=text.trim().toLowerCase()
  const matches=useMemo(()=>q?entries.filter(e=>
    [e.title,e.body,e.day,...e.photos.map(id=>byAsset.get(id)?.name)].some(s=>s?.toLowerCase().includes(q))
  ).sort((a,b)=>b.day.localeCompare(a.day)):[],[entries,q,byAsset])
  const fmt=(s:string,options:Intl.DateTimeFormatOptions)=>localDate(s).toLocaleDateString(locale,options)
  const go=(s:string)=>{if(s>='1000-01-01'&&s<='9999-12-31'){select(s);search('')}}
  const add=(kind:Entry['kind'])=>{
    const entry=createEntry(day,kind)
    edit({entry,origin:entry.day,continued:false})
  }
  if(status!=='ready')return <div className="cs-nb-workspace jr">
    <div className="jr-empty">{status==='error'?<>{ui('日志读取失败，原记录已保留')}<button onClick={loadJournal}>{ui('重试')}</button></>:ui('正在读取…')}</div>
  </div>
  return <section className="cs-nb-workspace jr" aria-label={ui('日志')} data-journal-workspace>
    <div ref={drawer.attach} className="jr-spread" data-open={drawer.open} data-narrow={drawer.narrow}>
      <button type="button" className="cs-drawer-handle jr-handle" aria-controls="jr-calendar" aria-expanded={drawer.open}
        aria-label={drawer.open?ui('收起日历'):ui('展开日历')} title={drawer.open?ui('收起日历'):ui('展开日历')}
        onClick={drawer.toggle}/>
      {drawer.narrow && drawer.open&&<div className="jr-scrim" aria-hidden="true" onClick={drawer.closeOverlay}/>}
      <aside className="jr-calendar" id="jr-calendar" inert={!drawer.open}>
        <header>
          <strong>{fmt(day,{year:'numeric',month:'long'})}</strong>
          <button aria-label={ui('上个月')} onClick={()=>go(shiftMonth(day,-1))}><ChevronLeft size={16}/></button>
          <button aria-label={ui('下个月')} onClick={()=>go(shiftMonth(day,1))}><ChevronRight size={16}/></button>
        </header>
        <div className="jr-grid">
          {days.slice(0,7).map((d,i)=><span key={i}>{fmt(d,{weekday:lang==='en'?'short':'narrow'})}</span>)}
          {days.map(d=>{
            const m=marks.get(d)!
            return <button type="button" key={d} data-day={d} aria-label={d} aria-pressed={day===d}
              aria-current={today===d?'date':undefined} className={d.startsWith(month)?'':'outside'}
              title={ui('{} 条日志 · {} 项日程 · {} 项待办',m.log,m.event,m.todo)}
              onClick={()=>{go(d);drawer.closeOverlay()}} onDoubleClick={()=>{const entry=createEntry(d,'event');edit({entry,origin:entry.day,continued:false})}}>
              {Number(d.slice(8))}<i>{m.log>0&&<b/>}{m.event>0&&<b className="event-dot"/>}{m.todo>0&&<b className="todo-dot"/>}</i>
            </button>
          })}
        </div>
        <div className="jr-key"><span><b/>{ui('日志')}</span><span><b/>{ui('日程')}</span><span><b/>{ui('待办')}</span></div>
        <div className="jr-next">
          <h3><Clock3 size={15}/>{ui('接下来')}</h3>
          {near.length?near.map(({entry,origin})=><button key={entry.id} onClick={()=>{go(origin);drawer.closeOverlay()}}>
            <time>{origin===today?ui('今天'):origin.slice(0,4)===today.slice(0,4)?origin.slice(5).replace('-','/'):origin}　{entry.allDay?ui('全天'):entry.start}</time><span>{nameOf(entry)}{entry.birthday?' · '+ui('还有 {} 天',daysUntil(today,origin)):''}</span>
          </button>):<p>{ui('还没有接下来的日程')}</p>}
        </div>
      </aside>
      <main className="jr-page" inert={drawer.narrow&&drawer.open}>
        <div className="jr-top">
          <label><Search size={15}/><input placeholder={ui('搜索日志和日程')} value={text} onChange={e=>{search(e.target.value);more(40)}}/></label>
          {text&&<button aria-label={ui('清空搜索')} onClick={()=>search('')}><X size={14}/></button>}
          {widgetsEnabled&&<button title={ui('桌面小组件')} aria-label={ui('桌面小组件')} onClick={manageWidgets}><LayoutGrid size={15}/>{ui('小组件')}</button>}
          <button onClick={()=>go(today)}><CalendarDays size={15}/>{ui('今天')}</button>
          <input type="date" aria-label={ui('跳转日期')} min="1000-01-01" max="9999-12-31" value={day}
            onChange={e=>{if(e.target.value)go(e.target.value)}}/>
        </div>
        <QuickAdd capture={target.capture} entries={entries} go={go} toast={props.onShowToast}/>
        {alarmError&&<div role="alert">{ui('日程提醒暂时不可用，请重新打开应用')}</div>}
        {q?<div className="jr-history">
          <h3>{ui('找到 {} 条记录',matches.length)}</h3>
          {matches.slice(0,limit).map(e=>{
            const origin=nextDate(e,e.day)
            return <button className="jr-hit" key={e.id} onClick={()=>{if(origin)go(origin);else edit({entry:e,origin:e.day,continued:false})}}>
              <time>{e.day}</time><span>{nameOf(e)}</span>{e.repeat!=='once'&&<Repeat2 size={13}/>}<ChevronRight size={14}/>
            </button>
          })}
          {limit<matches.length&&<button onClick={()=>more(n=>n+40)}>{ui('显示更多')}</button>}
        </div>:<>
          <div className="jr-heading">
            <div className="jr-date">
              <strong>{day.slice(-2)}</strong>
              <div><span>{fmt(day,{weekday:'long'})}</span><small>{fmt(day,{year:'numeric',month:'long'})}</small></div>
              <button aria-label={ui('前一天')} onClick={()=>go(addDays(day,-1))}><ChevronLeft size={16}/></button>
              <button aria-label={ui('后一天')} onClick={()=>go(addDays(day,1))}><ChevronRight size={16}/></button>
            </div>
            <div className="jr-actions">
              <button className="jr-outline" onClick={()=>add('event')}><Plus size={15}/>{ui('新建日程')}</button>
              <button className="jr-primary" onClick={()=>add('log')}><Feather size={15}/>{ui('写日志')}</button>
            </div>
          </div>
          <div className="jr-feed" key={day}>
            {summary.length>0&&<div className="jr-progress"><span>{ui('已完成')} {count} / {summary.length}</span>
              <progress value={count} max={summary.length}/></div>}
            {daily.length>0&&<div className="jr-tasks"><h3>{ui('随手记待办')}</h3>
              {daily.map(t=><TodoLine key={t.note.id+':'+t.todo.id} task={t} withTime/>)}</div>}
            {items.map(i=><EntryLine key={i.entry.id+i.origin} item={i} assets={byAsset} noteMap={noteMap}
              clock={clock.getTime()} en={lang==='en'} status={states.get(i.entry.id+'@'+i.origin)} failed={()=>props.onShowToast(ui('保存失败，请重试'))}
              preview={props.onPreviewAsset} note={i.entry.noteId?noteMap.get(i.entry.noteId):undefined} edit={()=>edit(i)}/>)}
            {items.length+daily.length===0&&<div className="jr-empty">
              <Feather size={32} strokeWidth={1.25}/>
              <strong>{ui('这一天还没有记录')}</strong>
              <button onClick={()=>add('log')}>{ui('写下这一天的事')}<ArrowUpRight size={14}/></button>
            </div>}
          </div>
        </>}
      </main>
    </div>
    {draft&&<JournalEditor item={draft} notes={notes} source={props} assets={byAsset}
      close={date=>{edit(null);if(date)go(date)}}/>}
  </section>
}
