import test from 'node:test'
import assert from 'node:assert/strict'
import {sequence,newClip,fitDimensions,parseProject,serialize} from '../src/components/canvas/cut/project.ts'
import {activeSequence,CutSession,editSequence} from '../src/components/canvas/cut/session.ts'
import {replaceMask} from '../src/components/canvas/cut/geometry.ts'
import {propertyDefault,resetProperty,keyIcon} from '../src/components/canvas/cut/propertyReset.ts'
import {getValue,evaluate} from '../src/components/canvas/cut/automation.ts'
import {createTransform} from '../src/components/canvas/cut/InspectorOps.ts'
import {createEffectNode} from '../src/utils/imageEffects.ts'

function setup(){
  const s=sequence(1,3840,2160,30)
  const c={...newClip(s,'solid',0),x:812,y:77,anchorX:21,anchorY:34,rotation:15,opacity:36,scaleX:43,scaleY:68,volume:27,pan:-43}
  s.clips=[c]
  return {s,c,p:{version:1,name:'Tests',sequences:[s],active:s.id,media:[]}}
}
test('Cut · property defaults follow composition geometry; locked and stale rows are rejected',()=>{
  const {s,c}=setup()
  for(const [path,value] of Object.entries({x:1920,y:1080,anchorX:50,anchorY:50,scaleX:100,scaleY:100,rotation:0,opacity:100,pan:0,volume:100})){
    assert.equal(propertyDefault(s,c,path),value)
  }
  assert.equal(resetProperty(s,c,['text.content']),undefined)
  assert.equal(resetProperty(s,{...c},['x']),undefined)
  s.tracks[c.track].locked=true
  assert.equal(resetProperty(s,c,['x','y']),undefined)
})
test('Cut · a paired static reset is one undo step; unrelated animation survives',()=>{
  const {s,c,p}=setup()
  c.keys.opacity=[{t:0,value:15,ease:'linear'}]
  const session=new CutSession(p)
  const reset=resetProperty(s,c,['scaleX','scaleY'])
  assert.equal(reset.animated,false)
  session.apply(editSequence(()=>reset.seq))
  const after=activeSequence(session.read()).clips[0]
  assert.deepEqual([after.scaleX,after.scaleY],[100,100])
  assert.equal(after.keys,c.keys)
  assert.equal(resetProperty(reset.seq,after,['scaleX','scaleY']).seq,reset.seq)
  session.undo();assert.equal(session.read(),p)
})
test('Cut · a single animated axis protects both values at, before or between key times',()=>{
  const {s,c,p}=setup()
  c.keys.x=[{t:1,value:940,ease:'bezier',curve:[.1,.2,.6,.7]},{t:2,value:1074,ease:'linear'}]
  c.keys.rotation=[{t:0,value:45,ease:'linear'}]
  const session=new CutSession(p),original=serialize(session.read())
  const reset=resetProperty(s,c,['x','y'])
  assert.equal(reset.animated,true)
  for(const t of [0,1,1.5,2,3]){
    const display=evaluate(reset.seq.clips[0],t)
    assert.deepEqual([display.x,display.y,display.rotation],[1920,1080,45])
  }
  assert.equal(session.revision,0)
  assert.equal(serialize(p),original)
  assert.equal(serialize(parseProject(original)),original)
})
test('Cut · additional transforms, effects and mask creation defaults remain separate',()=>{
  const {s,c,p}=setup()
  const transform=createTransform(),blur=createEffectNode('blur',{radius:60},45)
  c.effects=[transform,blur]
  transform.params.x=17
  assert.equal(propertyDefault(s,c,'effects.'+transform.id+'.params.x'),0)
  assert.equal(propertyDefault(s,c,'effects.'+blur.id+'.params.radius'),10)
  assert.equal(propertyDefault(s,c,'effects.'+blur.id+'.strength'),100)
  const mask={kind:'ellipse',x:17,y:-9,width:180,height:200,rotation:0,radius:0,opacity:100,feather:0,invert:false,enabled:true}
  const clip=replaceMask(c,mask)
  clip.mask.width=360;clip.mask.x=120
  s.clips=[clip]
  const loaded=parseProject(serialize(p)).sequences[0]
  const half=fitDimensions(loaded,1920,1080)
  assert.equal(propertyDefault(loaded,loaded.clips[0],'mask.x'),17)
  assert.equal(propertyDefault(half,half.clips[0],'mask.width'),90)
  assert.equal(getValue(clip,'mask.width'),360)
  assert.equal(propertyDefault(s,{...clip,mask},'mask.x'),0)
})
test('Cut · visual glyph belongs to both ends of the non-linear interval, without changing tangent data',()=>{
  const glyph=keys=>keys.map((_,i)=>keyIcon(keys,i))
  for(const ease of ['both','in','out','bezier']){
    const keys=[{ease,curve:[.1,.82,.6,.9]},{ease:'linear'},{ease:'linear'}]
    const before=structuredClone(keys)
    assert.deepEqual(glyph(keys),['hourglass','hourglass','diamond'])
    assert.deepEqual(keys,before)
  }
  assert.deepEqual(glyph([{ease:'hold'},{ease:'linear'}]),['hold','hold'])
  assert.deepEqual(glyph([{ease:'bezier',curve:[.1,.1,.9,.9]},{ease:'linear'}]),['diamond','diamond'])
})
