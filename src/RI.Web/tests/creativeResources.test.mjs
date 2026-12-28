import test from 'node:test'
import assert from 'node:assert/strict'
import {createBaseLayer,createImageOverlayLayer,createTextLayer,sanitizeCreativeLayers} from '../src/utils/creativeLayers.ts'
import {createEffectNode} from '../src/utils/imageEffects.ts'
import {selectCreative,spliceCreative,duplicateCreative,removeCreative,moveCreative,transformCreative} from '../src/utils/creativeOps.ts'
import {decodeImageKey,imageByKey,holdImages,validImageKey} from '../src/utils/creativeImages.ts'

const source=()=>{
  const base=createBaseLayer(),image=createImageOverlayLayer('alpha','')
  image.imageKey='A'.repeat(64);delete image.imageDataUrl
  image.effects=[createEffectNode('colorBasic',{exposure:1})]
  image.mask={enabled:true,feather:5,opacity:90,invert:false,path:[{closed:true,points:[{x:.2,y:.2},{x:.7,y:.5},{x:.35,y:.9}]}]}
  const txt=createTextLayer('A','sample')
  return {base,image,txt,rows:[base,image,txt]}
}
test('Prism layer selection · Ctrl toggles, Shift ranges, original row order retained',()=>{
  const {base,image,txt,rows}=source()
  assert.deepEqual(selectCreative(rows,[txt.id],txt.id,image.id,false,true),[image.id,txt.id])
  assert.deepEqual(selectCreative(rows,[txt.id],txt.id,base.id,true),rows.map(l=>l.id))
  assert.deepEqual(selectCreative(rows,[image.id,txt.id],image.id,txt.id,false,true),[image.id])
  assert.throws(()=>selectCreative(rows,[],image.id,'missing'))
})
test('Prism multi-layer transaction · content addressed images, independent masks/parameters/text',()=>{
  const {image,txt,rows}=source()
  const result=duplicateCreative(rows,[txt.id,image.id])
  const [copied,text]=result.layers.slice(-2)
  assert.equal(copied.imageKey,image.imageKey)
  assert.equal(copied.imageDataUrl,undefined)
  assert.notEqual(copied.id,image.id)
  assert.notEqual(copied.mask,image.mask)
  assert.notEqual(copied.effects[0].id,image.effects[0].id)
  assert.notEqual(copied.effects[0].params,image.effects[0].params)
  assert.equal(copied.effects[0].params.exposure,1)
  assert.notEqual(text.text,txt.text)
  assert.equal(rows.length,3)
  assert.deepEqual(removeCreative(result.layers,result.ids).layers,rows)
})
test('Prism layer mutations · locked or base cut rejected, limits transactional',()=>{
  const {base,image,txt,rows}=source()
  assert.throws(()=>removeCreative(rows,[base.id]))
  assert.throws(()=>duplicateCreative(rows,[base.id]))
  assert.throws(()=>removeCreative([{...image,locked:true},txt],[image.id]))
  const reordered=moveCreative(rows,[image.id],1,0)
  assert.deepEqual(reordered,[image,base,txt])
  assert.deepEqual(moveCreative(reordered,[base.id],1,0),rows)
  assert.throws(()=>moveCreative([{...base,locked:true},image],[base.id],0,1))
  assert.throws(()=>spliceCreative(rows,[txt.id],Array.from({length:30},()=>createTextLayer())))
  assert.throws(()=>spliceCreative(rows,[txt.id],[image]))
  assert.equal(rows.length,3)
})
test('Prism transform · group positions, masks and copied metadata follow the same matrix',()=>{
  const {base,image,txt,rows}=source()
  image.x=.25;txt.x=.75
  const out=transformCreative(rows,[image.id,txt.id],1200,600,0,0,1,90)
  assert.equal(out[0],base)
  assert.ok(Math.abs(out[1].x-.5)<1e-6)
  assert.ok(Math.abs(out[1].y)<1e-6)
  assert.ok(Math.abs(out[2].y-1)<1e-6)
  assert.equal(out[1].rotation,90)
  assert.notDeepEqual(out[1].mask.path[0].points,image.mask.path[0].points)
  assert.equal(image.x,.25)
  assert.throws(()=>transformCreative(rows,[base.id],1200,600,1,2))
})
test('Prism layer format · round-trip raster, recipe, pressure samples, refuse malformed references',()=>{
  const {image}=source()
  image.paintSession={baseKey:'B'.repeat(64),strokes:[{id:'id',tool:'pen',size:9,points:[[.1,.3,.8]],opacity:1}]}
  const [loaded]=sanitizeCreativeLayers(JSON.parse(JSON.stringify([image])))
  assert.equal(loaded.imageKey,image.imageKey)
  assert.deepEqual(loaded.paintSession,image.paintSession)
  assert.deepEqual(loaded.mask,image.mask)
  assert.throws(()=>sanitizeCreativeLayers([{...image,imageKey:'../../invalid'}]))
  assert.throws(()=>sanitizeCreativeLayers([{...image,mask:{...image.mask,opacity:101}}]))
  assert.throws(()=>sanitizeCreativeLayers([{...image,paintSession:{baseKey:'bad',strokes:[]}}]))
  const legacy=createImageOverlayLayer('old','data:image/png;base64,AA==')
  assert.equal(sanitizeCreativeLayers([legacy])[0].imageDataUrl,legacy.imageDataUrl)
})
test('Shared image pool · concurrent reads deduplicated and held active objects survive eviction',async()=>{
  const before=globalThis.Image
  globalThis.Image=class {naturalWidth=2048;naturalHeight=2048;async decode(){}}
  try{
    let read=0
    const src=async()=>{read++;return 'data:image/png;base64,AA=='}
    const key='0'.repeat(64),release=holdImages([key])
    const [a,b]=await Promise.all([decodeImageKey(key,src),decodeImageKey(key,src)])
    assert.equal(a,b);assert.equal(read,1)
    for(let i=1;i<=8;i++)await decodeImageKey(String(i).repeat(64),src)
    assert.equal(imageByKey(key),a)
    assert.equal(imageByKey('1'.repeat(64)),undefined)
    assert.equal(validImageKey('x'.repeat(64)),false)
    release()
  }finally{if(before)globalThis.Image=before;else delete globalThis.Image}
})

test('moving a group over the original keeps intra-group order; removal never loses the original',()=>{
  const {base,image,txt,rows}=source()
  const moved=moveCreative(rows,[image.id,txt.id],1,0)
  assert.deepEqual(moved,[image,txt,base])
  assert.deepEqual(removeCreative(moved,[image.id,txt.id]).layers,[base])
  assert.throws(()=>removeCreative(moved,[base.id]))
})
