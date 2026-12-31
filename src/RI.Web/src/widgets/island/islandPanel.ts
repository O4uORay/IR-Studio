import {uiDateLocale,tr as localLabel} from '../../utils/uiLanguage.ts'
import {agendaCard,calendarCard,clockTarget,widgetRows,type Card} from '../data.ts'
import {myDay} from '../../journal/myDay.ts'
import {isDay,localDate,type Entry} from '../../journal/calendar.ts'
import type {NotebookNote} from '../../utils/notebookModel.ts'

// Only the selected page is projected. A closed island doesn't need six views.
export function islandPanel(page:{kind:string;step:number;day?:string},all:Card[],entries:Entry[],notes:NotebookNote[],today:string,step:number,en:boolean){
  const {kind}=page
  if(kind==='month'&&page.day&&isDay(page.day)){
    const focus=page.day
    const delta=(Date.parse(focus)-Date.parse(today))/86400000
    const labels=en?['Yesterday','Today','Tomorrow']:[localLabel('昨天'),localLabel('今天'),localLabel('明天')]
    const relative=Math.abs(delta)<2?labels[delta+1]:en?(delta>0?'In '+delta+' days':-delta+' days ago'):
      (delta>0?'还有 '+delta+' 天':'已过 '+(-delta)+' 天')
    const date=localDate(focus).toLocaleDateString(en?'en-US':uiDateLocale(),{month:'long',day:'numeric',weekday:'short'})
    const byId=new Map(entries.map(e=>[e.id,e]))
    const rows=myDay(entries,notes,focus,en).filter(r=>r.event||r.start).map(r=>{
      const event=r.event?byId.get(r.event):null
      const lead=event?.lead??0
      const reminder=lead<0?(event?.quietStart||event?.allDay?(en?'No alert':localLabel('不提醒')):(en?'Silent':localLabel('静默'))):
        lead===0?(en?'At start':localLabel('准时提醒')):(en?lead+' min before':localLabel('提前 {} 分钟',lead))
      return {...r,detail:[r.detail,reminder].filter(Boolean).join('   ·   ')}
    })
    return {kind,en,focus,relative,date,rows}
  }
  if(kind==='month')return {kind,en,...calendarCard(entries,notes,today,step,en)}
  if(kind==='agenda')return {kind,en,...agendaCard(entries,notes,today,en)}
  if(kind==='notes'||kind==='todo')return {kind,en,rows:widgetRows(notes,kind)}
  const dates=all.filter(c=>c.kind===kind)
  const index=Math.max(0,Math.min(page.step,dates.length-1))
  const sourceId=dates[index]?.sourceId
  return {kind,en,dates,index,linked:sourceId?clockTarget(entries.find(e=>e.id===sourceId),today):null}
}
