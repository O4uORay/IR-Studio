import test from 'node:test'
import assert from 'node:assert/strict'
import {position,project,zoomAt,zoomScale} from '../src/utils/cutoutCamera.ts'

const image={width:821,height:1200}
const outer={width:690,height:525}
const desk={width:1216,height:748}
const close=(a,b)=>assert(Math.abs(a-b)<1e-7,a+' ≠ '+b)

test('automatic fit adapts to both workspaces while explicit zoom keeps the same source point',()=>{
  const a=project(image,outer,null),b=project(image,desk,null)
  close(a.scale,(outer.height-32)/image.height)
  close(b.scale,(desk.height-32)/image.height)
  const pan=position(image,outer,2,{x:118,y:-278})
  for(const box of [outer,desk,outer]){
    const view=project(image,box,pan)
    close(view.scale,2);close(view.x,118);close(view.y,-278)
  }
})

test('wheel keeps pointer anchored over source through repeated zoom and pan',()=>{
  const pointer={x:43,y:77}
  let state=position(image,outer,1,{x:36,y:-160})
  for(const scale of [1.2,1.5,1,2,6,12,32,32,6,3,1,.5,.05]){
    const a=project(image,outer,state)
    state=zoomAt(image,outer,state,scale,pointer)
    const b=project(image,outer,state)
    close((pointer.x-a.x)/a.scale,(pointer.x-b.x)/b.scale)
    close((pointer.y-a.y)/a.scale,(pointer.y-b.y)/b.scale)
  }
})

test('zoom limits and pan guards keep even very small images reachable',()=>{
  assert.equal(zoomScale(1e3),32)
  assert.equal(zoomScale(.001),.05)
  assert.equal(zoomScale(NaN),1)
  for(const size of [image,{width:1,height:1},{width:8192,height:4000}]){
    const pan=position(size,outer,.05,{x:10000,y:-10000})
    const v=project(size,outer,pan)
    assert(v.x-(size.width*v.scale/2)<outer.width/2)
    assert(v.y+(size.height*v.scale/2)>-outer.height/2)
  }
})
