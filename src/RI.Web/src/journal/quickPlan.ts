import {addDays,dateKey,dayItems,isDay,pad,shiftMonth,weekday,type Entry} from './calendar.ts'
import {clock,minutes} from './timing.ts'

export type Proposal={
  id:string; raw:string; type:'event'|'task'|'birthday'|'log'; title:string; day:string
  start:string; end:string; repeat:Entry['repeat']; lead:number; include:boolean; confirm:boolean; parent?:string
}
export function daysUntil(today:string,day:string) {
  return Math.round((Date.parse(day)-Date.parse(today))/86400000)
}
const numberOf=(v:string)=>{
  const digits='零一二三四五六七八九'
  if(/^\d+$/.test(v))return Number(v)
  const n=v.replace(/两/g,'二').replace(/〇/g,'零')
  const [a,b]=n.split('十')
  if(b!==undefined)return (a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0)
  return Number([...n].map(c=>digits.indexOf(c)).join(''))
}
const normalize=(text:string)=>text.normalize('NFKC')
  .replace(/(\d)\s+(?=点|分|月|日|号|时)/g,'$1')
  .replace(/个?半小时/g,'30分钟')
  .replace(/[零〇一二两三四五六七八九十]+(?=个?月|天|日|号|点|小时|时|分钟|分)/gu,v=>String(numberOf(v)))
  .replace(/(\d+)点半/g,'$1:30').replace(/(\d+)点(\d{1,2})分?/g,'$1:$2')
const dayNames=['monday','tuesday','wednesday','thursday','friday','saturday','sunday']
function calendarOf(raw:string,today:string,inherited:string){
  let day=inherited, repeat:Entry['repeat']='once', confirm=false
  let s=raw
  const take=(pattern:RegExp)=>{const hit=s.match(pattern);if(hit)s=s.replace(hit[0],' ');return hit}
  const exact=take(/(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})[日号]?/)
  const delta=take(/(?:还有|再过|过|\bin\s+)?(\d+|a|one)\s*(?:个)?(月(?!\d)|天|months?\b|days?\b)(?:后|以后)?/i)
  const relative=take(/大后天|后天|明天|明早|明晚|今天|今晚|昨天|前天|day after tomorrow|tomorrow|today|yesterday/i)
  const wd=take(/(每|下|本|这)?(?:星期|周|礼拜)([一二三四五六日天])|(?:(every|next|this)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i)
  if(exact){
    day=(exact[1]||today.slice(0,4))+'-'+pad(+exact[2])+'-'+pad(+exact[3])
    if(!exact[1])confirm=true
  }else if(delta){
    const count=Number(delta[1])||1
    day=/月|month/i.test(delta[2])?shiftMonth(today,count):addDays(today,count)
    confirm=true
  }else if(relative){
    const term=relative[0].toLowerCase()
    day=addDays(today,term==='大后天'?3:/后天|day after/.test(term)?2:/明|tomorrow/.test(term)?1:term==='前天'?-2:/昨天|yesterday/.test(term)?-1:0)
    if(term==='明早')s='早上'+s
    if(term==='明晚'||term==='今晚')s='晚上'+s
  }else if(wd){
    const target=wd[2]?Math.min(6,'一二三四五六日天'.indexOf(wd[2])):dayNames.indexOf(wd[4].toLowerCase())
    const diff=target-weekday(today)
    const mode=(wd[1]||wd[3]||'').toLowerCase()
    day=addDays(today,diff+(/下|next/.test(mode)||(!/本|这|this/.test(mode)&&diff<0)?7:0))
    if(/每|every/.test(mode))repeat='weekly'
  }
  if(take(/每天|每日|every day|daily/i))repeat='daily'
  else if(take(/工作日|weekdays/i))repeat='weekdays'
  else if(take(/每周|weekly/i))repeat='weekly'
  else if(take(/每月|monthly/i))repeat='monthly'
  else if(take(/每年|yearly|annually/i))repeat='yearly'
  if(!isDay(day)||day<'1000-01-01'||day>'9999-12-31'){day=today;confirm=true;s=raw}
  return {day,s,repeat,confirm}
}

type Hour={h:number;m:number;period:string}
function readTime(h:Hour,ref?:number){
  if(h.h>23||h.m>59)return ''
  let hour=h.h
  if(/下午|傍晚|晚上|晚间|pm/i.test(h.period) && hour<12)hour+=12
  if(/凌晨|am/i.test(h.period)&&hour===12)hour=0
  if(/中午/.test(h.period)&&hour<6)hour+=12
  if(!h.period && ref!==undefined && hour<12 && hour*60+h.m<ref && hour*60+h.m+720>ref)hour+=12
  return clock(hour*60+h.m)
}
function parseLine(raw:string,today:string,context:string,now:Date):Proposal{
  const phrase=normalize(raw)
  const later=phrase.match(/(\d+)\s*(分钟|小时)(?:以)?后|\bin\s+(\d+)\s*(minutes?|hours?)\b/i)
  if(later && !/提前/.test(phrase)){
    const delay=Number(later[1]||later[3])*(/小时|hour/i.test(later[2]||later[4])?60:1)
    if(delay>0&&delay<=525600){
      const date=new Date(now.getTime()+delay*60000)
      const title=phrase.replace(later[0],'').replace(/请?提醒我|remind me(?: to)?/i,'').trim()
      return {id:crypto.randomUUID(),raw,type:'event',title:title||raw,day:dateKey(date),start:clock(date.getHours()*60+date.getMinutes()),end:'',lead:0,repeat:'once',include:true,confirm:!title}
    }
  }
  const birthday=/生日|\bbirthday\b/i.test(raw)
  const date=calendarOf(normalize(raw),today,birthday?today:context)
  let s=date.s, lead=-1
  const reminder=s.match(/提前\s*(\d+)\s*(分钟|小时|天)(?:提醒我?)?|(?:remind me\s*)?(\d+)\s*(min(?:ute)?s?|hours?)\s*(?:before|early)/i)
  if(reminder){
    const n=Number(reminder[1]||reminder[3]), unit=reminder[2]||reminder[4]
    lead=n*(unit==='天'?1440:/小时|hour/i.test(unit)?60:1)
    s=s.replace(reminder[0],'')
  }else if(/提醒我|remind me/i.test(s))lead=0
  const hours:Hour[]=[]
  s=s.replace(/(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间)?\s*(?:准备\s*)?(\d{1,2})(?:(?:[:：](\d{1,2})|点钟?|时)\s*(am|pm)?|\s*(am|pm)\b|(?=\s*(?:to\b|[-~])\s*\d{1,2}(?:[:：]|\s*(?:am|pm))))/gi,
    (full,period,h,m,ap,ap2)=>{
      if(hours.length===2)return full
      hours.push({h:Number(h),m:Number(m||0),period:period||ap||ap2||''})
      return ' @ '
    })
  if(hours.length===2 && !hours[0].period && hours[1].period?.toLowerCase()==='pm' && hours[0].h<hours[1].h)hours[0].period='pm'
  const start=hours.length?readTime(hours[0]):''
  const end=hours.length>1?readTime(hours[1],minutes(start)):''
  const invalid=(!start&&hours.length>0)||(!end&&hours.length>1)
  const task=/待办|记得|买|购物|顺便|带上|别忘|buy\b|pick up|remember to|to[ -]?do\b/i.test(s)
  const type=birthday?'birthday':start||/全天|all day/i.test(s)?'event':task?'task':'log'
  const title=s.replace(/(?:从|到|至|[-~]|\bfrom\b|\bto\b|\buntil\b|\bat\b)?\s*@\s*(?:开始|结束)?/gi,' ')
    .replace(/^(?:\s|,|我想|我|想要|想|打算|准备|另外|还有|然后|接着|顺便|记得|提醒我|请|then\b|and\b|also\b|remind me to\b|remember to\b|i want to\b)+/i,'')
    .replace(/全天|all day/ig,' ').replace(/[,，。.\s]+$/g,'').replace(/\s+/g,' ').trim()
  if(type!=='event'||![0,5,15,30,60,1440].includes(lead))lead=-1
  return {id:crypto.randomUUID(),raw,type,title:invalid||type==='log'?raw:title||raw,day:date.day,start,end,lead,
    repeat:type==='event'||birthday?date.repeat:'once',include:true,confirm:date.confirm||birthday||invalid||type==='log'}
}
export function parsePlan(text:string,now=new Date(),selectedDay?:string):Proposal[]{
  const today=dateKey(now)
  const lines=text.trim().split(/[\n。；;!?！？]+|\.\s+|[，,、]\s*(?!\s*提前|\s*remind me \d)|(?<=点|分|\d)\s*(?=(?:早上|上午|下午|中午|晚上)\s*[一二两三四五六七八九十\d])|(?=另外|然后|接着)/i)
    .map(s=>s.trim()).filter(Boolean)
  let day=selectedDay||today,last:Proposal|undefined
  return lines.map(raw=>{
    const p=parseLine(raw,today,day,now)
    if(p.type==='event'){day=p.day;last=p}
    if(p.type==='task'&&last&&last.repeat==='once'&&p.day===last.day&&/回家|顺便|另外|路上|带上|on the way|also/i.test(raw)){
      p.parent=last.id
      if(/回家|on the way home/i.test(raw))p.title=p.title.replace(/^回家(?:的时候|时|路上)/,'').trim()||p.title
    }
    return p
  })
}
export function overlappingEntries(proposal:Proposal,entries:Entry[]):Entry[]{
  if(proposal.type!=='event'||!proposal.start||!isDay(proposal.day))return []
  const lo=minutes(proposal.start)
  const hi=proposal.end?(minutes(proposal.end)+(proposal.end<proposal.start?1440:0)):lo+1
  const hits=new Map<string,Entry>()
  for(const shift of hi>1440?[0,1440]:[0]){
    for(const {entry:e,continued} of dayItems(entries,addDays(proposal.day,shift/1440))){
      if(e.id===proposal.id||e.kind!=='event'||e.allDay)continue
      const from=shift+(continued?0:minutes(e.start))
      const to=e.point?from+1:shift+minutes(e.end)+(!continued&&e.end<e.start?1440:0)
      if(lo<to&&hi>from)hits.set(e.id,e)
    }
  }
  return [...hits.values()]
}

export function conflicts(proposal:Proposal,entries:Entry[]){
  return [...new Set(overlappingEntries(proposal,entries).map(entry=>entry.title))]
}
