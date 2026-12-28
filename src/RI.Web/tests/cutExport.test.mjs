import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults,exportPlan,selectedRange,audioPlan,profiles,isAudio} from '../src/components/canvas/cut/exportSettings.ts'

const track={name:'音轨',visible:true,muted:false,solo:false,locked:false,volume:100}
const source={id:'song',path:'D:/test.wav',hasAudio:true}
const clip={kind:'audio',id:'sound',mediaId:'song',start:1,duration:6,offset:.5,speed:2,track:0,volume:100,pan:0,keys:{},audioIn:0,audioOut:0}
const seq={fps:30,width:1920,height:1080,tracks:[track,track,track,track],clips:[clip],subtitles:[{id:'a',startSec:0,endSec:1.8}]}
test('CUT export · validate every supported container and only compatible codecs',()=>{
  for(const [format,profile] of Object.entries(profiles)){
    const o=defaults(seq,format)
    for(const codec of profile.codecs.length?profile.codecs:['']){
      const out=exportPlan(seq,{...o,codec})
      assert.equal(out.audioOnly,isAudio(format))
      assert.equal(out.alpha,codec==='png'||codec==='prores4444')
    }
    assert.throws(()=>exportPlan(seq,{...o,codec:'bogus'}))
  }
  assert.throws(()=>exportPlan(seq,{...defaults(seq,'mp3'),mute:true}))
  assert.throws(()=>exportPlan(seq,{...defaults(seq,'mp4'),codec:'prores4444'}))
})
test('CUT export · selection and work areas crop absolute times without changing originals',()=>{
  assert.deepEqual(selectedRange(seq,['sound','a']),{start:0,end:7})
  assert.deepEqual(selectedRange(seq,['a']),{start:0,end:1.8})
  assert.equal(selectedRange(seq,['other']),undefined)
  const out=exportPlan(seq,{...defaults(seq,'mp4'),fps:24,range:{start:1.5,end:5},scale:.5})
  assert.equal(out.frames,84)
  assert.equal(out.width,960)
  assert.equal(out.height,540)
  assert.equal(out.start,1.5)
  assert.equal(out.end,5)
  assert.equal(seq.clips[0].start,1)
  assert.equal(seq.clips[0].duration,6)
})
test('CUT export · nonzero source trims, offset, speed and unselected tracks remain aligned',()=>{
  const c={...clip,keys:{volume:[{t:0,value:0,ease:'linear'},{t:6,value:120,ease:'linear'}]}}
  const second={...clip,id:'other',track:1,start:4.25,duration:1,offset:.75}
  const audio=audioPlan({...seq,clips:[c,second]},[source],{start:3,end:5},24)
  assert.equal(audio.length,2)
  assert.equal(audio[0].startSec,0)
  assert.equal(audio[0].offsetSec,4.5)
  assert.equal(audio[0].durationSec,2)
  assert.equal(audio[0].left.length,49)
  assert.equal(audio[0].left[0],.4)
  assert.equal(audio[0].right.at(-1),.8)
  assert.equal(audio[1].startSec,1.25)
  assert.equal(audio[1].offsetSec,.75)
  assert.equal(audio[1].durationSec,.75)
  assert.deepEqual(audioPlan(seq,[source],{start:0,end:.5}),[])
})
test('CUT export · clamped ranges, odd-sized resizes, invalid windows and controls',()=>{
  const o=defaults(seq,'mp4')
  assert.equal(exportPlan(seq,{...o,range:{start:-5,end:10}}).frames,210)
  assert.equal(exportPlan(seq,{...o,scale:.3826}).height%2,0)
  for(const patch of [{fps:0},{scale:NaN},{scale:8},{range:{start:7,end:7}},{range:{start:1,end:NaN}}])
    assert.throws(()=>exportPlan(seq,{...o,...patch}))
})
test('CUT export · audio-only honors mute, solo and silent ranges',()=>{
  assert.equal(audioPlan(seq,[source]).length,1)
  assert.equal(audioPlan({...seq,tracks:[{...track,muted:true}]},[source]).length,0)
  assert.equal(audioPlan({...seq,tracks:[track,{...track,solo:true}]},[source]).length,0)
  assert.equal(audioPlan({...seq,clips:[{...clip,volume:0}]},[source]).length,0)
})

