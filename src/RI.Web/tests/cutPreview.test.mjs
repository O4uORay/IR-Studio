import test from 'node:test'
import assert from 'node:assert/strict'
import {PreviewCache} from '../src/components/canvas/cut/PreviewCache.ts'
import {sequence,newClip} from '../src/components/canvas/cut/project.ts'

const canvas={width:160,height:90,getContext:()=>({drawImage:b=>assert.ok(!b.closed)})}
function fixture(t){
  const s=sequence(1,640,360,30),cache=new PreviewCache(),luts=new Map()
  const closed=[]
  const original=globalThis.createImageBitmap
  globalThis.createImageBitmap=async({width,height})=>({width,height,close(){assert.ok(!this.closed);this.closed=true;closed.push(this)}})
  t.after(()=>{globalThis.createImageBitmap=original})
  const sync=(seq,scale=.25,media=[])=>cache.sync(seq,media,scale,luts)
  const add=i=>cache.store(i,canvas,cache.version)
  s.clips=[{...newClip(s,'solid',0),duration:30}]
  sync(s)
  return {s,cache,closed,sync,add}
}
test('Cut preview · 30 s exact frames, 10–15 title, undo, redo, scale and clear',async t=>{
  const {s,cache,closed,sync,add}=fixture(t)
  for(let i=0;i<900;i++)await add(i)
  assert.deepEqual(cache.ranges(),[[0,30]])
  const title={...s,clips:[...s.clips,newClip(s,'text',10)]}
  sync(title)
  assert.deepEqual(cache.ranges(),[[0,10],[15,30]])
  assert.equal(cache.paint(300,canvas),false)
  assert.equal(cache.paint(450,canvas),true)
  assert.equal(closed.length,150)
  await add(301);sync(s)
  assert.equal(cache.has(301),false)
  await add(310);sync(title)
  assert.equal(cache.has(310),false)
  sync(title,.5)
  assert.equal(cache.bytes,0)
  assert.equal(closed.length,902)
  sync(s);await add(1);cache.clear()
  assert.equal(cache.paint(1,canvas),false)
  assert.equal(cache.hits,0)
})
test('Cut preview · LRU pixel budget and obsolete work cannot resurrect frames',async t=>{
  const {cache,closed}=fixture(t)
  const large={...canvas,width:1280,height:720}
  cache.sync(sequence(1,1280,720,30),[],1,new Map())
  for(let i=0;i<22;i++)await cache.store(i,large,cache.version)
  cache.paint(0,large)
  cache.resize(64)
  assert.ok(cache.bytes<=64*1024*1024)
  assert.ok(cache.has(0)&&!cache.has(1))
  const late=cache.store(66,large,cache.version)
  cache.clear();await late
  assert.equal(closed.length,23)
  assert.equal(cache.size,0)
  cache.resize(0);await cache.store(0,large,cache.version)
  assert.equal(cache.size,0)
})
test('Cut preview · source changes invalidate outgoing transition, visibility and subtitle end inclusive',async t=>{
  const {s,sync,cache,add}=fixture(t)
  const a={...s.clips[0],mediaId:'movie',duration:1}
  const b={...a,id:'next',mediaId:'still',start:1,transition:'dissolve',fadeIn:.5}
  const seq={...s,clips:[a,b]}
  sync(seq,.25,[{id:'movie',mediaUrl:'a'}])
  for(let i=0;i<60;i++)await add(i)
  const media=[{id:'movie',mediaUrl:'b'}]
  sync(seq,.25,media)
  assert.deepEqual(cache.ranges(),[[1.5,2]])
  sync({...seq,subtitles:[{startSec:1.5,endSec:1.8}]},.25,media)
  assert.ok(!cache.has(54)&&cache.has(55))
  sync({...seq,tracks:s.tracks.map(r=>({...r,visible:false}))},.25,media)
  assert.equal(cache.size,0)
})
