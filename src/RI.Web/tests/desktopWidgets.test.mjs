import test from 'node:test'
import assert from 'node:assert/strict'
import {widgetRows,calendarCard,agendaCard} from '../src/widgets/data.ts'
const note={id:'n',title:'Sketch',content:'public text',updatedAt:55,todos:[{id:'t1',text:'Plan',done:true},{id:'t2',text:'Review',done:false}]}
const notes=[note,...['hidden','private','isPrivate'].map(k=>({...note,id:k,title:'private content',[k]:true}))]
test('only public note and task references enter native widget feeds',()=>{
 const rows=widgetRows(notes,'notes')
 assert.equal(rows.length,1)
 assert.equal(rows[0].note,'n')
 assert.deepEqual(widgetRows(notes,'todo').map(r=>r.todo),['t2','t1'])
 assert.deepEqual(widgetRows(notes,'notes')[0].editable,'public text')
})
const event={id:'e',title:'Work',kind:'event',day:'2028-02-29',start:'23:00',end:'01:00',until:'',skip:[],repeat:'once',body:'not sent'}
test('widget calendar uses the journal month and midnight rules',()=>{
 const month=calendarCard([event],notes,'2028-02-29',0,false)
 assert.equal(month.days.length,42)
 assert.equal(month.days.find(i=>i.today).day,'2028-02-29')
 assert.deepEqual(month.days.filter(i=>i.marked).map(i=>i.day),['2028-02-29','2028-03-01'])
 assert.equal(calendarCard([],notes,'2028-02-29',1,true).days.find(i=>i.current).day,'2028-03-01')
})
test('agenda includes scheduled tasks without copying journal prose',()=>{
 const now='2028-03-01'
 const source={...note,todos:[{...note.todos[1],alarm:{enabled:true,triggerAt:new Date(2028,2,1,8).getTime()}}]}
 const result=agendaCard([event],[source],now,true)
 assert.deepEqual(result.rows.map(r=>r.title),['Work','Review'])
 assert.ok(!JSON.stringify(result).includes('not sent'))
 assert.equal(agendaCard([],[{...source,hidden:true}],now,true).rows.length,0)
})
test('linked date uses the current journal value and never keeps a deleted or skipped date',async()=>{
 const {clockTarget}=await import('../src/widgets/data.ts')
 assert.deepEqual(clockTarget(event,'2027-05-01'),{date:'2028-02-29T23:00',title:'Work',annual:false})
 assert.equal(clockTarget(undefined,'2028-02-29'),null)
 assert.equal(clockTarget({...event,skip:['2028-02-29']},'2027-05-01'),null)
 assert.deepEqual(clockTarget({...event,allDay:true,repeat:'yearly'},'2029-01-01'),{date:'2032-02-29T00:00',title:'Work',annual:true})
})
test('long note previews keep the body in the main editor',()=>{
 const n={...note,content:'a'.repeat(10000)}
 assert.equal(widgetRows([n],'notes')[0].editable,undefined)
})
