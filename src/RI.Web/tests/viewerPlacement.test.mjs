import test from 'node:test'
import assert from 'node:assert/strict'
import {sequence,newClip} from '../src/components/canvas/cut/project.ts'
import {placeMedia} from '../src/components/canvas/cut/viewerPlacement.ts'

const media=(id,kind='video',durationSec=100)=>({id,kind,name:id,path:id,durationSec,width:1600,height:900,hasAudio:kind!=='image'})
const clip=media('movie'),still=media('still','image')
test('placing external media is a single immutable edit, append respects subtitles',()=>{
  const s=sequence()
  s.subtitles.push({startSec:2,endSec:7})
  const {seq,ids,time}=placeMedia(s,[still,clip],0,[],'append')
  assert.equal(time,7);assert.equal(ids.length,2)
  assert.deepEqual(seq.clips.map(c=>c.start),[7,12])
  assert.deepEqual(s.clips,[])
})
test('picture-in-picture uses a visible unlocked track above existing content',()=>{
  const s=sequence()
  s.tracks[1].locked=true
  s.clips.push(newClip(s,'video',0,clip))
  const next=placeMedia(s,[still],5,[],'overlay')
  assert.equal(next.seq.clips[1].track,2)
  assert.ok(next.seq.clips[1].scaleX<100)
  s.tracks[2].visible=false;s.tracks[3].locked=true
  assert.throws(()=>placeMedia(s,[still],5,[],'overlay'))
  assert.equal(s.clips.length,1)
})
test('range placement reserves only the selected interval, leaving later clips untouched',()=>{
  const s=sequence()
  for(let i=0;i<4;i++)s.clips.push(newClip(s,'image',5,still,i))
  const next=placeMedia(s,[clip],0,[],'cursor',{start:12,end:16}).seq
  assert.equal(next.clips.at(-1).duration,4)
  assert.equal(next.clips.at(-1).offset,12)
  assert.equal(s.clips.length,4)
})
test('the actual length of an overlay determines its stacking order',()=>{
  const s=sequence();s.clips.push(newClip(s,'image',7,still,1))
  const {seq}=placeMedia(s,[clip],0,[],'overlay',{start:10,end:20})
  assert.equal(seq.clips.at(-1).track,2)
})
test('partial-frame media at the end never becomes an empty timeline clip',()=>{
  const s=sequence()
  const range={start:99.99,end:100.04}
  assert.throws(()=>placeMedia(s,[clip],0,[],'cursor',range))
  assert.throws(()=>placeMedia(s,[clip],0,[],'cursor',{start:-1,end:3}))
  assert.throws(()=>placeMedia(s,[clip],0,[],'cursor',{start:NaN,end:4}))
  assert.deepEqual(s.clips,[])
})
test('replace preserves the requested in point and rejects insufficient ranges',()=>{
  const s=sequence(),original=newClip(s,'image',3,still)
  s.clips.push(original)
  assert.throws(()=>placeMedia(s,[clip],0,[original.id],'replace',{start:20,end:22}))
  const result=placeMedia(s,[clip],0,[original.id],'replace',{start:20,end:25})
  assert.equal(result.seq.clips[0].offset,20)
  assert.equal(result.seq.clips[0].start,3)
  assert.equal(s.clips[0].kind,'image')
})
