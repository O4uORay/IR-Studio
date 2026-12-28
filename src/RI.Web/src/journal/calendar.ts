// Dates and times are local wall-clock values. Only delivered alarms use epoch milliseconds.
export const rules = ['once','daily','weekdays','weekly','monthly','yearly'] as const
export const leads = [-1,0,5,15,30,60,1440]
export type Entry = {
  finished?:Record<string,number>
  quietStart?:boolean;point?:boolean; birthday?:boolean
  tasks?:{noteId:string;todoId:string}[]
  allDay?:boolean; id:string; rev:number; kind:'log'|'event'; title:string; body:string; day:string
  start:string; end:string; repeat:typeof rules[number]; until:string; skip:string[]
  lead:number; since:number; fired:number; photos:number[]; noteId?:string; todoId?:string
}
export type Occurrence = {entry:Entry; origin:string; continued:boolean}
export const pad = (n:number) => String(n).padStart(2,'0')
export const dateKey = (d = new Date()) => [String(d.getFullYear()).padStart(4,'0'),pad(d.getMonth()+1),pad(d.getDate())].join('-')
export const localDate = (day:string) => new Date(day+'T12:00:00')
export const isDay = (day:string) => /^\d{4}-\d\d-\d\d$/.test(day) && dateKey(localDate(day))===day
export const weekday = (day:string) => (localDate(day).getDay()+6)%7
export const addDays = (key:string, delta:number) => {
  const d=localDate(key)
  d.setDate(d.getDate()+delta)
  return dateKey(d)
}
export function shiftMonth(day:string,delta:number) {
  const d=localDate(day), number=d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth()+delta)
  const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate()
  d.setDate(Math.min(number,last))
  return dateKey(d)
}
export function monthGrid(day:string) {
  const first=day.slice(0,7)+'-01'
  const start=addDays(first,-weekday(first))
  return Array.from({length:42},(_,i)=>addDays(start,i))
}
export function validEntry(e:Entry):boolean {
  const time=(s:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s)
  return !!e && typeof e.id==='string' && /^[\w-]{1,80}$/.test(e.id) && Number.isSafeInteger(e.rev) && e.rev>=0
    && isDay(e.day) && typeof e.title==='string' && typeof e.body==='string'
    && (e.kind==='log' ? !e.start && !e.end && e.lead===-1 && e.repeat==='once'
      : e.kind==='event' && time(e.start) && time(e.end) && (e.allDay===true || e.start!==e.end))
    && rules.includes(e.repeat) && leads.includes(e.lead) && Number.isSafeInteger(e.since) && Number.isSafeInteger(e.fired)
    && (e.until==='' || (isDay(e.until) && e.until>=e.day))
    && (e.finished===undefined || (!!e.finished && typeof e.finished==='object' && !Array.isArray(e.finished)
      && Object.entries(e.finished).every(([date,at])=>isDay(date)&&Number.isSafeInteger(at)&&at>0)))
    && Array.isArray(e.skip) && e.skip.every(isDay)
    && Array.isArray(e.photos) && e.photos.length===new Set(e.photos).size && e.photos.every(i=>Number.isSafeInteger(i)&&i>0)
    && (e.tasks===undefined || (Array.isArray(e.tasks) && e.tasks.every(t=>!!t && typeof t.noteId==='string' && typeof t.todoId==='string')))
    && (e.noteId===undefined || typeof e.noteId==='string')
    && (e.todoId===undefined || (typeof e.todoId==='string' && !!e.noteId && e.repeat==='once' && e.lead===-1))
}
export function occurs(e:Entry,day:string):boolean {
  if(day<e.day || (e.until && day>e.until) || e.skip.includes(day))return false
  switch(e.repeat){
    case 'once':return day===e.day
    case 'daily':return true
    case 'weekdays':return weekday(day)<5
    case 'weekly':return weekday(day)===weekday(e.day)
    case 'monthly':return day.slice(-2)===e.day.slice(-2)
    case 'yearly':return day.slice(5)===e.day.slice(5)
  }
}
export function dayItems(entries:readonly Entry[],day:string) {
  const before=addDays(day,-1), items:Occurrence[]=[]
  for(const entry of entries){
    if(!entry.allDay && !entry.point && entry.end<entry.start && entry.end!=='00:00' && occurs(entry,before))
      items.push({entry,origin:before,continued:true})
    if(occurs(entry,day))items.push({entry,origin:day,continued:false})
  }
  const order=(i:Occurrence)=>i.entry.allDay?'':i.continued?'00:00':i.entry.start||'24:00'
  return items.sort((a,b)=>order(a).localeCompare(order(b)))
}
export const changeDay = (entry:Entry,day:string,id:string):Entry =>
  ({...entry,id,day,rev:0,skip:[],until:'',repeat:'once',fired:0,finished:entry.finished?.[day]?{[day]:entry.finished[day]}:undefined})
export function splitOccurrence(series:Entry,origin:string,edit:Entry) {
  const finished={...series.finished}
  const at=finished[origin]
  delete finished[origin]
  return [{...series,finished,skip:[...new Set([...series.skip,origin])]},at?{...edit,finished:{[edit.day]:at}}:edit]
}
// Advance by calendar fields instead of adding 24 hours. Missing month days are skipped.
export function nextDate(e:Entry,from:string):string|null {
  let day=from<e.day?e.day:from
  if(day.length!==10)return null
  if(e.repeat==='once')return occurs(e,day)?day:null
  while(day<='9999-12-31' && (!e.until || day<=e.until)){
    if(occurs(e,day))return day
    switch(e.repeat){
      case 'monthly': {
        const target=day.slice(0,8)+e.day.slice(8)
        day=target>day && isDay(target)?target:shiftMonth(day.slice(0,8)+'01',1)
        break
      }
      case 'yearly': {
        const target=day.slice(0,4)+e.day.slice(4)
        day=target>day && isDay(target)?target:(Number(day.slice(0,4))+1)+'-01-01'
        break
      }
      case 'weekly':day=addDays(day,(weekday(e.day)-weekday(day)+7)%7||7);break
      default:day=addDays(day,1)
    }
    if(day.length!==10)return null
  }
  return null
}
export function trigger(e:Entry,day:string) {
  return new Date(day+'T'+(e.allDay?'09:00':e.start)+':00').getTime()-e.lead*60000
}
export function nextPending(e:Entry,from:string){
  let day=nextDate(e,from)
  while(day&&e.finished?.[day])day=nextDate(e,addDays(day,1))
  return day
}
export function nextAlert(e:Entry,now:number) {
  if(e.lead<0 || e.kind!=='event')return null
  // Allow one recent missed alert per series on restart. Never replay old history.
  const floor=Math.max(e.since,e.fired+1,now-86400000)
  let day=nextPending(e,dateKey(new Date(floor+e.lead*60000)))
  while(day){
    const triggerAt=trigger(e,day)
    if(triggerAt>=floor){
      // At a DST boundary two local starts may fit in 24 hours. Prefer the latest due one.
      if(triggerAt<now && e.repeat!=='once'){
        const later=nextPending(e,addDays(day,1))
        if(later && trigger(e,later)<=now)return {day:later,triggerAt:trigger(e,later)}
      }
      return {day,triggerAt}
    }
    day=nextPending(e,addDays(day,1))
  }
  return null
}
