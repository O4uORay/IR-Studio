import {notebookStore} from '../utils/notebookStore'
import {flushHostUiSettings} from '../utils/safeStorage'
import {tr as ui} from '../utils/uiLanguage'
import {type Entry,validEntry,nextDate,nextAlert} from './calendar'
import {type Proposal} from './quickPlan'
import {clock,minutes} from './timing'
import {commitEntries} from './journalStore'

export function asEntry(p:Proposal,now=Date.now()):Entry{
  const isEvent=p.type==='event'||p.type==='birthday'
  const allDay=isEvent&&(p.type==='birthday'||!p.start)
  const point=isEvent&&!allDay&&!p.end
  const start=allDay?'09:00':p.start
  return {id:p.id,rev:0,day:p.day,kind:isEvent?'event':'log',allDay,point,birthday:p.type==='birthday',
    title:p.type==='log'?'':p.type==='task'?ui('待办'):p.title.trim(),body:p.type==='log'?p.title.trim():'',
    start:isEvent?start:'',end:isEvent?allDay?'10:00':p.end||clock(minutes(start)+60):'',
    repeat:isEvent?p.repeat:'once',until:'',skip:[],lead:isEvent?p.lead:-1,since:now,fired:0,photos:[]}
}
export type Receipt={items:Entry[];noteId?:string;noteSnapshot?:string}
const findNote=(id:string)=>notebookStore.getSnapshot().state.notes.find(n=>n.id===id)
export async function savePlan(rows:Proposal[]):Promise<Receipt>{
  const selected=rows.filter(p=>p.include)
  if(!selected.length||selected.length>32)throw Error(ui('请勾选 1 至 32 项'))
  const tasks=selected.filter(p=>p.type==='task')
  const events=selected.filter(p=>p.type==='event')
  const items=selected.filter(p=>p.type!=='task'||!events.some(e=>e.id===p.parent)).map(p=>asEntry(p))
  if(selected.some(p=>!p.title.trim()||p.confirm)||items.some(e=>!validEntry(e)||!nextDate(e,e.day)))
    throw Error(ui('请检查名称、日期和时间，并确认标记的条目'))
  if(items.some(e=>e.lead>=0&&!nextAlert(e,Date.now())))throw Error(ui('提醒时间已过，请调整时间或关闭提醒'))
  // Tasks have a single owner. Journal entries store references, never a second done flag.
  let noteId:string|undefined
  try{
    if(tasks.length){
      noteId=notebookStore.createNote(undefined,{title:ui('快速记录 · {}',tasks[0].day),open:false})
      for(const p of tasks){
        const target=items.find(e=>e.id===p.parent&&e.kind==='event')??items.find(e=>e.id===p.id)
        const todoId=notebookStore.addTodo(noteId,p.title.trim())
        if(!target||!todoId)throw Error(ui('无法创建关联待办'))
        target.tasks=[...target.tasks??[],{noteId,todoId}]
      }
      await flushHostUiSettings()
    }
    await commitEntries(items)
  }catch(err){
    if(noteId){
      notebookStore.deleteNote(noteId)
      await flushHostUiSettings()
    }
    throw err
  }
  return {items:items.map(e=>({...e,rev:1})),noteId,noteSnapshot:noteId?JSON.stringify(findNote(noteId)):undefined}
}
export async function undoPlan(receipt:Receipt){
  const {items,noteId,noteSnapshot}=receipt
  if(noteId&&JSON.stringify(findNote(noteId))!==noteSnapshot)throw Error(ui('待办已修改，请逐项处理'))
  await commitEntries(items,true)
  if(noteId){notebookStore.deleteNote(noteId);await flushHostUiSettings()}
}
