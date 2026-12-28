import test from 'node:test'
import assert from 'node:assert/strict'
import { sequence, newClip, parseProject, serialize } from '../src/components/canvas/cut/project.ts'
import { sample, toggleKey, setValue, evaluate, sliceClip } from '../src/components/canvas/cut/automation.ts'
import { easeKeys, handles, keyShape, propertyGroups, shortcutPaths, segments, replaceCurve, watch } from '../src/components/canvas/cut/CurveOps.ts'
import { CutSession, editClip } from '../src/components/canvas/cut/session.ts'
import { createEffectNode } from '../src/utils/imageEffects.ts'

function fixture() {
  const s=sequence()
  const c=newClip(s,'solid',0)
  c.keys.opacity=[0,1,2].map(t=>({t,value:t*50,ease:'linear'}))
  s.clips=[c]
  return {s,c,p:{name:'Curves',version:1,sequences:[s],active:s.id,media:[]}}
}
const dots=(c,...indices)=>indices.map(i=>({path:'opacity',key:c.keys.opacity[i]}))
test('CUT curves · ease the selected key on both adjacent sides, including first and last',()=>{
  const {c}=fixture()
  const all=easeKeys(c,dots(c,0,1,2),'both')
  assert.deepEqual(all.keys.opacity.map((_,i)=>keyShape(all.keys.opacity,i)),['both','both','both'])
  assert.ok(sample(all.keys.opacity,.25)<12.5)
  assert.ok(sample(all.keys.opacity,.75)>37.5)
  const final=easeKeys(c,dots(c,2),'incoming')
  assert.ok(sample(final.keys.opacity,1.75)>87.5)
  assert.equal(keyShape(final.keys.opacity,2),'in')
  assert.equal(keyShape(final.keys.opacity,1),'linear')
  assert.deepEqual(c.keys.opacity.map(k=>k.ease),['linear','linear','linear'])
})
test('CUT curves · changing the incoming tangent leaves the outgoing segment and the far handle intact',()=>{
  const {c}=fixture()
  const before=replaceCurve(c,[{path:'opacity',index:0}],[.15,.72,.66,.9])
  const incoming=easeKeys(before,dots(before,1),'incoming')
  assert.deepEqual(handles(incoming.keys.opacity[0]),[.15,.72,.58,1])
  assert.equal(incoming.keys.opacity[1],before.keys.opacity[1])
  const outgoing=easeKeys(incoming,dots(incoming,1),'outgoing')
  assert.equal(outgoing.keys.opacity[0],incoming.keys.opacity[0])
  assert.equal(keyShape(outgoing.keys.opacity,1),'both')
  assert.equal(sample(outgoing.keys.opacity,1),50)
})
test('CUT curves · adjacent segment selection handles single final key and disjoint temporal points',()=>{
  const {c}=fixture()
  assert.deepEqual(segments(c,dots(c,2),'opacity',0),[{path:'opacity',index:1}])
  const both=segments(c,dots(c,0,2),'opacity',0)
  assert.equal(both.length,2)
  const moved=replaceCurve(c,both,[.2,.5,.8,.7],0)
  for(const i of [0,1])assert.deepEqual(handles(moved.keys.opacity[i]),[.2,.5,2/3,2/3])
  assert.throws(()=>replaceCurve(c,both,[0,1,1,NaN]))
})
test('CUT curves · XY watch and U / UU / Shift-relevant paths preserve evaluated position when stopped',()=>{
  const {s,c}=fixture()
  const pos=shortcutPaths(c,s,'p')
  assert.deepEqual(propertyGroups(c,pos),[['x','y']])
  const armed=watch(c,pos,0)
  const changed=setValue(armed,'x',2,0)
  assert.deepEqual(shortcutPaths(changed,s,'u'),['opacity','x','y'])
  const off=watch(changed,pos,1)
  assert.equal(off.x,s.width/4)
  assert.equal(off.y,s.height/2)
  assert.ok(shortcutPaths(off,s,'uu').includes('x'))
  assert.deepEqual(Object.keys(off.keys),['opacity'])
})
test('CUT curves · mask dimensions, feather and effects use separate channels',()=>{
  const {s,c}=fixture()
  c.mask={kind:'ellipse',x:0,y:0,width:120,height:75,rotation:0,feather:0,opacity:100,radius:0,invert:false,enabled:true}
  c.effects=[createEffectNode('colorBasic')]
  assert.deepEqual(propertyGroups(c,shortcutPaths(c,s,'m')),[['mask.x','mask.y'],['mask.width','mask.height']])
  assert.ok(shortcutPaths(c,s,'mm').includes('mask.feather'))
  assert.deepEqual(shortcutPaths(c,s,'f'),['mask.feather'])
  assert.deepEqual(shortcutPaths(c,s,'e'),['effects.'+c.effects[0].id+'.strength'])
  const edited=setValue(toggleKey(c,'mask.feather',0),'mask.feather',1,95)
  assert.equal(evaluate(edited,.5).mask.feather,47.5)
  assert.equal(c.mask.feather,0)
})
test('CUT curves · one committed action restores all handles with undo and retains CUT-01 interpolation on save',()=>{
  const {p,c}=fixture()
  c.keys.opacity[0].ease='both'
  const state=new CutSession(p)
  const original=state.read()
  const updated=state.apply(editClip(c.id,d=>replaceCurve(d,segments(d,dots(d,0,2),'opacity',0),[.19,.23,.75,.8])))
  const reopened=parseProject(serialize(updated)).sequences[0].clips[0]
  const trim=sliceClip(reopened,.15,1.9)
  for(let i=0;i<=100;i++){
    const t=i/100*1.75
    assert.ok(Math.abs(evaluate(trim,t).opacity-evaluate(reopened,t+.15).opacity)<.0001)
  }
  state.undo()
  assert.equal(state.read(),original)
  assert.equal(state.canUndo,false)
})

import {createTransform,validCutEffect,insertEffects,updateEffect,moveEffect,resetEffect,removeEffect} from '../src/components/canvas/cut/InspectorOps.ts'
test('CUT effects · repeated transforms retain separate animation, order, IDs and reusable copies',()=>{
  const {c,s}=fixture()
  const first=createTransform()
  assert.ok(validCutEffect(first))
  assert.ok(validCutEffect(createEffectNode('hsl')))
  assert.ok(!validCutEffect({...first,params:{rotation:0}}))
  assert.ok(!validCutEffect({...first,params:{...first.params,x:NaN}}))
  assert.ok(!validCutEffect({...first,params:{...first.params,opacity:101}}))
  const start=insertEffects(c,[first,createEffectNode('blur'),createTransform()],s.fps)
  const [a,blur,b]=start.effects
  assert.equal(a.name,'变换')
  assert.equal(b.name,'变换 2')
  const path='effects.'+a.id+'.params.x'
  const edited=updateEffect(toggleKey(start,path,0),a.id,{x:520},2)
  const moved=moveEffect(edited,a.id,2)
  assert.equal(evaluate(moved,1).effects[2].params.x,260)
  assert.deepEqual(moved.effects.map(f=>f.id),[blur.id,b.id,a.id])
  assert.equal(evaluate(moved,1).effects[1].params.x,0)
  assert.equal(moved.x,s.width/2)
  const copied=insertEffects(moved,[moved.effects[2]],s.fps,undefined,moved.keys)
  const id=copied.effects[3].id
  assert.notEqual(id,a.id)
  assert.equal(copied.effects[3].name,'变换 3')
  assert.equal(evaluate(copied,1).effects[3].params.x,260)
  const reset=resetEffect(copied,a.id)
  assert.equal(reset.keys[path],undefined)
  assert.equal(reset.effects[2].params.x,0)
  const removed=removeEffect(reset,id)
  assert.deepEqual(Object.keys(removed.keys),['opacity'])
  assert.throws(()=>updateEffect(removed,b.id,{scaleY:-1},1))
})


test('CUT curves · slicing a sharp crossed-handle preset remains serializable and visually continuous',()=>{
  for(const curve of [[.85,0,.15,1],[.35,.99,.6,.01],[1,0,0,1]]){
    const {c,s,p}=fixture()
    c.keys.opacity=[{t:0,value:0,ease:'bezier',curve},{t:5,value:100,ease:'linear'}]
    const part=sliceClip(c,.9,3.7)
    s.clips=[part]
    const restored=parseProject(serialize(p)).sequences[0].clips[0]
    for(let i=0;i<=80;i++){
      const at=i/80*2.8
      assert.ok(Math.abs(evaluate(restored,at).opacity-evaluate(c,.9+at).opacity)<.0004)
    }
  }
})

