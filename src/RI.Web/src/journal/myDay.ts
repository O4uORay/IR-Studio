import {tr as localLabel} from '../utils/uiLanguage.ts'
import {addDays,dateKey,dayItems,occurs,pad,type Entry} from './calendar.ts'
import {nameOf,publicNotes} from './entryTools.ts'
import type {NotebookNote} from '../utils/notebookModel.ts'

export function setDone(entry:Entry,day:string,done:boolean,now=Date.now()):Entry{
  if(!occurs(entry,day))throw Error('Missing occurrence')
  const finished={...entry.finished}
  if(done)finished[day]??=now
  else delete finished[day]
  return {...entry,finished}
}

export type DayRow={
  title:string; origin:string; day:string; time:string; detail:string; done:boolean; at?:number
  event?:string; note?:string; todo?:string; start?:number; end?:number
}

export function myDay(entries:Entry[],source:NotebookNote[],day:string,en:boolean):DayRow[]{
  const notes=publicNotes(source)
  const linked=new Set<string>()
  const rows:DayRow[]=[]
  for(const {entry:e,origin,continued} of dayItems(entries,day)){
    if(e.kind!=='event')continue
    const note=e.noteId&&e.todoId?notes.find(n=>n.id===e.noteId):undefined
    const task=note?.todos.find(t=>t.id===e.todoId)
    if(task)linked.add(JSON.stringify([e.noteId,e.todoId]))
    const at=task?task.doneAt:e.finished?.[origin]
    const start=e.allDay?undefined:new Date(origin+'T'+e.start).getTime()
    const endDay=e.end<e.start?addDays(origin,1):origin
    rows.push({event:e.id,origin,day,title:nameOf(e),done:task?task.done:!!at,at,
      note:task?e.noteId:undefined,todo:task?.id,
      time:e.allDay?(en?'All day':localLabel('全天')):continued?'00:00':e.start,
      detail:e.allDay||e.point?'':(en?'Until ':localLabel('至 '))+(!continued&&endDay!==origin?'+1 ':'')+e.end,
      start,end:e.allDay||e.point?undefined:new Date(endDay+'T'+e.end).getTime()})
  }
  for(const note of notes)for(const t of note.todos){
    if(linked.has(JSON.stringify([note.id,t.id])))continue
    const alarm=t.alarm?.triggerAt
    if(alarm && dateKey(new Date(alarm))!==day && !(t.done&&t.doneAt&&dateKey(new Date(t.doneAt))===day))continue
    if(!alarm&&t.done&&t.doneAt&&dateKey(new Date(t.doneAt))!==day)continue
    const time=alarm?new Date(alarm):null
    rows.push({day,origin:day,title:t.text,detail:note.title,time:time?pad(time.getHours())+':'+pad(time.getMinutes()):'',
      todo:t.id,note:note.id,at:t.doneAt,done:t.done,start:alarm})
  }
  return rows.sort((a,b)=>(a.start??0)-(b.start??0))
}

export function describeTime(start:number|undefined,end:number|undefined,now:number,en:boolean){
  if(!start)return ''
  if(now<start)return start-now<=3600000?(en?'In '+Math.ceil((start-now)/60000)+' min':localLabel('{} 分钟后',Math.ceil((start-now)/60000))):''
  return end&&now<end?(en?'In progress':localLabel('进行中')):(en?'Overdue':localLabel('已超时'))
}
