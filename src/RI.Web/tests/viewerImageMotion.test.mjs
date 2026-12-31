import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cachedViewerThumb, createImagePromotion, fitViewer, wheelPose } from '../src/viewer/imageMotion.ts'

test('standalone preview cannot fabricate an asset path, load another revision or schedule a fresh decode',()=>{
  const raw='https://ir-media.local/asset?path=a-b_c&v=32'
  const thumb=raw+'&thumb=520'
  const candidate=new URL(cachedViewerThumb(raw,thumb))
  assert.equal(candidate.hostname,'ir-media.local')
  assert.deepEqual(Object.fromEntries(candidate.searchParams),{path:'a-b_c',v:'32',thumb:'800',cached:'1'})
  for(const value of [undefined,raw,thumb.replace('32','33'),thumb.replace('a-b','bad'),
    thumb.replace('https','http'),thumb.replace('/asset','/picker'),thumb.replace('ir-media.local','ir-media.local.invalid')]){
    assert.equal(cachedViewerThumb(raw,value),undefined)
  }
  assert.equal(cachedViewerThumb('blob:unrelated',thumb),undefined)
})

test('only the first decoded frame signals readiness and stale thumbnails never replace originals',()=>{
  const log=[]
  const add=(kind,first)=>log.push([kind,first])
  const first=createImagePromotion(add)
  first.decoded('thumbnail')
  first.decoded('thumbnail')
  first.decoded('original')
  first.decoded('thumbnail')
  first.retire()
  const stale=createImagePromotion(add)
  stale.retire()
  stale.decoded('original')
  const next=createImagePromotion(add)
  next.decoded('original')
  next.decoded('thumbnail')
  first.decoded('original')
  assert.deepEqual(log,[['thumbnail',true],['original',false],['original',true]])
})

test('viewer preserves zoom anchors, wheel steps and the original 0.1x–8x range',()=>{
  const frame={left:5,top:11,width:1000,height:800}
  const step={x:605,y:531,delta:-180}
  let pose=fitViewer
  for(let i=0;i<6;i++)pose=wheelPose(pose,step,frame)
  assert.ok(pose.scale>2)
  assert.ok(Math.abs((100-pose.x)/pose.scale-100)<1e-5)
  assert.ok(Math.abs((120-pose.y)/pose.scale-120)<1e-5)
  for(let i=0;i<50;i++)pose=wheelPose(pose,step,frame)
  assert.equal(pose.scale,8)
  for(let i=0;i<50;i++)pose=wheelPose(pose,{...step,delta:240},frame)
  assert.equal(pose.scale,.1)
  assert.equal(wheelPose(pose,{...step,delta:NaN},frame),pose)
})
