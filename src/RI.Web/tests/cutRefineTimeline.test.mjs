import test from 'node:test'
import assert from 'node:assert/strict'
import {sequence,newClip} from '../src/components/canvas/cut/project.ts'
import {CutSession,editSequence} from '../src/components/canvas/cut/session.ts'
import {removeSelection,splitSelection} from '../src/components/canvas/cut/timelineOps.ts'
import * as edit from '../src/components/canvas/cut/TimelineEdit.ts'
import {assignEditorKey,chord,emptyEditorBindings,parseBindings,resolveStroke} from '../src/utils/editorBindings.ts'

function row(times=[0,5,10,15]){
  const s=sequence()
  s.clips=times.map(start=>newClip(s,'solid',start,undefined,0))
  return s
}
const ripple=(s,...items)=>removeSelection(s,items.map(c=>c.id),true).seq
const starts=s=>s.clips.map(c=>c.start)
const cue=(id,startSec,endSec)=>({id,startSec,endSec,text:id})

test('REFINE-C · Ctrl+Shift+X is configurable and independent of cut and legacy ripple keys',()=>{
  const defaults=emptyEditorBindings()
  const action=k=>resolveStroke(defaults,'cut',chord(k)).action?.id
  assert.equal(action('Ctrl+X'),'cut.cut')
  assert.equal(action('Ctrl+Shift+X'),'cut.rippleClips')
  assert.equal(action('Shift+Delete'),'cut.ripple')
  assert.equal(action('Shift+Backspace'),'cut.ripple')
  const changed=assignEditorKey(defaults,'cut.rippleClips',0,'F8')
  assert.equal(resolveStroke(changed,'cut','F8').stroke,chord('Ctrl+Shift+X'))
  assert.ok(resolveStroke(changed,'cut',chord('Ctrl+Shift+X')).blocked)
  assert.deepEqual(parseBindings(JSON.stringify(changed)),changed)
  const old=parseBindings(JSON.stringify({version:1,bindings:{'cut.split':['Ctrl+Shift+KeyX',null]}}))
  assert.equal(resolveStroke(old,'cut',chord('Ctrl+Shift+X')).action.id,'cut.split')
})

test('REFINE-C · one ripple is one undo step; ordinary cut leaves a hole',()=>{
  const s=row(),b=s.clips[1]
  const session=new CutSession({version:1,sequences:[s],active:s.id,name:'Test',media:[]})
  assert.deepEqual(starts(removeSelection(s,[b.id],false).seq),[0,10,15])
  const next=session.apply(editSequence(before=>ripple(before,b)))
  assert.deepEqual(starts(next.sequences[0]),[0,5,10])
  session.undo()
  assert.equal(session.read().sequences[0],s)
  assert.ok(!session.canUndo)
  session.redo()
  assert.equal(session.read(),next)
})

test('REFINE-C · multi-select preserves old gaps, duplicate ids and linked media count once per track',()=>{
  const s=row([0,6,12,18,26]),[a,b,c,d,e]=s.clips
  assert.deepEqual(starts(ripple(s,d,b,d,b)),[0,7,16])
  const audio=[b,c,d,e].map((v,i)=>({...v,track:1,id:'audio'+i,link:v.link='pair'+i}))
  s.clips.push(...audio)
  s.subtitles=[cue('a',12,14)]
  const next=ripple(s,b,audio[0],d)
  assert.deepEqual(starts(next),[0,7,16,7,16])
  assert.deepEqual(next.subtitles,s.subtitles)
  assert.equal(next.clips[0],a)
  s.tracks[1].locked=true
  assert.throws(()=>ripple(s,b),/锁定/)
  assert.deepEqual(starts(s),[0,6,12,18,26,6,12,18,26])
})

test('REFINE-C · offset mismatch cancels ripple atomically and preserves original links',()=>{
  const s=row(),[,b,c]=s.clips
  s.clips.push({...c,id:'audio',track:1,link:c.link='pair'})
  assert.throws(()=>ripple(s,b),/错位/)
  assert.deepEqual(starts(s),[0,5,10,15,10])
})

test('REFINE-C · subtitle ripple uses interval union and rejects crossing an unselected cue',()=>{
  const s=row()
  const [a,b,c,d]=s.subtitles=[cue('a',0,2),cue('b',3,7),cue('c',5,8),cue('d',10,11)]
  assert.throws(()=>ripple(s,b),/重叠/)
  const next=ripple(s,b,c)
  assert.deepEqual(next.subtitles,[a,cue('d',5,6)])
  assert.deepEqual(next.clips,s.clips)
  assert.deepEqual(ripple(s,a,c,b,s.clips[1]).subtitles,[cue('d',3,4)])
  s.subLocked=true
  assert.throws(()=>ripple(s,a),/锁定/)
  assert.equal(d.startSec,10)
})

test('REFINE-C · exact razor frames at different zoom levels, scroll, snap and fractional rates',()=>{
  for(const fps of [23.976,24,25,29.97,30,60,120])for(const px of [21,73,2000]){
    const s=sequence(1,1920,1080,fps)
    const c=newClip(s,'solid',4,undefined,2)
    s.clips=[c]
    const marker=c.start+Math.round(2*fps)/fps
    s.markers=[{id:'beat',time:marker,name:'beat'}]
    const blade=edit.razorTarget(s)
    const scroll=4.2*px,head=184,x=head+marker*px-scroll+4
    const desired=(x-head+scroll)/px
    for(const snap of [false,true]){
      const at=blade(c,desired,0,snap?7/px:0)
      assert.ok(Math.abs(at-(snap?marker:Math.round(desired*fps)/fps))<1e-6)
      const {seq}=splitSelection(s,[c.id],at)
      assert.equal(seq.clips.length,2)
      assert.ok(Math.abs(at-seq.clips[1].start)<1e-6)
      assert.ok(seq.clips.every(v=>v.duration>=1/fps-1e-6))
    }
  }
})

test('REFINE-C · razor skips edges, locked links, locked cues and short subtitle ends',()=>{
  const s=row(),c=s.clips[1],sub=cue('cc',5,7)
  s.subtitles=[sub]
  let blade=edit.razorTarget(s)
  for(const t of [4.9,5,5.01,9.99,10])assert.equal(blade(c,t,5.1,.2),undefined)
  assert.equal(blade(c,5.05,5,.1),undefined)
  assert.equal(blade(sub,5.1,0,0),undefined)
  assert.equal(blade(sub,6,0,0),6)
  s.clips.push({...c,track:1,id:'audio',link:c.link='pair'})
  s.tracks[1].locked=s.subLocked=true
  blade=edit.razorTarget(s)
  assert.equal(blade(c,6,0,0),undefined)
  assert.equal(blade(sub,6,0,0),undefined)
})
