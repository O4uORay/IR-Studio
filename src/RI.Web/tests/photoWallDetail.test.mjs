import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approachDetail, createImageTapGate, fitDetail, panDetail, zoomDetail } from '../src/utils/photoWall/detail.ts'

const frame={width:648,height:864}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`)

function taps() {
  const slots=new Set()
  const calls=[]
  const gate=createImageTapGate((fn,ms)=>{
    assert.equal(ms,200)
    slots.add(fn)
    return ()=>slots.delete(fn)
  })
  const click=id=>gate.activate(id,()=>calls.push('lightbox-'+id),()=>calls.push('viewer-'+id))
  const finish=()=>{for(const cb of [...slots]){slots.delete(cb);cb()}}
  return {gate,click,finish,calls}
}

test('a second image press preempts the delayed lightbox even across the timer deadline',()=>{
  const {gate,click,finish,calls}=taps()
  click(42)
  assert.deepEqual(calls,[])
  gate.press(42)
  finish()
  assert.deepEqual(calls,[])
  click(42)
  finish()
  assert.deepEqual(calls,['viewer-42'])
})

test('single clicks wait for disambiguation and never carry across assets, drags or cancellation',()=>{
  const {gate,click,finish,calls}=taps()
  click(5)
  gate.press(6)
  click(6)
  finish()
  assert.deepEqual(calls,['lightbox-6'])
  click(7)
  gate.press(7)
  gate.cancel()
  finish()
  click(8)
  gate.cancel()
  finish()
  assert.deepEqual(calls,['lightbox-6'])
})

test('a wheel burst preserves the same image point on every animation frame',()=>{
  const cursor={x:154,y:-230}
  let target=fitDetail,view=fitDetail
  for(const next of [1.35,1.2,4,6,2,1]){
    target=zoomDetail(target,frame,cursor,next)
    for(let i=0;i<150&&view!==target;i++){
      view=approachDetail(view,target,8.33)
      near((cursor.x-view.x)/view.scale,cursor.x)
      near((cursor.y-view.y)/view.scale,cursor.y)
    }
    assert.equal(view,target)
  }
  assert.deepEqual(view,fitDetail)
})

test('translated pointer zoom, 1–6x bounds, pan limits and reset',()=>{
  const center={x:0,y:0}
  const base=zoomDetail(fitDetail,frame,center,2)
  const moved=panDetail(base,frame,64,-77)
  const point={x:-89,y:140}
  const next=zoomDetail(moved,frame,point,3.8)
  near((point.x-next.x)/next.scale,(point.x-moved.x)/moved.scale)
  near((point.y-next.y)/next.scale,(point.y-moved.y)/moved.scale)
  const max=zoomDetail(next,frame,point,90)
  assert.equal(max.scale,6)
  assert.deepEqual(panDetail(max,frame,1e7,-1e7),{x:1620,y:-2160,scale:6})
  assert.deepEqual(zoomDetail(max,frame,point,.1),fitDetail)
})

test('reversing wheel direction during a transition cannot expose empty pixels',()=>{
  const p={x:-323,y:431}
  let view=fitDetail
  let target=zoomDetail(view,frame,p,6)
  for(let i=0;i<180;i++){
    if(i===4)target=zoomDetail(target,frame,{x:255,y:-390},1.15)
    if(i===18)target=fitDetail
    view=approachDetail(view,target,16)
    assert.ok(Math.abs(view.x)<=frame.width*(view.scale-1)/2+1e-7)
    assert.ok(Math.abs(view.y)<=frame.height*(view.scale-1)/2+1e-7)
  }
  assert.equal(view,fitDetail)
})
