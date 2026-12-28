import { nextDate,nextPending, addDays, dateKey, pad, type Entry } from './calendar.ts'
import { tr as ui } from '../utils/uiLanguage.ts'
import type { NotebookNote, NotebookTodoItem } from '../utils/notebookModel.ts'

export function createEntry(day:string,kind:Entry['kind'],now=new Date()):Entry{
  const hour=day===dateKey(now)?(now.getHours()+1)%24:9
  return {
    kind,id:crypto.randomUUID(),rev:0,title:'',body:'',photos:[],skip:[],repeat:'once',until:'',
    lead:-1,since:0,fired:0,day:kind==='event' && hour===0?addDays(day,1):day,
    start:kind==='log'?'':pad(hour)+':00',end:kind==='log'?'':pad((hour+1)%24)+':00'
  }
}
export function repeatText(mode:Entry['repeat']){
  return {once:ui('不重复'),daily:ui('每天'),weekdays:ui('周一至周五'),weekly:ui('每周'),monthly:ui('每月'),yearly:ui('每年')}[mode]
}
export function leadText(lead:number) {
  if(lead<0)return ui('不提醒')
  if(lead===0)return ui('开始时')
  if(lead===1440)return ui('提前一天')
  return ui('提前 {} 分钟',lead)
}
export const nameOf=(e:Entry)=>e.title || e.body.trim().split('\n')[0]?.slice(0,45) || ui('图片日志')
export type Task = {note:NotebookNote;todo:NotebookTodoItem}
export function publicNotes(notes:readonly NotebookNote[]){
  return notes.filter(n=>!n.private&&!n.isPrivate&&!n.hidden)
}
export function taskDays(notes:NotebookNote[]){
  const map=new Map<string,Task[]>()
  for(const note of notes)for(const todo of note.todos){
    const alarm=todo.alarm
    if(!alarm?.triggerAt || (!alarm.enabled && !alarm.lastTriggeredAt))continue
    const day=dateKey(new Date(alarm.triggerAt))
    if(!map.has(day))map.set(day,[])
    map.get(day)!.push({note,todo})
  }
  for(const items of map.values())items.sort((a,b)=>a.todo.alarm!.triggerAt-b.todo.alarm!.triggerAt)
  return map
}
// Build just the visible month and one next occurrence per series.
export function monthIndex(entries:Entry[],days:string[],tasks:Map<string,Task[]>) {
  const marks=new Map(days.map(d=>[d,{log:0,event:0,todo:tasks.get(d)?.length??0}]))
  for(const e of entries){
    const spill=!e.allDay && !e.point && e.end<e.start && e.end!=='00:00'
    let day=nextDate(e,spill?addDays(days[0],-1):days[0])
    while(day && day<=days[41]){
      const value=marks.get(day)
      if(value)value[e.kind]++
      if(spill){
        const next=marks.get(addDays(day,1))
        if(next)next.event++
      }
      if(e.repeat==='once')break
      day=nextDate(e,addDays(day,1))
    }
  }
  return marks
}
export function upcoming(entries:Entry[],now:Date){
  const today=dateKey(now)
  const time=pad(now.getHours())+':'+pad(now.getMinutes())
  return entries.flatMap(entry=>{
    if(entry.kind!=='event')return []
    const origin=nextPending(entry,!entry.allDay && entry.start<time?addDays(today,1):today)
    return origin?[{entry,origin}]:[]
  }).sort((a,b)=>(a.origin+a.entry.start).localeCompare(b.origin+b.entry.start)).slice(0,5)
}
