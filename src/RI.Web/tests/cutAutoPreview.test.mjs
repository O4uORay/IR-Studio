import test from 'node:test'
import assert from 'node:assert/strict'
import {autoBounds,defaults,exactIndex,nextFrame,parseAuto,planWindow} from '../src/components/canvas/cut/previewPlanner.ts'
import {PreviewCache} from '../src/components/canvas/cut/PreviewCache.ts'
import {sequence,newClip} from '../src/components/canvas/cut/project.ts'

test('auto preview · invalid stored values cannot break defaults or request infinite fill',()=>{
  assert.deepEqual(parseAuto('invalid'),defaults)
  assert.deepEqual(parseAuto('null'),defaults)
  assert.deepEqual(parseAuto('{"enabled":0,"seconds":9999,"scope":"all","delay":-2}'),defaults)
  assert.deepEqual(parseAuto('{"past":false,"seconds":3,"delay":0.5,"scope":"work"}'),
    {...defaults,past:false,seconds:3,delay:.5,scope:'work'})
})
test('auto preview · strict work area, parked outside, limited budget and clip-boundary priority',()=>{
  const range={first:300,last:600}
  assert.deepEqual(autoBounds(defaults,range,1000),{first:0,last:1000})
  assert.deepEqual(autoBounds({...defaults,scope:'work'},range,1000),range)
  const before=planWindow(range,0,30,129,5,false)
  assert.equal(nextFrame(before,0,()=>false,false,[]),300)
  const after=planWindow(range,1000,30,129,5,false)
  assert.equal(after.start,599)
  const playing=planWindow(range,0,30,129,5,true)
  assert.ok(playing.first<=playing.last)
  assert.equal(nextFrame(playing,0,()=>false,true,[]),undefined)
  const x=planWindow(range,380,30,100,5,true)
  assert.ok(x.last-x.first<=100)
  assert.equal(nextFrame(x,380,i=>i===397,true,[397,534]),398)
  assert.equal(nextFrame(x,380,()=>true,true,[397,534]),undefined)
  assert.ok(nextFrame(x,380,()=>false,true,[])>380)
  for(const i of [0,10,299,351,600,999])for(const size of [1,10,120,2500]){
    for(const playing of [false,true]){
      const w=planWindow(range,i,30,size,30,playing)
      assert.ok(w.first>=300&&w.first<=w.start&&w.start<=w.last&&w.last<=600&&w.last-w.first<=size)
    }
  }
})
const setup=()=>{
  const s=sequence(1,1920,1080,30)
  const clip={...newClip(s,'solid',397/30),kind:'video',mediaId:'m',offset:17.8}
  s.clips=[clip]
  return {s,clip}
}
test('auto preview · timestamp 17.799688 at splice maps to frame 397, never paints 398 green',()=>{
  const {s,clip}=setup()
  const x={clip,pts:17799688,duration:33313}
  assert.equal(exactIndex(s,397,[x]),397)
  assert.equal(exactIndex(s,398,[x]),397)
  assert.equal(exactIndex(s,400,[x]),undefined)
  assert.equal(exactIndex(s,398,[x,{clip,pts:17833000,duration:33313}]),undefined)
  assert.equal(exactIndex(s,398,[{...x,duration:0}]),undefined)
  assert.equal(exactIndex(s,397,[{...x,pts:17833000}]),undefined)
})
test('auto preview · never retime across subtitles, dissolves, animated transforms or cuts',()=>{
  const {s,clip}=setup(),sample={clip,pts:17799688,duration:33313}
  const calc=()=>exactIndex(s,398,[sample])
  clip.keys.volume=[{t:0,value:60,ease:'linear'}]
  assert.equal(calc(),397)
  clip.keys.x=[{t:0,value:20,ease:'linear'}];assert.equal(calc(),undefined)
  clip.keys={};clip.fadeIn=1;assert.equal(calc(),undefined)
  clip.fadeIn=0;s.subtitles=[{startSec:398/30,endSec:15}];assert.equal(calc(),undefined)
  s.subVisible=false;s.clips.push(newClip(s,'text',398/30))
  assert.equal(calc(),undefined)
})
test('auto preview · master off prevents capture but manual fill works, cancelled work closes its bitmap',async t=>{
  const old=globalThis.createImageBitmap
  let closed=0
  globalThis.createImageBitmap=async()=>({width:960,height:540,close(){closed++}})
  t.after(()=>{globalThis.createImageBitmap=old})
  const cache=new PreviewCache(),{s}=setup()
  s.workArea={start:10,end:14}
  cache.sync(s,[],.5,new Map())
  cache.configure({...defaults,scope:'work'})
  assert.equal(cache.wants(300,true),true)
  assert.equal(cache.wants(299,true),false)
  assert.equal(cache.wants(420,false),false)
  cache.configure({...defaults,enabled:false})
  assert.equal(cache.wants(300,true),false)
  assert.equal(cache.wants(300,false),false)
  await cache.store(300,{},cache.version)
  assert.equal(cache.size,1)
  const a=new AbortController()
  const pending=cache.store(301,{},cache.version,undefined,a.signal)
  a.abort();await pending
  assert.equal(cache.size,1);assert.equal(closed,1)
  cache.clear();assert.equal(closed,2)
})
test('auto preview · bounded in-flight work, stale copies and LRU keep in-window frames',async t=>{
  const old=globalThis.createImageBitmap
  let created=0
  globalThis.createImageBitmap=async()=>{created++;return {width:1920,height:1080,close(){}}}
  t.after(()=>{globalThis.createImageBitmap=old})
  const cache=new PreviewCache(),{s}=setup()
  cache.sync(s,[],1,new Map());cache.resize(64)
  assert.equal(cache.capacity,8)
  cache.capture(1,{},cache.version)
  cache.capture(2,{},cache.version)
  cache.clear()
  await new Promise(resolve=>setTimeout(resolve,1))
  assert.equal(created,1);assert.equal(cache.size,0)
  for(const i of [1,100,2,3,4,5,6,7])await cache.store(i,{},cache.version)
  await cache.store(8,{},cache.version,{first:1,last:9})
  assert.ok(cache.has(1)&&cache.has(8)&&!cache.has(100))
  cache.clear()
})

test('auto preview · slow decoding still yields a contiguous run of reusable upcoming frames',()=>{
  const range={first:0,last:2000},have=new Set(),out=[]
  let resume
  for(let here=330;here<360;here+=3){
    const w=planWindow(range,here,30,129,5,true)
    const i=nextFrame(w,here,i=>have.has(i),true,[],resume)
    assert.ok(i>here&&i<w.last)
    out.push(i);have.add(i);resume=i+1
  }
  assert.ok(out.every((n,i)=>n===out[0]+i))
})

test('auto preview · an idle cursor on either side fills a 30-frame B/N range within a 32-frame budget',()=>{
  const range={first:300,last:330}
  for(const cursor of [240,315,690]){
    const here=Math.max(range.first,Math.min(cursor,range.last-1))
    const w=planWindow(range,cursor,30,32,5,false),have=new Set()
    for(let i=0;i<31;i++){
      const n=nextFrame(w,here,v=>have.has(v),false,[])
      if(n===undefined)break
      assert.ok(n>=300&&n<330)
      have.add(n)
    }
    assert.equal(have.size,30)
  }
})
