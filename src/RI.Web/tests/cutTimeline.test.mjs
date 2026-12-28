import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sequence, newClip, addCaption, parseProject, serialize } from '../src/components/canvas/cut/project.ts'
import { evaluate } from '../src/components/canvas/cut/automation.ts'
import * as ops from '../src/components/canvas/cut/timelineOps.ts'

const media=[{ id:'m', name:'clip', path:'clip.mp4', mediaUrl:'', width:1280,height:720, fps:30,durationSec:4, kind:'video', hasAudio:true }]
const key=(t,value)=>({ t,value,ease:'linear' })
const fixture=()=>{
  const s=sequence()
  const c=newClip(s,'video',0,media[0],1)
  c.keys={ opacity:[key(0,0),key(4,100)],volume:[key(0,100),key(4,0)] }
  s.clips.push(c)
  return [s,c]
}
const verify=s=>parseProject(serialize({version:1, name:'Test', active:s.id, sequences:[s], media}))

test('CUT · fixed tracks enforce lock and media bounds before committing a drag',()=>{
  const [s,c]=fixture()
  s.clips.push(newClip(s,'rect',6,undefined,1))
  assert.equal(ops.moveClips(s,[c],-1,-2).clips.at(-1).track,0)
  assert.throws(()=>ops.moveClips(s,[c],3,0),/位置/)
  assert.equal(ops.moveClips(s,[c],2,0).clips.at(-1).start,2)
  s.tracks[1].locked=true
  assert.throws(()=>ops.moveClips(s,[c],1,0),/锁定/)
  assert.throws(()=>ops.splitSelection(s,[c.id],2),/锁定/)
  assert.equal(c.start,0)
})

test('CUT · both trim edges respect available source and retain local animation',()=>{
  const [s,c]=fixture()
  const edit=ops.trimClips(s,[c],'in',1,media)
  const trim=edit.clips[0]
  assert.equal(trim.duration,3)
  assert.equal(trim.offset,1)
  assert.equal(trim.start,1)
  assert.equal(evaluate(trim,0).opacity,25)
  assert.equal(evaluate(trim,1).opacity,50)
  assert.equal(ops.trimClips(edit,[trim],'out',1,media),edit)
  assert.equal(ops.trimClips(edit,[trim],'in',-3,media).clips[0].start,0)
  verify(edit)
})

test('CUT · separate audio keeps timing and automation, video muted, no double-play',()=>{
  const [s,c]=fixture()
  const edit=ops.separateAudio(s,c,media)
  const sound=edit.seq.clips.find(a=>a.kind==='audio')
  assert.equal(edit.seq.clips.find(a=>a.id===c.id).muted,true)
  assert.ok(sound.track!==c.track)
  assert.equal(sound.start,c.start)
  assert.equal(sound.offset,c.offset)
  assert.equal(evaluate(sound,1).volume,75)
  assert.equal(sound.keys.opacity,undefined)
  assert.equal(c.muted,false)
  verify(edit.seq)
  for(const n of [0,2,3]) s.clips.push(newClip(s,'image',0,undefined,n))
  assert.throws(()=>ops.separateAudio(s,c,media),/空闲/)
  assert.equal(c.muted,false)
})

test('CUT · linked sound and picture split in sync but right side receives a fresh link',()=>{
  const [s,c]=fixture()
  const {seq,ids}=ops.separateAudio(s,c,media)
  const linked=ops.toggleLink(seq,[c.id,ids[0]])
  const result=ops.splitSelection(linked.seq,[c.id],2)
  const halves=result.seq.clips
  assert.equal(halves.length,4)
  assert.equal(result.ids.length,2)
  assert.equal(halves[0].link,halves[2].link)
  assert.equal(halves[1].link,halves[3].link)
  assert.notEqual(halves[0].link,halves[1].link)
  assert.equal(evaluate(halves[1],0).opacity,50)
  assert.equal(halves[3].offset,2)
  assert.equal(ops.removeSelection(result.seq,[c.id],true).seq.clips.every(x=>x.start===0),true)
  const dup=ops.pasteBundle(result.seq,ops.bundle(result.seq,result.ids),0,media,true)
  assert.equal(dup.seq.clips.length,6)
  assert.notEqual(dup.seq.clips.at(-1).link,halves[3].link)
  verify(dup.seq)
})

test('CUT · speed scales fades and keys, copy and ripple leave source untouched',()=>{
  const [s,c]=fixture()
  c.fadeIn=1
  const faster=ops.changeSpeed(s,c,2).seq.clips[0]
  assert.equal(faster.duration,2)
  assert.equal(faster.fadeIn,.5)
  assert.equal(evaluate(faster,1).opacity,50)
  const b=ops.bundle(s,[c.id])
  const duplicate=ops.pasteBundle(s,b,3,media,true)
  assert.equal(duplicate.seq.clips[1].start,4)
  assert.equal(ops.removeSelection(duplicate.seq,[c.id],false).seq.clips[0].start,4)
  assert.equal(ops.removeSelection(duplicate.seq,[c.id],true).seq.clips[0].start,0)
  assert.throws(()=>ops.pasteBundle(s,b,1,media),/位置/)
  assert.throws(()=>ops.pasteBundle(s,b,4,[]),/素材/)
  assert.equal(s.clips.length,1)
  verify(duplicate.seq)
})

test('CUT · grouped keyframe movement clamps, overwrites exact time, and preserves last static value',()=>{
  const [s,c]=fixture()
  const p=ops.pointAt(c,'opacity',2)
  const v=ops.pointAt(c,'volume',3)
  const copy=ops.retime([p,v],3,c.duration)
  assert.equal(copy[0].key.t,3)
  assert.equal(copy[1].key.t,4)
  const after=ops.keyEdit(c,[],copy)
  assert.equal(after.keys.opacity.length,3)
  assert.equal(after.keys.volume.length,2)
  assert.equal(evaluate(after,4).volume,25)
  const flat=ops.keyEdit(after,after.keys.volume.map(key=>({key,path:'volume'})),[])
  assert.equal(flat.keys.volume,undefined)
  assert.equal(flat.volume,25)
  verify(ops.withClip(s,flat))
})

test('CUT · subtitle lane split, move, trim, paste and lock are independent from clips',()=>{
  const [s,c]=fixture()
  const cue=addCaption(s,0)
  s.subtitles.push(cue)
  const split=ops.splitSelection(s,[cue.id],1)
  const right=split.seq.subtitles[1]
  const moved=ops.moveCue(split.seq,right,'',1)
  assert.equal(moved.subtitles[1].startSec,2)
  assert.equal(moved.clips[0],c)
  assert.throws(()=>ops.moveCue(split.seq,right,'',-.5),/位置/)
  const copy=ops.pasteBundle(s,ops.bundle(s,[cue.id]),5,media)
  assert.equal(copy.seq.subtitles[1].startSec,5)
  s.subLocked=true
  assert.throws(()=>ops.removeSelection(s,[cue.id],false),/锁定/)
})

test('CUT · snap uses closest edge and Alt bypass preserves free motion',()=>{
  const snapped=ops.snapOffset([1.05,5.05],[1,5.04],.1)
  assert.equal(snapped.line,5.04)
  assert.equal(ops.snapOffset([1.05],[1],0).line,undefined)
})

test('CUT · portable track edits and caption controls leave input immutable',()=>{
  const [s,c]=fixture()
  s.subtitles.push(addCaption(s,1))
  const changed=ops.updateTrack(s,c.track,{volume:140,visible:false,locked:true,name:'  配音  '})
  assert.equal(changed.tracks[c.track].name,'配音')
  assert.equal(changed.tracks[c.track].volume,140)
  assert.equal(changed.tracks[c.track].visible,false)
  assert.equal(changed.tracks[c.track].locked,true)
  assert.equal(s.tracks[c.track].volume,100)
  assert.throws(()=>ops.updateTrack(s,4,{volume:1}))
  assert.throws(()=>ops.updateTrack(s,1,{volume:NaN}))
  const captions=ops.updateSubtitleTrack(s,{subVisible:false,subLocked:true})
  assert.equal(captions.subVisible,false)
  assert.equal(captions.subLocked,true)
  assert.throws(()=>ops.updateCueText(captions,s.subtitles[0].id,'Test'))
  assert.equal(ops.updateCueText(s,s.subtitles[0].id,'Test').subtitles[0].text,'Test')
  verify(changed)
})

test('CUT · fade, speed and animation writes guard locks and non-finite input',()=>{
  const [s,c]=fixture()
  const point=ops.pointAt(c,'opacity',2)
  assert.equal(ops.editKeys(s,c,[],[point]).clips[0].keys.opacity.length,3)
  assert.equal(ops.setFade(s,c,'fadeIn',10).clips[0].fadeIn,4)
  assert.equal(c.fadeIn,0)
  const sound=ops.separateAudio(s,c,media).seq
  const audio=sound.clips[1]
  assert.equal(ops.setFade(sound,audio,'fadeOut',1).clips[1].audioOut,1)
  assert.throws(()=>ops.editKeys(s,c,[],[{path:'opacity',key:key(-1,0)}]))
  assert.throws(()=>ops.setFade(s,c,'fadeOut',Infinity))
  assert.throws(()=>ops.moveClips(s,[c],NaN,0))
  assert.throws(()=>ops.changeSpeed(s,c,0))
  s.tracks[1].locked=true
  assert.throws(()=>ops.editKeys(s,c,[],[point]))
  assert.throws(()=>ops.setFade(s,c,'fadeIn',1))
})

