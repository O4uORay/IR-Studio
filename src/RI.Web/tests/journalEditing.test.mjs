import test from 'node:test'
import assert from 'node:assert/strict'
import {needsConfirmation, hasQuickText} from '../src/journal/draftChanges.ts'
const log={id:'new',rev:0,kind:'log',title:'',body:'',day:'2026-12-27',start:'',end:'',photos:[],repeat:'once',until:'',lead:-1,skip:[],since:0,fired:0}
const event={...log,kind:'event',start:'21:41',end:'10:00'}
test('new drafts with just scheduling, whitespace or a removed picture close directly',()=>{
  for(const base of [log,event])for(const patch of [{},{title:'  ',body:' \n\t　'},{day:'2026-12-25'},{photos:[]},{allDay:true,start:'12:00',end:'14:00',repeat:'weekly',lead:15}]){
    assert.equal(needsConfirmation(base,{...base,...patch}),false)
  }
  assert.equal(hasQuickText('  \n '),false)
  assert.equal(hasQuickText('明天开会'),true)
})
test('new prose, titles, photos and linked notes remain protected',()=>{
  for(const patch of [{title:'IR'},{body:'text'},{photos:[42]},{noteId:'n'},{noteId:'n',todoId:'t'}]){
    assert.equal(needsConfirmation(event,{...event,...patch}),true)
  }
})
test('edit comparison uses saved values, even for detached occurrence drafts',()=>{
  const saved={...event,rev:2,title:'IR',photos:[1,2],day:'2026-12-28',noteId:'n'}
  assert.equal(needsConfirmation(saved,{...saved,photos:[1,2],title:' IR ',point:false}),false)
  for(const patch of [{photos:[2,1]},{title:''},{body:'one'},{lead:0},{point:true},{day:'2027-01-01'},{start:'21:42'},{end:'14:30'},{noteId:undefined},{repeat:'daily'}]){
    assert.equal(needsConfirmation(saved,{...saved,...patch}),true)
  }
  const single={...saved,rev:0}
  assert.equal(needsConfirmation(single,{...single},true),false)
  assert.equal(needsConfirmation(single,{...single,title:'',photos:[],noteId:undefined},true),true)
  assert.equal(needsConfirmation({...log,rev:1,body:'last line'},log),true)
})
