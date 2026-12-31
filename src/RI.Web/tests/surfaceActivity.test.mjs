import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createSurfaceActivity,createVisualPause,visibleInterval} from '../src/utils/surfaceActivity.ts'
import {createNotebookStore} from '../src/utils/notebookModel.ts'

const initial={hidden:false,minimized:false,tray:false}
test('overlapping minimize, document and tray changes resume once after the final reason clears',()=>{
 const s=createSurfaceActivity(initial),log=[]
 const off=s.subscribe(()=>log.push(s.read()))
 for(let i=0;i<30;i++){
   s.update({minimized:true})
   s.update({hidden:true,tray:true})
   s.update({hidden:false})
   s.update({minimized:false})
   assert.equal(s.read(),false)
   s.update({tray:false})
   s.update({minimized:false})
 }
 off()
 s.update({tray:true})
 assert.deepEqual(log,Array.from({length:60},(_,i)=>i%2===1))
})

test('visual polling sleeps, refreshes once on wake, and cannot restart after disposal',t=>{
 const s=createSurfaceActivity(initial)
 t.mock.timers.enable({apis:['setInterval']})
 let count=0
 const stop=visibleInterval(()=>count++,1000,s)
 t.mock.timers.tick(1000)
 assert.equal(count,1)
 s.update({minimized:true})
 t.mock.timers.tick(30000)
 assert.equal(count,1)
 s.update({minimized:false})
 assert.equal(count,2)
 t.mock.timers.tick(1000)
 assert.equal(count,3)
 stop()
 s.update({hidden:true})
 s.update({hidden:false})
 t.mock.timers.tick(1000)
 assert.equal(count,3)
})

test('empty schedule has no interval; note, snooze and journal clocks are independent of UI visibility',()=>{
 const original=globalThis.setInterval,clear=globalThis.clearInterval
 const active=new Map()
 let now=1_800_000_000_000,id=0
 globalThis.setInterval=(fn,delay)=>{assert.equal(delay,1000);active.set(++id,fn);return id}
 globalThis.clearInterval=n=>active.delete(n)
 const store=createNotebookStore({now:()=>now})
 try{
   store.startTicker()
   assert.equal(active.size,0)
   const cat=store.createCategory('QA')
   const note=store.createNote(cat,{title:'isolated alarm'})
   store.setWorkspaceVisible(false)
   store.updateNote(note,{alarm:{enabled:true,triggerAt:now+1000,repeat:'none'}})
   assert.equal(active.size,1)
   now+=1000
   ;[...active.values()][0]()
   assert.equal(store.getSnapshot().activeAlerts.length,1)
   assert.equal(active.size,0)
   store.dismissAlarm(store.getSnapshot().activeAlerts[0].alertKey,1)
   assert.equal(active.size,1)
   now+=60_000
   ;[...active.values()][0]()
   assert.equal(store.getSnapshot().activeAlerts[0].snoozed,true)
   assert.equal(active.size,0)
   let tick=0
   store.setJournalSchedule([{noteId:'journal:QA',triggerAt:now+1000}],()=>tick++)
   assert.equal(active.size,1)
   ;[...active.values()][0]()
   assert.equal(tick,1)
   store.setJournalSchedule([],()=>{})
   assert.equal(active.size,0)
   store.stopTicker()
   store.updateNote(note,{alarm:{enabled:true,triggerAt:now+1000,repeat:'none'}})
   assert.equal(active.size,0)
 }finally{
   store.stopTicker()
   globalThis.setInterval=original
   globalThis.clearInterval=clear
 }
})

test('Hidden windows resume only their own running CSS effects, including newly created transitions',()=>{
  const apply=createVisualPause()
  const make=(props)=>({playState:'running',pause(){this.playState='paused'},play(){this.playState='running'},...props})
  const playing=make({animationName:'spin'}), custom=make({playState:'paused',animationName:'user'})
  const script=make({}), transition=make({transitionProperty:'opacity'})
  apply([playing,custom,script],true)
  apply([transition],true)
  assert.deepEqual([playing,custom,script,transition].map(a=>a.playState),['paused','paused','running','paused'])
  transition.playState='idle'
  apply([playing,custom,transition],false)
  assert.deepEqual([playing,custom,transition].map(a=>a.playState),['running','paused','idle'])
})
