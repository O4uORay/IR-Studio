import {uiDateLocale} from '../utils/uiLanguage.ts'
import {myDay} from '../journal/myDay.ts'
import {nextDate,localDate,monthGrid,pad,shiftMonth,type Entry} from '../journal/calendar.ts'
import {monthIndex,nameOf,publicNotes,taskDays} from '../journal/entryTools.ts'
import type {NotebookNote} from '../utils/notebookModel.ts'

export const kinds=['month','agenda','todo','notes','anniversary','countdown','island'] as const
export type Kind=typeof kinds[number]
export type IslandOptions={
  view:'all'|'agenda'|'todo';seconds:boolean;date:boolean;weekday:boolean;hour12:boolean;progress:boolean;
  lyrics:boolean;hideDone:boolean;sortDone:boolean;duck:boolean;avoidFull:boolean;fullSound:boolean;
  atStart?:boolean;quiet:boolean;from:string;until:string;tone:'auto'|'light'|'dark'
}
export const defaults:IslandOptions={view:'all',seconds:false,date:false,weekday:false,hour12:false,progress:true,lyrics:false,
  hideDone:false,sortDone:true,duck:false,avoidFull:true,fullSound:true,quiet:false,from:'23:00',until:'07:00',tone:'dark'}
export type Card={
  island?:IslandOptions
  skin?:import('./skin').Skin
  decor?:import('./skin').Decor
  tone?:IslandOptions['tone']
  textOpacity?:number
  scale?:number
  radius?:number
  dense?:boolean
  border?:boolean
  shadow?:boolean
  animate?:boolean
  id:string;kind:Kind;title:string;date:string;sourceId?:string;annual:boolean;top:boolean;visible:boolean
  opacity:number;mode:'free'|'locked'|'pass';x:number;y:number;w:number;h:number
}
export type Layout={items:Card[];keep:boolean;startup:boolean;hidden:boolean;failed:boolean}
export function clockTarget(entry:Entry|undefined,today:string){
  if(!entry || entry.kind!=='event' || !['once','yearly'].includes(entry.repeat))return null
  const annual=entry.repeat==='yearly'
  const date=nextDate(entry,annual?today:entry.day)
  return date?{date:date+'T'+(entry.allDay?'00:00':entry.start),annual,title:entry.title}:null
}
export const empty:Layout={items:[],keep:false,startup:false,hidden:false,failed:false}
export function widgetRows(source:NotebookNote[],kind:'notes'|'todo'){
  const notes=publicNotes(source).sort((a,b)=>b.updatedAt-a.updatedAt)
  if(kind==='notes')return notes.slice(0,40).map(n=>({
    note:n.id,title:n.title||n.content.split('\n')[0]?.slice(0,60)||'…',
    detail:n.title?n.content.slice(0,118):n.content.split('\n').slice(1).join(' ').slice(0,118),
    editable:n.content.length>8192?undefined:n.content
  }))
  return notes.flatMap(n=>n.todos.map(t=>({
    note:n.id,todo:t.id,done:t.done,title:t.text,editable:t.text,detail:n.title
  }))).sort((a,b)=>Number(a.done)-Number(b.done)).slice(0,150)
}
export function calendarCard(entries:Entry[],notes:NotebookNote[],today:string,step:number,en:boolean){
  const value=shiftMonth(today,step)
  const days=monthGrid(value)
  const marks=monthIndex(entries,days,taskDays(publicNotes(notes)))
  return {date:localDate(value).toLocaleDateString(en?'en-US':uiDateLocale(),{year:'numeric',month:'long'}),
    days:days.map(day=>{
      const row=marks.get(day)!
      const count=row.event+row.log+row.todo
      return {day,text:String(Number(day.slice(8))),current:day.startsWith(value.slice(0,7)),
        today:day===today,marked:count>0,hint:count?' · '+count:''}
    })}
}
export function agendaCard(entries:Entry[],notes:NotebookNote[],today:string,en:boolean){
  const rows=myDay(entries,notes,today,en).filter(row=>row.event||row.start&&!row.done)
  return {date:localDate(today).toLocaleDateString(en?'en-US':uiDateLocale(),{month:'short',day:'numeric',weekday:'long'}),rows}
}
