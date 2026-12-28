import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultPen,makeMark,pointsInCanvas,validMark,hitMark,snapEnd,extendFrame,validExtent,blankExtent} from '../src/creative/marks.ts'
import {validShape} from '../src/creative/shapeMask.ts'
import {grow,caption,band,arrange,spaceCollage} from '../src/creative/boardModel.ts'
import {createBaseLayer,createImageOverlayLayer,sanitizeCreativeLayers} from '../src/utils/creativeLayers.ts'
import {transformCreative} from '../src/utils/creativeOps.ts'
import {decodeImageKey} from '../src/utils/creativeImages.ts'
import {emptyMask,validLayerMask} from '../src/utils/penPath.ts'
import {createEffectNode} from '../src/utils/imageEffects.ts'
import {normalizeHandoffDraft,applyPrismHandoffToRecipe} from '../src/utils/prismHandoff.ts'
import {revise} from '../src/creative/useBoardHistory.ts'
const a={x:.25,y:.25},b={x:.75,y:.75}
const mark=(k='arrow')=>makeMark('test','Test',k,[a,b],defaultPen)
const approx=(x,y)=>assert.ok(Math.abs(x-y)<1e-6, x+' != '+y)
test('annotations stay in proportion on a non-square canvas',()=>{
  const layer=mark()
  assert.deepEqual(pointsInCanvas(layer,1600,800),[a,b])
  const [start,end]=pointsInCanvas({...layer,rotation:90},1600,800)
  approx(start.x,.625);approx(start.y,0);approx(end.x,.375);approx(end.y,1)
  const snapped=snapEnd({x:0,y:0},{x:.3,y:.1},2,true)
  approx(snapped.x*2,snapped.y)
  const angle=snapEnd({x:0,y:0},{x:.2,y:.31},2,false)
  approx(angle.x*2,angle.y)
})
test('ellipses and rotated boxes use local coordinates for hit testing',()=>{
  assert.equal(hitMark({x:.29,y:.29},mark('ellipse'),1000,1000),false)
  const rotated={...mark('rect'),rotation:45}
  assert.equal(hitMark({x:.75,y:.50},rotated,1000,1000),true)
  assert.equal(hitMark({x:.68,y:.73},rotated,1000,1000),false)
  assert.equal(hitMark({x:.5,y:.4},mark(),1000,1000),false)
})
test('invalid annotations, masks and duplicate layer ids never replace good data',()=>{
  const item=mark('ink')
  assert.ok(validMark(item.mark))
  assert.ok(!validMark({...item.mark,color:'currentColor'}))
  assert.ok(!validMark({...item.mark,points:Array(4097).fill(a)}))
  assert.ok(!validMark({...item.mark,points:[b,{x:1,y:NaN}]}))
  assert.ok(!validMark({...item.mark,number:1.2}))
  assert.throws(()=>sanitizeCreativeLayers([item,item]))
  assert.throws(()=>sanitizeCreativeLayers([{...item,mark:{...item.mark,points:[b]}}]))
  assert.throws(()=>sanitizeCreativeLayers([{...item,frame:blankExtent}]))
  assert.equal(validExtent({...blankExtent,left:-.01}),false)
  assert.equal(validExtent({...blankExtent,gap:9}),false)
  assert.equal(validShape({kind:'ellipse',width:.2,height:.6,x:.6,y:.3,radius:.3,rotation:Infinity}),false)
})
test('geometry masks follow the same pixel transform as their layer',()=>{
  const mask={...emptyMask(),shape:{kind:'roundRect',width:.2,height:.6,x:.6,y:.3,radius:.3,rotation:90}}
  const l={...mark(),mask}
  const [transformed]=transformCreative([l],[l.id],200,100,10,5,1.5,90)
  const next=transformed.mask.shape
  approx(next.x,.7);approx(next.y,.85);approx(next.width,.3);approx(next.height,.9)
  assert.ok(validLayerMask(transformed.mask))
  assert.deepEqual([l.mask.shape.x,l.mask.shape.y],[.6,.3])
})
test('extending a meme below the original preserves annotation positions in pixels',()=>{
  const layers=[createBaseLayer(),mark()]
  const next=band(layers,'bottom',1200,800,'Test')
  const size=extendFrame(next[0].frame,1200,800)
  assert.equal(size.height,992)
  const after=pointsInCanvas(next[1],size.width,size.height)
  approx(after[0].y*size.height,a.y*800)
  approx(after[1].x*size.width,b.x*1200)
  const reset=grow(next,blankExtent,size.width,size.height)
  approx(reset[1].y,layers[1].y)
  assert.equal(next.at(-1).text.content,'Test')
  assert.ok(next.at(-1).y>800/size.height)
})
test('collage applies identical spacing and rounding to the first and remaining photos',async()=>{
  const previous=globalThis.Image
  globalThis.Image=class {naturalWidth=320;naturalHeight=200;async decode(){}}
  try{
    const key='A'.repeat(64)
    await decodeImageKey(key,async()=>'data:image/png;base64,test')
    const image={...createImageOverlayLayer('Image',''),imageKey:key}
    const layers=arrange([createBaseLayer()],[image],'row',640,400,.1,.2)
    assert.equal(layers[0].frame.gap,.1)
    assert.equal(layers[0].frame.round,.2)
    approx(layers[1].mask.shape.width,.45)
    assert.equal(layers[1].mask.shape.radius,.2)
    const rounded=spaceCollage(layers,.2,.45)
    assert.equal(rounded[0].frame.gap,.2)
    approx(rounded[1].mask.shape.width,.4)
    assert.equal(rounded[1].mask.shape.radius,.45)
    assert.equal(rounded[1].x,layers[1].x)
    const manual={...layers[1],mask:{...layers[1].mask,shape:{...layers[1].mask.shape,cell:false}}}
    assert.equal(spaceCollage([layers[0],manual],.2,.45)[1],manual)
    assert.ok(validLayerMask(layers[1].mask))
    assert.throws(()=>arrange(layers,Array(5).fill(image),'row',640,400,.1,.2))
  }finally{if(previous)globalThis.Image=previous;else delete globalThis.Image}
})
test('Prism handoff retains existing layers, keeps edits editable and limits the stack',()=>{
  const original={angle:0,effects:[],layers:[createBaseLayer(),caption('old')]}
  const draft={layers:[createBaseLayer(),mark(),caption('new')],colorBasic:{tint:17,highlights:53,brightness:4}}
  const size={naturalWidth:2000,naturalHeight:1600}
  const {recipe}=applyPrismHandoffToRecipe(original,draft,size)
  assert.equal(recipe.layers.length,4);assert.equal(original.layers.length,2)
  assert.equal(recipe.layers[2].mark.type,'arrow')
  assert.equal(recipe.effects.at(-1).params.tint,17)
  assert.equal(applyPrismHandoffToRecipe(recipe,draft,size).recipe.layers.length,4)
  const many=[createBaseLayer(),...Array.from({length:31},(_,n)=>caption(String(n)))]
  assert.throws(()=>applyPrismHandoffToRecipe({...original,layers:many},draft,size))
  assert.equal(many.length,32)
})
test('pointer drags, undo, redo and slider edits coalesce without retaining unbounded history',()=>{
  const first={layers:[createBaseLayer()]}
  let h={past:[],present:first,future:[],at:0}
  const second={layers:[...first.layers,mark()]}
  h=revise(h,{name:'draft',doc:second,at:1})
  assert.equal(h.past.length,0)
  h=revise(h,{name:'finish',at:2})
  assert.equal(h.present,second)
  h=revise(h,{name:'undo',at:3})
  assert.equal(h.present,first)
  h=revise(h,{name:'redo',at:4})
  for(let i=0;i<80;i++)h=revise(h,{name:'edit',doc:{...second},group:'slider',at:10+i})
  assert.equal(h.past.length,2)
  for(let i=0;i<80;i++)h=revise(h,{name:'edit',doc:{...second},at:100+i})
  assert.equal(h.past.length,50)
})

test('reading the same preset leaves draft identity stable but a new Prism insert gets fresh ids',()=>{
  const draft={presetEffects:[createEffectNode('colorBasic',{exposure:.7})]}
  const copy=normalizeHandoffDraft(draft)
  assert.deepEqual(normalizeHandoffDraft(draft),copy)
  const {recipe}=applyPrismHandoffToRecipe({angle:0},copy,{naturalWidth:300,naturalHeight:200})
  assert.notEqual(recipe.effects[0].id,draft.presetEffects[0].id)
  assert.equal(recipe.effects[0].params.exposure,.7)
})


test('a slider gesture is one undoable edit, a second gesture starts a separate step',()=>{
 const base={exposure:0}
 let h={past:[],present:base,future:[],at:0}
 for(let i=1;i<=14;i++)h=revise(h,{name:'edit',doc:{exposure:i/20},group:'exposure1',at:i*32})
 assert.equal(h.past.length,1)
 h=revise(h,{name:'edit',doc:{exposure:-0.2},group:'exposure2',at:520})
 assert.equal(h.past.length,2)
 h=revise(h,{name:'undo',at:540})
 assert.equal(h.present.exposure,0.7)
 h=revise(h,{name:'undo',at:560})
 assert.deepEqual(h.present,base)
 assert.equal(revise(h,{name:'redo',at:580}).present.exposure,0.7)
})

test('canvas keeps exact signed pixel margins, transparent padding and a valid minimum size',()=>{
 const frame={...blankExtent,canvas:true,transparent:true,left:-.25,right:.05,top:.125,bottom:.125}
 assert.ok(validExtent(frame))
 assert.deepEqual(extendFrame(frame,1600,800),{x:-400,y:100,width:1280,height:1000})
 assert.ok(!validExtent({...frame,right:-.75}))
 assert.ok(!validExtent({...frame,transparent:'false'}))
 assert.ok(!validExtent({...frame,left:Infinity}))
})
