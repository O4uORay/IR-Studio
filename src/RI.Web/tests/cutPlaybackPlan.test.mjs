import { test } from 'node:test'
import assert from 'node:assert/strict'
import {clockStep,playbackFrame,playbackPlan,runsTogether} from '../src/components/canvas/cut/playbackPlan.ts'
import {PreviewCache} from '../src/components/canvas/cut/PreviewCache.ts'
import {sequence} from '../src/components/canvas/cut/project.ts'

const clip=(id,start,offset,duration,track=0)=>({id,start,offset,duration,track,speed:1,kind:'video',mediaId:'source'})
const seq=clips=>({...sequence(),clips})

test('Cut · 31 contiguous fragments keep the same decoder and never warm the next split',()=>{
  const clips=Array.from({length:31},(_,i)=>clip(String(i),i*.4,i*.4,.4))
  const p=playbackPlan(seq([...clips].reverse()))
  assert.ok(clips.every(c=>p.bank(c)===0))
  for(const t of [0,.45,1,5.1,11])assert.deepEqual(p.upcoming(t),[])
})
test('Cut · 397 → 534 frame splice prepares the other deck before the playhead arrives',()=>{
  const a=clip('a',0,0,397/30),b=clip('b',397/30,534/30,4),c=clip('c',397/30+4,3,10)
  const p=playbackPlan(seq([a,c,b]))
  assert.equal(runsTogether(a,b),false)
  assert.deepEqual(p.upcoming(10),[])
  assert.deepEqual(p.upcoming(331/30),[b])
  assert.deepEqual(p.upcoming(b.start),[])
  assert.deepEqual(p.upcoming(c.start-.4),[c])
  assert.notEqual(p.bank(a),p.bank(b))
  assert.equal(p.bank(a),p.bank(c))
})
test('Cut · preroll is per track and bounded to one incoming run',()=>{
  const a=clip('a',0,0,.3),b=clip('b',.3,49,.25),c=clip('c',.55,1,3)
  const over={...clip('d',.2,70,3,2),kind:'audio'}
  const p=playbackPlan(seq([a,b,over,c]))
  assert.deepEqual(p.upcoming(0),[b,over])
  assert.deepEqual(p.upcoming(.3),[c])
  assert.equal(runsTogether(a,{...b,offset:.3,mediaId:'other'}),false)
  assert.equal(runsTogether({...a,speed:2},{...b,offset:.6}),true)
  assert.equal(runsTogether(a,{...b,start:.4,offset:.3}),false)
})
test('Cut · decoder wait does not accumulate drift, timeline and reverse can free-run',()=>{
  let t=397/30
  for(let i=0;i<9;i++)t=clockStep(t,.033,1,null)
  assert.equal(t,397/30)
  assert.equal(clockStep(t,.016,1,t-.001),t)
  assert.equal(clockStep(t,.016,1,t+.033),t+.033)
  assert.equal(clockStep(t,.016,1,undefined),t+.016)
  assert.equal(clockStep(t,.016,-1,null),t-.016)
  assert.equal(playbackFrame(t+.028,30,true),t)
  assert.equal(playbackFrame(398/30-1e-9,30,true),398/30)
})
test('Cut · isolated scrub frames are reusable while paused, never interleaved with live video',async t=>{
  const old=globalThis.createImageBitmap
  globalThis.createImageBitmap=async()=>({width:160,height:90,close(){}})
  t.after(()=>{globalThis.createImageBitmap=old})
  const cache=new PreviewCache()
  cache.sync(sequence(1,640,360,30),[],.25,new Map())
  await cache.store(413,{},cache.version)
  assert.equal(cache.has(413),true)
  assert.equal(cache.canPlay(413),false)
  await cache.store(415,{},cache.version)
  assert.equal(cache.canPlay(413),false)
  await cache.store(414,{},cache.version)
  assert.equal(cache.canPlay(413),true)
  assert.equal(cache.canPlay(414),false)
  cache.clear();assert.equal(cache.canPlay(413),false)
})
