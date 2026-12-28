import test from 'node:test'
import assert from 'node:assert/strict'
import {validSteps,remainingMask} from '../src/utils/refineMatte.ts'
import {emptyMask} from '../src/utils/penPath.ts'
import {validMatte,repairHistory,withRepair} from '../src/utils/personMatte.ts'
const swatch=(show,x)=>({show,radius:.02,opacity:.8,hardness:.91,points:[{x,y:.43,p:1}]})
const original={maskUrl:'data:image/png;base64,iVBORw0KGgoAAAANS',enabled:true,edge:0,softness:0}
const step={after:1,scope:'edits',mode:'smart',protectKeep:true,protectHide:true,preserveSoft:true,strength:52}
const selection={...step,after:2,scope:'selection',region:{x:.25,y:.75,w:.5,h:.25}}
const mask={...emptyMask(),strokes:[swatch(true,.42),swatch(false,.6),swatch(false,.7)],refinements:[step,selection,{...step,after:2}]}
test('portable edge recipe retains the original AI mask and interleaves undo with each brush operation',()=>{
 const saved=JSON.parse(JSON.stringify(withRepair(original,mask)))
 assert.ok(validMatte(saved))
 assert.equal(saved.maskUrl,original.maskUrl)
 const history=repairHistory(saved.repair)
 assert.deepEqual(history.map(m=>[m.strokes.length,m.refinements.length]),[[0,0],[1,0],[1,1],[2,1],[2,2],[2,3]])
 assert(history.every(validSteps))
 assert.deepEqual(remainingMask(mask,{after:2}).strokes,[mask.strokes[2]])
 assert.deepEqual(withRepair(saved,emptyMask()),original)
})
test('no brush strokes required for whole image refinement and no stale inversion',()=>{
 const repair={...emptyMask(),invert:true,refinements:[{...step,after:0,scope:'all'}]}
 assert.ok(validMatte(withRepair(original,repair)))
 assert.equal(repairHistory(repair).length,1)
 assert(remainingMask(repair,{after:0}).invert)
})
test('unknown or invalid refinement parameters never enter a saved mask',()=>{
 for(const refinements of [[null],[{...step,after:9}],[selection,step],[{...step,mode:'eval'}],[{...step,strength:101}],
 [{...selection,region:{x:.5,y:.5,w:.9,h:.1}}],[{...step,scope:'selection'}],[{...step,after:0}],Array(25).fill(step)]){
  const bad={...mask,refinements}
  assert(!validSteps(bad))
  assert(!validMatte({...original,repair:bad}))
  assert.throws(()=>withRepair(original,bad))
 }
})
