import { useSyncExternalStore } from 'react'
import { invoke } from '../bridge'
import { notebookStore } from '../utils/notebookStore'
import { tr as ui } from '../utils/uiLanguage'
import { setDone } from './myDay'
import { dateKey, nextAlert, validEntry, type Entry } from './calendar'

type JournalState = { entries: Entry[]; status:'loading'|'ready'|'error'; today:string; alarmError:boolean }
type Row = {spec: Omit<Entry,'body'|'rev'|'fired'> & {v:1}; rev:number; fired:number; body:string}
let state:JournalState={entries:[],status:'loading',today:dateKey(),alarmError:false}
const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}}
function set(patch:Partial<JournalState>){
  state={...state,...patch}
  listeners.forEach(fn=>fn())
}
export function readableEntries(){
  if(state.status!=='ready')throw Error(ui('日志读取失败，原记录已保留'))
  return state.entries
}
export const useJournal = ()=>useSyncExternalStore(subscribe,()=>state)
let queue=Promise.resolve()
function enqueue<T>(action:()=>Promise<T>):Promise<T>{
  const result=queue.then(action)
  queue=result.then(()=>{},()=>{})
  return result
}
export const flushJournal = ()=>queue
let started=false
let alarms:Entry[]=[]
let offset=new Date().getTimezoneOffset()
let busy=false, retry=0
type Wake = {entry:Entry; triggerAt:number; day:string; alarmKey:string; noteId:string; title:string; detail:string; categoryId:string}
let schedule:Wake[]=[]
function arm(now=Date.now()){
  schedule=[]
  for(const entry of alarms){
    const next=nextAlert(entry,now)
    if(!next)continue
    const noteId='journal:'+entry.id
    schedule.push({...next,entry,noteId,categoryId:'journal',alarmKey:noteId+':'+next.triggerAt,
      title:entry.title,detail:next.day+'  '+(entry.allDay?ui('全天'):entry.start+(entry.point?'':' – '+entry.end))})
  }
  schedule.sort((a,b)=>a.triggerAt-b.triggerAt)
  // Only send the common alarm fields to the host. No body, photo or linked note.
  notebookStore.setJournalSchedule(schedule.map(({entry,day,...item})=>item),tick)
}
function tick(now:number) {
  const d=new Date(now)
  if(offset!==d.getTimezoneOffset() || state.today!==dateKey(d)){
    offset=d.getTimezoneOffset()
    set({today:dateKey(d)})
    arm(now)
  }
  if(busy || !schedule.length || schedule[0].triggerAt>now || now<retry)return
  if(now-schedule[0].triggerAt>60000){
    arm(now)
    if(!schedule.length || schedule[0].triggerAt>now)return
  }
  busy=true
  void enqueue(async()=>{
    const fired=new Map<string,number>()
    try{
      for(const a of schedule){
        if(a.triggerAt>now)break
        const {id,rev}=a.entry
        const won=await invoke<boolean>('journalClaim',{id,rev,triggerAt:a.triggerAt})
        fired.set(id,a.triggerAt)
        if(won)notebookStore.receiveJournalAlerts([{
          alertKey:a.alarmKey,noteId:a.noteId,categoryId:a.categoryId,journalDay:a.day,
          noteTitle:a.title||ui('日程提醒'),detailText:a.detail,triggerAt:a.triggerAt,triggeredAt:now
        }])
      }
      if(state.alarmError)set({alarmError:false})
    }catch{
      retry=Date.now()+15000
      set({alarmError:true})
    }finally{
      const mark=(e:Entry)=>fired.has(e.id)?{...e,fired:fired.get(e.id)!}:e
      alarms=alarms.map(mark)
      if(state.status==='ready')set({entries:state.entries.map(mark)})
      arm()
      busy=false
    }
  })
}

async function read(alarmsOnly:boolean){
  const rows=await invoke<Row[]>('journalRead',{alarmsOnly})
  const entries=rows.map(({spec,body,rev,fired})=>{
    const {v,...fields}=spec
    const e={...fields,body,rev,fired}
    if(v!==1||!validEntry(e))throw Error('Invalid journal entry')
    return e
  })
  if(!alarmsOnly)set({entries,status:'ready',alarmError:false})
  updateAlarms(entries)
  tick(Date.now())
}
export function startJournal(){
  if(started)return
  started=true
  void enqueue(async()=>{
    try{if(state.status!=='ready')await read(true)}catch{set({alarmError:true})}
  })
}
function updateAlarms(entries:Entry[]){
  alarms=entries.filter(e=>e.lead>=0).map(e=>({...e,body:'',photos:[]}))
  arm()
}
let readers=0
export function mountJournal(){
  readers++
  loadJournal()
  return ()=>{
    readers--
    void enqueue(async()=>{
      if(!readers)set({entries:[],status:'loading'})
    })
  }
}
export function loadJournal(){
  if(state.status==='ready')return
  void enqueue(async()=>{
    if(state.status==='ready')return
    set({status:'loading'})
    try{await read(false)}catch{set({status:'error'})}
  })
}
export function commitEntries(changes:Entry[],remove=false){
  return enqueue(async()=>{
    if(state.status!=='ready'||!changes.every(validEntry))throw Error(ui('请检查日期和时间'))
    const patch=changes.map(({rev,body,fired,...spec})=>({id:spec.id,rev,body,spec:{v:1,...spec},remove}))
    await invoke('journalWrite',{changes:patch})
    const byId=new Map(state.entries.map(e=>[e.id,e]))
    const updated=changes.map(e=>({...e,rev:e.rev+1,fired:byId.get(e.id)?.fired??0}))
    for(const e of changes){
      const old=byId.get(e.id)
      if(remove || (old&&(old.day!==e.day||old.start!==e.start||old.lead!==e.lead||old.repeat!==e.repeat)))
        notebookStore.cancelJournalAlerts(e.id)
      else for(const day of e.skip)if(!old?.skip.includes(day))notebookStore.cancelJournalAlerts(e.id,day)
    }
    for(const e of changes)byId.delete(e.id)
    const entries=[...(remove?[]:updated),...byId.values()]
    set({entries})
    updateAlarms(entries)
  })
}

export async function completeEvent(id:string,day:string,done:boolean){
  const release=mountJournal()
  try{
    await flushJournal()
    const e=state.entries.find(i=>i.id===id&&i.kind==='event')
    if(!e)throw Error('Missing event')
    if(e.noteId&&e.todoId){
      const n=notebookStore.getSnapshot().state.notes.find(n=>n.id===e.noteId&&!n.private&&!n.hidden&&!n.isPrivate)
      const todo=n?.todos.find(t=>t.id===e.todoId)
      if(n&&todo){
        if(todo.done!==done)notebookStore.toggleTodo(n.id,todo.id)
        return
      }
    }
    if(!!e.finished?.[day]===done)return
    await commitEntries([setDone(e,day,done)])
    if(done)notebookStore.cancelJournalAlerts(id,day)
  }finally{release()}
}
