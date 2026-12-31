import assert from 'node:assert/strict'
import test from 'node:test'
import { createMediaSettings, mediaPercent } from '../src/components/canvas/mediaSettings.ts'

const flush=()=>new Promise(resolve=>setImmediate(resolve))
const idle={phase:'idle',bytes:0,total:0,speed:0,secondsLeft:null,attempt:0,parallel:false}
const running={...idle,phase:'transferring',bytes:560,total:1200,speed:100,secondsLeft:7,attempt:1}
const ready={available:true,registered:false,managed:true,version:'9.1'}
function setup(){
  const waits=new Set(), calls=[]
  const api={
    progress:async()=>{calls.push('progress');return idle},
    status:async(action,prior)=>{calls.push([action,prior]);return {available:false,previousRegistration:'old'}},
    cancel:async()=>true,
  }
  const store=createMediaSettings(api,fn=>{
    assert.equal(waits.size,0)
    waits.add(fn)
    return ()=>waits.delete(fn)
  })
  async function tick(){
    assert.equal(waits.size,1)
    const next=waits.values().next().value
    waits.delete(next)
    next()
    await flush()
  }
  return {store,api,calls,waits,tick}
}

test('closed panel is silent, expanding once scans, transfer registration retains the existing owner',async()=>{
  const {store,calls,waits}=setup()
  assert.equal(calls.length,0)
  const off=store.subscribe(()=>{})
  await flush()
  assert.deepEqual(calls,['progress',['scan',undefined]])
  assert.equal(waits.size,0)
  await store.run('transfer')
  assert.deepEqual(calls.at(-1),['transfer','old'])
  off()
})

test('a download survives collapse and remount, never polling while detached',async()=>{
  const {store,api,waits,tick}=setup()
  const off=store.subscribe(()=>{})
  await flush()
  const job=Promise.withResolvers()
  api.status=()=>job.promise
  api.progress=async()=>running
  const done=store.run('install')
  await tick()
  assert.equal(store.read().progress.phase,'transferring')
  off()
  assert.equal(waits.size,0)
  let notifications=0
  const again=store.subscribe(()=>{notifications++})
  await flush()
  assert.equal(waits.size,1)
  again()
  const count=notifications
  job.resolve(ready)
  await done
  assert.equal(notifications,count)
  assert.equal(waits.size,0)
  assert.equal(store.read().info,ready)
  assert.equal(store.read().pending,undefined)
})

test('pause acknowledged once; no retry before explicit resume, progress can have unknown total',async()=>{
  const {store,api,tick,waits}=setup()
  const off=store.subscribe(()=>{})
  await flush()
  let pauses=0,started=0
  api.cancel=async()=>{pauses++;return true}
  api.progress=async()=>running
  const job=Promise.withResolvers()
  api.status=()=>{started++;return job.promise}
  const done=store.run('install')
  await tick()
  await Promise.all([store.pause(),store.pause(),store.run('install')])
  assert.equal(pauses,1)
  assert.equal(started,1)
  api.progress=async()=>({...running,phase:'paused'})
  job.reject(new Error('cancelled'))
  await done
  assert.equal(store.read().progress.phase,'paused')
  assert.equal(store.read().transferFailed,false)
  assert.equal(waits.size,0)
  assert.equal(mediaPercent(idle),undefined)
  assert.equal(mediaPercent(running),46)
  assert.equal(mediaPercent({...running,bytes:4000}),100)
  api.status=async()=>ready
  api.progress=async()=>({...running,phase:'completed'})
  await store.run('install')
  assert.equal(store.read().progress.phase,'completed')
  off()
})

test('a late response cannot replace a newer session, archive cancel preserves detection and errors stay actionable',async()=>{
  const {store,api,waits}=setup()
  const stale=Promise.withResolvers()
  api.progress=()=>stale.promise
  const off=store.subscribe(()=>{})
  off()
  api.progress=async()=>idle
  const next=store.subscribe(()=>{})
  await flush()
  const prior=store.read().info
  api.status=async()=>null
  await store.run('archive')
  assert.equal(store.read().info,prior)
  stale.resolve(running)
  await flush()
  assert.equal(store.read().progress.phase,'idle')
  assert.equal(waits.size,0)
  api.status=async()=>{throw new Error('bad ZIP')}
  await store.run('archive')
  assert.equal(store.read().transferFailed,true)
  assert.equal(store.read().info,prior)
  next()
})

test('an externally started transfer is observed only while open and verification cannot be paused',async()=>{
  const {store,api,calls,waits,tick}=setup()
  api.progress=async()=>({...running,phase:'checking'})
  api.cancel=async()=>{throw new Error('unexpected cancellation')}
  const off=store.subscribe(()=>{})
  await flush()
  await store.pause()
  assert.equal(store.read().unavailable,false)
  assert.equal(calls.length,0)
  api.progress=async()=>({...running,phase:'completed'})
  await tick()
  assert.deepEqual(calls,[['scan',undefined]])
  assert.equal(waits.size,0)
  off()
})
