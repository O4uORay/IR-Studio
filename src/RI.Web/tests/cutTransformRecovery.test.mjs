import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fresh,newClip,parseProject,serialize} from '../src/components/canvas/cut/project.ts'
import {activeSequence,CutSession,editSequence} from '../src/components/canvas/cut/session.ts'
import {withClip} from '../src/components/canvas/cut/timelineOps.ts'
import {evaluate,setValue} from '../src/components/canvas/cut/automation.ts'
import {bounded,propertyGroups} from '../src/components/canvas/cut/CurveOps.ts'
import {PreviewCache} from '../src/components/canvas/cut/PreviewCache.ts'

function setup(){
  const project=fresh(),s=activeSequence(project)
  const clip=newClip(s,'solid',0)
  delete clip.mediaId // generated solids have no media reference in an .ircut file
  const scale=[{t:27/30,value:100,ease:'bezier',curve:[.84,.019,.97,.38]},
    {t:38/30,value:149,ease:'bezier',curve:[.008,.84,.28,.97]},
    {t:51/30,value:89,ease:'linear'}]
  clip.keys={scaleX:scale,scaleY:structuredClone(scale),rotation:[{t:.9,value:0,ease:'linear'},{t:37/30,value:5,ease:'linear'}],
    x:[{t:.9,value:960,ease:'linear'}],y:[{t:.9,value:540,ease:'linear'}]}
  s.clips=[clip]
  return {session:new CutSession(project),s,clip}
}
test('Cut · staggered x, y, rotation and scale do not overwrite siblings during a field drag',()=>{
  const {session,s,clip}=setup()
  const ticks=[38,37,27,51,43]
  let draft
  for(let i=0;i<100;i++){
    draft=withClip(s,setValue(clip,'x',38/30,960+i))
    assert.equal(session.revision,0)
    assert.equal(activeSequence(session.read()).clips[0],clip)
  }
  session.apply(editSequence(()=>draft))
  assert.equal(session.revision,1)
  const applied=activeSequence(session.read()).clips[0]
  assert.equal(applied.keys.x.length,2)
  assert.equal(evaluate(applied,38/30).x,1059)
  for(const key of ['y','rotation','scaleX','scaleY'])assert.equal(applied.keys[key],clip.keys[key])
  const next=setValue(applied,'y',37/30,610)
  session.apply(editSequence(seq=>withClip(seq,next)))
  assert.deepEqual(propertyGroups(next,['x','y','rotation','scaleX','scaleY']),[['x','y'],['rotation'],['scaleX','scaleY']])
  const restored=activeSequence(parseProject(serialize(session.read()))).clips[0]
  for(const tick of ticks)assert.deepEqual(evaluate(restored,tick/30),evaluate(next,tick/30))
  assert.equal(evaluate(restored,37/30).y,610)
  session.undo();assert.equal(activeSequence(session.read()).clips[0],applied)
  session.undo();assert.equal(activeSequence(session.read()).clips[0],clip)
  session.redo();assert.equal(activeSequence(session.read()).clips[0],applied)
})
test('Cut · invalid numeric transform cannot enter the committed project',()=>{
  const {session,s,clip}=setup()
  for(const path of ['x','y','rotation','scaleX','scaleY'])for(const n of [Infinity,-Infinity,NaN]){
    assert.throws(()=>bounded(path,n))
    assert.throws(()=>session.apply(editSequence(()=>withClip(s,setValue(clip,path,38/30,n)))))
    assert.equal(session.revision,0)
  }
})
test('Cut · committed position changes invalidate only the affected clip and reject pending bitmaps',async t=>{
  const {clip,s}=setup(),cache=new PreviewCache()
  const second=newClip(s,'solid',6)
  const seq={...s,clips:[clip,second]},media=[],luts=new Map()
  const next=withClip(seq,setValue(clip,'x',38/30,990))
  const initial=globalThis.createImageBitmap
  let closed=0
  globalThis.createImageBitmap=async()=>({width:960,height:540,close(){closed++}})
  t.after(()=>{globalThis.createImageBitmap=initial})
  cache.sync(seq,media,.5,luts)
  for(const n of [27,37,38,51,180])await cache.store(n,{},cache.version)
  const stale=cache.store(39,{},cache.version)
  cache.sync(next,media,.5,luts);await stale
  assert.equal(cache.size,1)
  assert.equal(cache.has(180),true)
  assert.equal(closed,5)
  cache.clear()
})
