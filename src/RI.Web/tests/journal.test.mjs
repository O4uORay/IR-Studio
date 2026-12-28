import test from 'node:test'
import assert from 'node:assert/strict'
import { monthGrid, shiftMonth, addDays, occurs, dayItems, nextAlert, validEntry, splitOccurrence, changeDay } from '../src/journal/calendar.ts'
import { createNotebookStore } from '../src/utils/notebookModel.ts'

const event={id:'a',rev:1,day:'2026-12-31',kind:'event',start:'23:20',end:'00:30',title:'跨年',body:'',photos:[],repeat:'once',until:'',skip:[],lead:15,since:0,fired:0}
test('six Monday-first weeks include leap days and adjacent dates',()=>{
 const days=monthGrid('2024-02-29')
 assert.equal(days.length,42)
 assert.equal(days[0],'2024-01-29')
 assert.ok(days.includes('2024-02-29'))
 assert.equal(shiftMonth('2024-01-31',1),'2024-02-29')
 assert.equal(addDays('2026-12-31',1),'2027-01-01')
})
test('cross-midnight continuations retain their source day, exclude midnight ending',()=>{
 assert.equal(dayItems([event],'2027-01-01')[0].origin,event.day)
 assert.equal(dayItems([{...event,end:'00:00'}],'2027-01-01').length,0)
 assert.equal(dayItems([event],'2027-01-02').length,0)
 assert.ok(!validEntry({...event,day:'2026-02-29'}))
 assert.ok(!validEntry({...event,end:event.start}))
 assert.ok(!validEntry({...event,start:'24:00'}))
 assert.ok(!validEntry({...event,photos:[-1]}))
})
test('local calendar rules honor leap years, short months, weekdays, exceptions and inclusive end',()=>{
 const week={...event,repeat:'weekly',skip:['2027-01-07'],until:'2027-01-14'}
 assert.equal(occurs(week,'2027-01-07'),false)
 assert.equal(occurs(week,'2027-01-14'),true)
 assert.equal(occurs(week,'2027-01-21'),false)
 assert.equal(occurs({...event,repeat:'monthly'},'2027-02-28'),false)
 assert.equal(occurs({...event,repeat:'monthly'},'2027-03-31'),true)
 assert.equal(occurs({...event,repeat:'weekdays'},'2027-01-02'),false)
 assert.equal(occurs({...event,repeat:'yearly',day:'2024-02-29'},'2028-02-29'),true)
})
test('moving just one day is an atomic exception and detached entry',()=>{
 const daily={...event,repeat:'daily'}
 const single=changeDay(daily,'2027-01-02','b')
 const [original,edited]=splitOccurrence(daily,'2027-01-02',{...single,day:'2027-01-03'})
 assert.equal(occurs(original,'2027-01-02'),false)
 assert.equal(occurs(original,'2027-01-03'),true)
 assert.equal(edited.rev,0)
 assert.equal(edited.repeat,'once')
 assert.deepEqual(daily.skip,[])
})
test('alerts use local clock, include previous-day lead, skip exceptions, prevent replay',()=>{
 const daily={...event,repeat:'daily',start:'00:05',end:'01:05',skip:['2027-01-01']}
 const t=new Date(2026,11,30,23,50).getTime()
 assert.equal(nextAlert(daily,t-4000).triggerAt,t)
 assert.equal(nextAlert({...daily,fired:t},t+500).day,'2027-01-02')
 assert.equal(nextAlert({...daily,repeat:'once',fired:t},t+50),null)
 assert.equal(nextAlert({...event,lead:-1},t),null)
 assert.equal(nextAlert({...daily,since:t+1},t+5).day,'2027-01-02')
})
test('journal alarms coexist with notebook alarms and never write notebook data',()=>{
 const schedules=[],writes=[]
 const s=createNotebookStore({now:()=>100,syncHostAlarms:x=>schedules.push(x),persist:x=>writes.push(x)})
 const note=s.createNote()
 s.addTodo(note,'abc',{enabled:true,repeat:'none',triggerAt:200})
 const count=writes.length
 const item={alarmKey:'journal:a:200',noteId:'journal:a',categoryId:'journal',triggerAt:200,title:'a',detail:'b'}
 s.setJournalSchedule([item],()=>{})
 assert.equal(schedules.at(-1).length,2)
 const alert={...item,alertKey:item.alarmKey,journalDay:event.day,triggeredAt:200,noteTitle:'a',detailText:'b'}
 s.receiveJournalAlerts([alert,alert])
 assert.equal(writes.length,count)
 s.checkDueAlarms(200)
 assert.equal(s.getSnapshot().activeAlerts.length,2)
 s.inspectActiveAlert(alert)
 assert.equal(s.getSnapshot().activeAlerts[0].noteId,note)
 assert.equal(s.getSnapshot().selectedNoteId,note)
 assert.equal(schedules.at(-1)[0].alarmKey,item.alarmKey)
})
import {monthIndex, taskDays, publicNotes} from '../src/journal/entryTools.ts'
import {nextDate} from '../src/journal/calendar.ts'
test('monthly and yearly lookahead skip missing days and never drift',()=>{
 const month={...event,repeat:'monthly'}
 assert.equal(nextDate(month,'2027-02-01'),'2027-03-31')
 assert.equal(nextDate({...month,until:'2027-02-20'},'2027-02-01'),null)
 assert.equal(nextDate({...month,day:'2096-02-29',repeat:'yearly'},'2097-02-01'),'2104-02-29')
})
test('day grid shows cross-day events and skips private notes and ownerless alarms',()=>{
 const task={alarm:{enabled:true,triggerAt:new Date(2027,0,1,9).getTime()}}
 const notes=publicNotes([{todos:[task,{text:'plain'}]},...['private','hidden','isPrivate'].map(flag=>({[flag]:true,todos:[task]}))])
 const m=monthIndex([event],monthGrid('2027-01-01'),taskDays(notes))
 assert.deepEqual(m.get('2027-01-01'),{event:1,todo:1,log:0})
 assert.equal(m.get('2027-01-02').event,0)
})
test('daily recurrence keeps its clock time on both sides of daylight saving changes',()=>{
 const old=process.env.TZ
 try{
  process.env.TZ='America/New_York'
  const e={...event,day:'2027-03-13',start:'09:00',end:'10:30',repeat:'daily',lead:0}
  const early=new Date(2027,2,13,9).getTime()
  assert.equal(nextAlert({...e,fired:early},early+1000).triggerAt,new Date(2027,2,14,9).getTime())
  assert.equal(nextAlert({...e,fired:new Date(2027,10,6,9).getTime()},new Date(2027,10,6,12).getTime()).triggerAt,new Date(2027,10,7,9).getTime())
 }finally{if(old===undefined)delete process.env.TZ;else process.env.TZ=old}
})
test('invalid or duplicated photo references cannot be saved',()=>{
 assert.equal(validEntry({...event,photos:[1,1]}),false)
 assert.equal(validEntry({...event,start:'12:01',until:'2026-12-30'}),false)
})
test('an alarm already due today supersedes a missed daily alarm from the day before',()=>{
 const at=new Date(2027,0,1,9).getTime()
 const e={...event,repeat:'daily',start:'09:00',end:'10:00',lead:0}
 assert.equal(nextAlert(e,at).triggerAt,at)
})
import {spanMinutes,startAt} from '../src/journal/timing.ts'
test('overnight duration and moving the start preserve interval',()=>{
 assert.equal(spanMinutes({start:'21:41',end:'10:00'}),739)
 assert.deepEqual(startAt({...event,start:'12:00',end:'14:00'},'23:20'),{start:'23:20',end:'01:20'})
})
test('all-day event does not spill, reminders use 09:00 local',()=>{
 const e={...event,allDay:true,lead:5}
 assert.equal(dayItems([e],'2027-01-01').length,0)
 assert.equal(nextAlert(e,new Date(2026,11,30).getTime()).triggerAt,new Date(2026,11,31,8,55).getTime())
 assert.equal(monthIndex([e],monthGrid('2027-01-01'),new Map()).get('2027-01-01').event,0)
})
