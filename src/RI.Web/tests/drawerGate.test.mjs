import {test} from 'node:test'
import assert from 'node:assert/strict'
import { createDrawerGate } from '../src/utils/drawerGate.ts'

test('secondary work waits for real drawer travel, including an interrupt and the other drawer',()=>{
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
test('obsolete detail requests can be cancelled and expensive jobs do not share one frame',()=>{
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

test('an already queued detail request waits for the current drawer, not a fixed timer',()=>{
 const frames=new Set()
 const gate=createDrawerGate(fn=>{frames.add(fn);return ()=>frames.delete(fn)})
 let calls=0
 gate.after(()=>calls++)
 const finish=gate.begin()
 assert.equal(frames.size,0)
 finish()
 assert.equal(frames.size,1)
 Array.from(frames)[0]()
 assert.equal(calls,1)
})
