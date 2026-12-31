import {tr as localLabel} from '../../utils/uiLanguage.ts'
import type {Entry} from '../../journal/calendar.ts'
import {myDay} from '../../journal/myDay.ts'
import {publicNotes} from '../../journal/entryTools.ts'
import type {ActiveAlarmAlert,NotebookNote} from '../../utils/notebookModel.ts'
import {defaults,type IslandOptions} from '../data.ts'

export function islandDay(entries:Entry[],notes:NotebookNote[],date:string,en:boolean,
  preferences:Partial<IslandOptions>|undefined,alerts:ActiveAlarmAlert[],motion:number){
  const options={...defaults,...preferences}
  const day=myDay(entries,notes,date,en)
  const rows=day.filter(r=>options.view==='agenda'?r.event:options.view==='todo'?r.todo:true)
  if(options.sortDone)rows.sort((a,b)=>Number(a.done)-Number(b.done))
  const primary=alerts[0]
  const allowed=primary&&(primary.journalDay||publicNotes(notes).some(n=>n.id===primary.noteId))
  const alert=primary?{
    key:primary.alertKey,
    title:allowed?(primary.todoId?primary.detailText:primary.noteTitle):(en?'Notebook reminder':localLabel('笔记本提醒')),
    detail:(allowed?(primary.todoId?primary.noteTitle:primary.detailText):'')+(alerts.length>1?'  +'+(alerts.length-1):''),
    canComplete:!!(allowed&&(primary.journalDay||primary.todoId))
  }:null
  // Timed events without an on-time alarm still receive a silent start card.
  // Never schedule a second audible notification or expose private tasks.
  const leads=new Map(entries.map(e=>[e.id,e.quietStart&&e.lead<0?0:e.lead]))
  const starts=options.atStart===false?[]:day.filter(r=>r.event&&!r.done&&r.start&&leads.get(r.event)!==0)
  return {starts,rows:rows.filter(i=>!options.hideDone||!i.done).slice(0,100),total:rows.length,completed:rows.filter(r=>r.done).length,alert,motion}
}
