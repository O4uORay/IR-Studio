import test from 'node:test'
import assert from 'node:assert/strict'
import {newClip,sequence,serialize,parseProject} from '../src/components/canvas/cut/project.ts'
import {CutSession,editSequence} from '../src/components/canvas/cut/session.ts'
import {sample} from '../src/components/canvas/cut/automation.ts'
import {keyShape} from '../src/components/canvas/cut/CurveOps.ts'
import {gainDb,gainPercent,selectKeysInBox,mergeGroups,easeSelection,deleteSelection,moveSelection,playbackWindow,setWorkArea,setMarker,removeMarker,timelineTargets,alignToCursor} from '../src/components/canvas/cut/TimelineEdit.ts'

function data(){
  const s=sequence()
  const cs=[newClip(s,'solid',.5,undefined,0),newClip(s,'text',1,undefined,1)]
  for(const c of cs)for(const p of ['x','opacity'])c.keys[p]=[.5,1.5,3.5].map((t,i)=>({value:i*50,t,ease:'linear'}))
  s.clips=cs
  const points=cs.flatMap((c,i)=>Object.entries(c.keys).flatMap(([path,list],j)=>list.map(key=>({id:c.id,x:100+key.t*50,y:60+50*i+25*j,points:[{path,key}]}))))
  const all=selectKeysInBox(points,105,55,285,145)
  return {s,cs,points,all,project:{version:1,sequences:[s],media:[],active:s.id,name:'QA'}}
}
test('CUT03 marquee · backwards equals forwards across rows and clips, Shift never duplicates',()=>{
  const {points,all,cs}=data()
  const reverse=selectKeysInBox(points,285,145,105,55)
  assert.deepEqual(all,reverse)
  assert.equal(all.size,2)
  assert.deepEqual(cs.map(c=>all.get(c.id).length),[6,6])
  const left=selectKeysInBox(points,135,63,120,57)
  const other=selectKeysInBox(points,285,145,105,105)
  assert.equal(mergeGroups(left,left).get(cs[0].id).length,1)
  assert.equal(mergeGroups(left,other).size,2)
})
test('CUT03 marquee · ease, move, undo and remove a mixed selection in one transaction',()=>{
  const {project,all}=data()
  const session=new CutSession(project)
  const edit=op=>session.apply(editSequence(op)).sequences[0]
  const eased=edit(s=>easeSelection(s,all,'both'))
  for(const c of eased.clips)for(const list of Object.values(c.keys)){
    assert.equal(keyShape(list,1),'both')
    assert.ok(sample(list,.75)<12.5)
  }
  const next=moveSelection(eased,all,.5)
  for(const c of next.seq.clips)for(const list of Object.values(c.keys)){
    assert.deepEqual(list.map(k=>k.t),[1,2,4])
    assert.equal(keyShape(list,1),'both')
  }
  const moved=edit(()=>next.seq)
  const removed=edit(s=>deleteSelection(s,next.groups))
  assert.ok(removed.clips.every(c=>!Object.keys(c.keys).length))
  session.undo();assert.equal(session.read().sequences[0],moved)
  session.undo();assert.equal(session.read().sequences[0],eased)
})
test('CUT03 marquee · one common movement bound, collisions and locked tracks never overwrite keys',()=>{
  const {s,all,points}=data()
  const changed=moveSelection(s,all,-5).seq
  for(const c of changed.clips)for(const list of Object.values(c.keys))assert.equal(list[0].t,0)
  assert.throws(()=>moveSelection(s,selectKeysInBox(points,110,58,126,62),1),/已有/)
  s.tracks[1].locked=true
  assert.throws(()=>moveSelection(s,all,1),/锁定/)
  assert.throws(()=>easeSelection(s,all,'in'),/锁定/)
  assert.throws(()=>deleteSelection(s,all),/锁定/)
})
test('CUT03 work area and markers · round-trip stable identifiers, edit and snap targets',()=>{
  const {s,project}=data()
  let next=setWorkArea(setWorkArea(s,'in',1.5),'out',3.5)
  assert.deepEqual(playbackWindow(next),{start:1.5,end:3.5})
  next=setWorkArea(next,'move',10)
  assert.deepEqual(playbackWindow(next),{start:4,end:6})
  next=setMarker(next,2.5)
  const id=next.markers[0].id
  next=setMarker(next,2.5,id,'节拍')
  next=setMarker(next,3.2,id)
  assert.deepEqual(next.markers,[{id,name:'节拍',time:3.2}])
  assert.ok(timelineTargets(next).includes(3.2))
  const read=parseProject(serialize({...project,sequences:[next]})).sequences[0]
  assert.deepEqual(read.markers,next.markers)
  assert.deepEqual(read.workArea,next.workArea)
  assert.deepEqual(removeMarker(read,id).markers,[])
})
test('CUT03 brackets · align endpoints without trimming, then trim selected endpoints only',()=>{
  const {s,cs}=data()
  const ids=[cs[0].id]
  const moved=alignToCursor(s,ids,'in',false,1,[])
  assert.equal(moved.clips.at(-1).start,1)
  const back=alignToCursor(moved,ids,'out',false,5,[])
  assert.equal(back.clips.at(-1).start,0)
  const trimmed=alignToCursor(back,ids,'in',true,.5,[])
  assert.equal(trimmed.clips.at(-1).duration,4.5)
  assert.equal(alignToCursor(trimmed,ids,'out',true,2.5,[]).clips.at(-1).duration,2)
})
test('CUT03 decibels · silence, unity and positive gain keep the original volume scale',()=>{
  assert.equal(gainDb(100),0)
  assert.equal(gainPercent(0),100)
  assert.equal(gainPercent(-96),0)
  assert.equal(gainPercent(1000),200)
  for(const value of [0,.1,10,50,100,125,200])assert.ok(Math.abs(gainPercent(gainDb(value))-value)<.0001)
})

