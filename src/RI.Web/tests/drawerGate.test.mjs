import {test} from 'node:test'
import assert from 'node:assert/strict'
import { createDrawerGate } from '../src/utils/drawerGate.ts'

test('cold packing waits for real drawer travel, including an interrupt and the other drawer',()=>{
 const frames=new Set()
 const gate=createDrawerGate(fn=>{frames.add(fn);return ()=>frames.delete(fn)})
 let packed=0
 const cancel=gate.after(()=>packed++)
 const left=gate.begin(),right=gate.begin()
 left();left()
 assert.equal(frames.size,0)
 right()
 const interrupt=gate.begin()
 assert.equal(frames.size,0)
 interrupt()
 assert.equal(frames.size,1)
 for(const fn of [...frames]){frames.delete(fn);fn()}
 assert.equal(packed,1)
 cancel()
})
test('obsolete layout requests can be cancelled and expensive jobs do not share one frame',()=>{
 const frames=new Set(),list=[]
 const gate=createDrawerGate(fn=>{frames.add(fn);return ()=>frames.delete(fn)})
 const cancel=gate.after(()=>list.push('obsolete'))
 gate.after(()=>list.push('layout'))
 gate.after(()=>list.push('viewer'))
 cancel()
 const tick=()=>{for(const f of [...frames]){frames.delete(f);f()}}
 tick();assert.deepEqual(list,['layout'])
 tick();assert.deepEqual(list,['layout','viewer'])
 assert.equal(frames.size,0)
})
import { guardFirstReveal } from '../src/utils/drawerGate.ts'
test('first reveal keeps smooth motion and resolves a visibly stalled slide at most once',()=>{
 let clock=0,tick,ended=0
 const stop=guardFirstReveal(()=>clock,cb=>{tick=cb;return ()=>{tick=undefined}},()=>{ended++;return true})
 for(let i=0;i<6;i++){clock+=17;tick()}
 assert.equal(ended,0)
 clock+=81;tick()
 assert.equal(ended,1)
 stop()
 assert.equal(tick,undefined)
})
test('a cancelled reveal can never finish a subsequent transition',()=>{
 let tick,clock=0,ended=false
 const stop=guardFirstReveal(()=>clock,cb=>{tick=cb;return ()=>{}},()=>{ended=true;return true})
 stop();clock=120;tick()
 assert.equal(ended,false)
})
