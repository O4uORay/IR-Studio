import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindGalleryWheel, createWheelTrack, shouldYieldGalleryWheel} from '../src/utils/galleryWheel.ts'
test('gallery wheel settles at the same time and distance across refresh rates',()=>{
 for(const hz of [60,120,144,165,240]){
  const t=createWheelTrack()
  assert.ok(t.add(0,200,126,3000))
  let prev=200
  for(let n=1;n<hz;n++){
    const now=1000*n/hz
    const {top,active}=t.sample(now)
    assert.ok(top>=prev && top<=326)
    prev=top
    if(!active){assert.ok(now<=168+1000/hz);break}
  }
  assert.equal(prev,326)
 }
})
test('overlapping strokes conserve distance without a velocity jump',()=>{
 const t=createWheelTrack()
 t.add(0,0,126,1000)
 const before=t.sample(79).top,at=t.sample(80).top
 t.add(80,at,42,1000)
 assert.equal(t.sample(80).top,at)
 assert.ok(Math.abs(t.sample(81).top-at-(at-before))<0.02)
 assert.deepEqual(t.sample(250),{top:168,active:false})
})
test('reversal, bounds, long frame and manual interrupt',()=>{
 const t=createWheelTrack()
 assert.equal(t.add(0,0,-42,500),false)
 t.add(0,460,126,500)
 assert.equal(t.sample(500).top,500)
 t.add(600,180,120,500)
 t.add(684,240,-20,500)
 assert.equal(t.sample(1000).top,220)
 t.add(1200,220,10,500)
 t.stop()
 t.add(1300,14,1,500)
 assert.deepEqual(t.sample(1500),{top:15,active:false})
})

class WheelTarget extends EventTarget {
  constructor(parentElement, selector='', overflowY='visible', top=0, height=100) {
    super()
    Object.assign(this,{parentElement,selector,overflowY,scrollTop:top,scrollHeight:height,clientHeight:100})
  }
  contains(node) {
    for (;node;node=node.parentElement) if (node===this) return true
    return false
  }
  closest(selector) {
    for (let node=this;node;node=node.parentElement)
      if (selector.split(',').some(key=>key.trim()===node.selector)) return node
    return null
  }
}
function mockWheelDom(t) {
  const frames=new Map(), motion=new EventTarget()
  const props={
    Node:WheelTarget,Element:WheelTarget, getComputedStyle:el=>el,
    window:Object.assign(new EventTarget(),{matchMedia:()=>motion}),
    document:{documentElement:{dataset:{}}},
    requestAnimationFrame:fn=>{frames.set(1,fn);return 1},
    cancelAnimationFrame:id=>frames.delete(id),
  }
  for (const [key,value] of Object.entries(props)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key])
  }
  const scroller=new WheelTarget(null,'.cs-canvas-scroll','auto',100,4000)
  const card=new WheelTarget(scroller,'.cs-gallery-card','hidden',0,140)
  return {scroller,card,frames}
}

test('zoom yields to editors, lyrics, dialogs, portals and nested scrolling in both directions',t=>{
  const {scroller,card}=mockWheelDom(t)
  const yieldZoom=(target,deltaY=120)=>shouldYieldGalleryWheel({target,deltaY,ctrlKey:true},scroller)
  assert.equal(yieldZoom(card),false)
  assert.equal(yieldZoom(scroller),false)
  assert.equal(yieldZoom(new WheelTarget(null)),true)
  for (const selector of ['textarea','input','.cs-card-lyric-scroll','.cs-toolbar-popup','[role="dialog"]','.cs-context-menu']){
    assert.equal(yieldZoom(new WheelTarget(new WheelTarget(card,selector))),true,selector)
  }
  const nested=new WheelTarget(card,'.list','auto',0,200)
  assert.ok(yieldZoom(nested,-120))
  assert.ok(yieldZoom(new WheelTarget(nested)))
  nested.scrollHeight=100
  assert.equal(yieldZoom(nested),false)
})

test('nested wheel cancels pending gallery frames; boundaries stay contained and native scrolling wins inside',t=>{
  const {scroller,card,frames}=mockWheelDom(t)
  const dispose=bindGalleryWheel(scroller)
  const field=new WheelTarget(card,'textarea','auto',0,400)
  const dispatch=(target,deltaY=120,dispatcher=scroller)=>{
    const event=new Event('wheel',{cancelable:true})
    Object.defineProperty(event,'target',{value:target})
    Object.assign(event,{deltaX:0,deltaY,deltaMode:0})
    dispatcher.dispatchEvent(event)
    return event.defaultPrevented
  }
  assert.equal(dispatch(card),true)
  assert.equal(frames.size,1)
  assert.equal(dispatch(field),false)
  assert.equal(frames.size,0)
  assert.equal(dispatch(field,-120),true)
  assert.equal(frames.size,0)
  field.scrollTop=300
  assert.equal(dispatch(field),true)
  assert.equal(dispatch(field,-120),false)
  assert.equal(dispatch(card),true)
  assert.equal(dispatch(new WheelTarget(null),120,window),false)
  assert.equal(frames.size,0)
  assert.equal(dispatch(card),true)
  dispose()
  assert.equal(frames.size,0)
  assert.equal(dispatch(card),false)
})
