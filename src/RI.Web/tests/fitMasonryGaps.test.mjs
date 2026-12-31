import test from 'node:test'
import assert from 'node:assert/strict'
import {computeGalleryLayout,measureUtilizableHoles,toCardBox} from '../src/utils/masonryEngine.ts'
const mix=[[863,1200],[2048,1484],[1000,1000],[1920,1060],[2048,1260],[520,890],[636,928],[702,1053],[1233,1845],[800,600],[1848,932],[802,2160],[1480,1420],[780,780],[840,1200]]
function batch(seed,count) {
  let v=seed
  return Array.from({length:count},(_,i)=>{
    v=(Math.imul(v,1664525)+1013904223)>>>0
    const [width,height]=mix[(v>>>16)%mix.length]
    return {id:i+1,path:'sample/'+i,width,height,kind:'image'}
  })
}
function validate(layout) {
  const bottoms=new Int32Array(layout.colCount)
  let prev=-1
  for(const {asset,box} of layout.ordered) {
    assert.ok(box.row>=prev)
    prev=box.row
    assert.equal(layout.positions.get(asset.path),box)
    assert.equal(layout.positionsById.get(String(asset.id)),box)
    assert.deepEqual(toCardBox(box,layout),box)
    for(let lane=box.col;lane<box.col+box.colSpan;lane++){
      assert.ok(box.row>=bottoms[lane], 'overlapping cards')
      bottoms[lane]=box.row+box.rowSpan
    }
  }
}
const args=(assets,stageWidth)=>({assets,stageWidth,scale:170,cardSizes:{},mediaDims:{},fillGaps:true})
test('mixed proportions compact at five and six columns and after returning from the wall',()=>{
 for(const seed of [1,3,5,15,21,27,31]){
  const images=batch(seed,332)
  const build=width=>computeGalleryLayout(args(images,width))
  const before=build(1176)
  for(const width of [1176,924,936,1130,872]){
    const layout=build(width)
    validate(layout)
    assert.equal(measureUtilizableHoles(layout,1).totalHoleCells,0)
  }
  assert.deepEqual(build(1176).positions,before.positions)
 }
})
test('unaltered custom sizes, contain mode, video and manual coordinates survive a width change',()=>{
 const assets=batch(1,332)
 const bentoSizes={105:{colSpan:1,rowSpan:5},214:{colSpan:1,rowSpan:7}}
 const input={...args(assets,1176),bentoSizes,cardFitModes:{114:'contain'}}
 assets[99].kind='video'
 const orig=computeGalleryLayout({...input,fillGaps:false})
 const next=computeGalleryLayout(input)
 validate(next)
 for(const id of [105,114,214,100]){
  const pos=layout=>layout.positionsById.get(String(id))
  assert.equal(pos(next).rowSpan,pos(orig).rowSpan)
 }
 const fixed={...input,bentoScope:{6:{105:{col:0,row:0},214:{col:1,row:0}}}}
 const pins=computeGalleryLayout(fixed)
 for(const id of [105,214])assert.equal(pins.positionsById.get(String(id)).row,0)
 assert.equal(bentoSizes[105].rowSpan,5)
})
test('a five-digit library stays disjoint with captions enabled',()=>{
 const items=batch(57,12000)
 const layout=computeGalleryLayout({...args(items,1140),showCaptions:true})
 assert.equal(layout.positions.size,items.length)
 validate(layout)
})
