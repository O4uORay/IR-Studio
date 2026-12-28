import test from 'node:test'
import assert from 'node:assert/strict'
import {dayItems,nextAlert,changeDay,splitOccurrence} from '../src/journal/calendar.ts'
import {setDone,myDay} from '../src/journal/myDay.ts'
import {createNotebookStore} from '../src/utils/notebookModel.ts'
const now=new Date(2026,11,28,8).getTime()
const date='2026-12-28'
const e={id:'e',rev:2,kind:'event',day:date,title:'IR',body:'',photos:[],skip:[],repeat:'daily',until:'',start:'09:00',end:'10:00',since:now,lead:5,fired:0}
test('one tick affects one occurrence, survives round trip and suppresses only that alarm',()=>{
 const done=JSON.parse(JSON.stringify(setDone(e,date,true,now)))
 assert.equal(done.finished[date],now)
 assert.equal(nextAlert(done,now).day,'2026-12-29')
 assert.equal(nextAlert(setDone(done,date,false,now),now).day,date)
 const end={...done,start:'23:30',end:'02:00'}
 assert.equal(dayItems([end],'2026-12-29')[0].origin,date)
 assert.deepEqual(myDay([end],[],'2026-12-29',false).map(x=>x.done),[true,false])
 const [parent,single]=splitOccurrence(done,date,changeDay(done,date,'new'))
 assert.equal(single.finished[date],now)
 assert.ok(!parent.finished?.[date])
})
test('a linked task is one shared item, not counted twice',()=>{
 const notes=[{id:'n',title:'Book',todos:[{id:'t',text:'paint',done:true},{id:'s',text:'write',done:false}]}]
 const items=myDay([{...e,repeat:'once',todoId:'t',noteId:'n'}],notes,date,false)
 assert.equal(items.length,2)
 assert.equal(items.find(i=>i.event==='e').done,true)
 assert.ok(items.find(i=>i.todo==='s'))
 assert.equal(myDay([],[{...notes[0],private:true}],date,true).length,0)
})
test('snooze preserves the original schedule and does not double-ring',()=>{
 let clock=now,starts=0
 const store=createNotebookStore({now:()=>clock,alarmEngine:{start:()=>{starts++},stop(){}}})
 const id=store.createNote()
 const t=store.addTodo(id,'IR',{enabled:true,triggerAt:now,repeat:'daily'})
 const [alarm]=store.checkDueAlarms()
 const next=store.getSnapshot().state.notes[0].todos[0].alarm.triggerAt
 store.dismissAlarm(alarm.alertKey,5)
 assert.equal(store.getSnapshot().activeAlerts.length,0)
 clock+=300000
 store.checkDueAlarms();store.checkDueAlarms()
 assert.equal(starts,2)
 assert.equal(store.getSnapshot().state.notes[0].todos[0].alarm.triggerAt,next)
 store.toggleTodo(id,t)
 assert.equal(store.getSnapshot().activeAlerts.length,0)
 store.handleHostAlarmTriggered({noteId:id,todoId:t,triggerAt:clock})
 assert.equal(starts,2)
})
test('journal and task triggered together share one sound and remain actionable',()=>{
 let starts=0
 const s=createNotebookStore({now:()=>now,alarmEngine:{start(){starts++},stop(){}}})
 const n=s.createNote();s.addTodo(n,'task',{enabled:true,triggerAt:now,repeat:'none'})
 s.checkDueAlarms()
 s.receiveJournalAlerts([{noteId:'journal:e',title:'IR',triggerAt:now,alertKey:'j',journalDay:date}])
 assert.equal(starts,1)
 assert.equal(s.getSnapshot().activeAlerts.length,2)
 s.dismissAlarm('j')
 assert.equal(s.getSnapshot().activeAlerts.length,1)
})
