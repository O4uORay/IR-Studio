import test from 'node:test'
import assert from 'node:assert/strict'
import {sequence,newClip,serialize,parseProject} from '../src/components/canvas/cut/project.ts'
import {CutSession,editSequence} from '../src/components/canvas/cut/session.ts'
import {applyCurveSelection,curveSelection,parseCurve,linear,smooth} from '../src/components/canvas/cut/CurveOps.ts'

function fixture(){
  const s=sequence()
  s.clips=[0,1].map(track=>{
    const c=newClip(s,'solid',0,undefined,track)
    for(const path of ['x','y','opacity'])c.keys[path]=[0,1,2,3,4].map(t=>({t,value:t*20,ease:'linear'}))
    return c
  })
  const session=()=>new CutSession({version:1,sequences:[s],active:s.id,name:'Apply',media:[]})
  const keys=(i,path,...indices)=>indices.map(j=>({key:s.clips[i].keys[path][j],path}))
  const group=(...points)=>new Map(points.map((row,i)=>[s.clips[i].id,row]))
  return {s,session,keys,group}
}

test('Curve panel · no implicit playhead, nearest-key or skipped-key writes',()=>{
  const {s,keys,group}=fixture()
  const x=(...i)=>keys(0,'x',...i)
  assert.equal(curveSelection(s,new Map()).status,'empty')
  for(const selection of [x(0),x(4),x(1,1),x(0,2),x(0,1,4),[...x(0),...keys(0,'y',0)]]){
    assert.equal(curveSelection(s,group(selection)).status,'incomplete')
  }
  assert.equal(curveSelection(s,group([{path:'text.content',key:{t:0,value:'a'}}])).status,'unsupported')
  assert.equal(curveSelection(s,new Map([['removed',x(0,1)]])).status,'incomplete')
  assert.equal(curveSelection(s,group(x(0,1,3,4))).count,2)
})

test('Curve panel · one locked or invalid channel prevents partial group application',()=>{
  const {s,keys,group}=fixture()
  const x=keys(0,'x',0,1),y=keys(1,'y',2,3)
  s.tracks[1].locked=true
  assert.equal(curveSelection(s,group(x,y)).status,'locked')
  s.tracks[1].locked=false
  assert.equal(curveSelection(s,group(x,y.slice(0,1))).status,'incomplete')
  assert.equal(s.clips[0].keys.x[0].ease,'linear')
})

test('Curve panel · one undo record covers explicit adjacent intervals across clips and paired axes',()=>{
  const {s,session,keys,group}=fixture()
  const api=session(),original=api.read()
  const g=group([...keys(0,'x',0,1,3,4),...keys(0,'y',0,1,3,4)],keys(1,'opacity',2,3,4))
  const target=curveSelection(s,g)
  assert.equal(target.status,'ready')
  assert.equal(target.count,6)
  const draft=[.16,.23,.62,.85]
  assert.equal(api.canUndo,false)
  const result=api.apply(editSequence(seq=>applyCurveSelection(seq,target,draft)))
  const saved=parseProject(serialize(result)).sequences[0]
  for(const k of ['x','y'])assert.deepEqual(saved.clips[0].keys[k].map(v=>v.curve),[draft,undefined,undefined,draft,undefined])
  assert.deepEqual(saved.clips[1].keys.opacity.map(v=>v.ease),['linear','linear','bezier','bezier','linear'])
  assert.deepEqual(saved.clips[1].keys.x,s.clips[1].keys.x)
  api.undo();assert.equal(api.read(),original);assert.equal(api.canUndo,false)
  api.redo();assert.equal(api.read(),result)
})
test('Curve panel · numeric draft validates, no-op does not dirty project, hold can return to linear',()=>{
  const {s,keys,group}=fixture()
  const g=group(keys(0,'opacity',0,1))
  assert.deepEqual(parseCurve('0.42，0，0.58，1'),smooth)
  assert.deepEqual(parseCurve('.42 0 .58 1'),smooth)
  for(const text of ['1,0, ,0','1 0 0','1,0,1,','-1,0,1,0','x,0,1,0','0, 1, 2, 3'])assert.equal(parseCurve(text),undefined)
  const target=curveSelection(s,g)
  assert.equal(applyCurveSelection(s,target,linear),s)
  s.clips[0].keys.opacity[0].ease='hold'
  const next=applyCurveSelection(s,curveSelection(s,g),linear)
  assert.equal(next.clips[0].keys.opacity[0].ease,'linear')
  assert.equal(next.clips[0].keys.opacity[1],s.clips[0].keys.opacity[1])
})
