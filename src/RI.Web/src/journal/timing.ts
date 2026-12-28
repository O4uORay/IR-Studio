import { pad, type Entry } from './calendar.ts'

export function minutes(time:string){
  const [h,m]=time.split(':').map(Number)
  return h*60+m
}
export function clock(value:number){
  return pad(Math.floor(value/60)%24)+':'+pad(value%60)
}
export function spanMinutes(e:Pick<Entry,'start'|'end'>){
  return (1440+minutes(e.end)-minutes(e.start))%1440
}
export function startAt(e:Entry,start:string){
  return {start,end:start?clock(minutes(start)+(spanMinutes(e)||60)):e.end}
}
