import test from 'node:test'
import assert from 'node:assert/strict'
import { publicAssets, resolveCutPaths } from '../src/utils/cutLibrary.ts'
import { computeMasonryLayout } from '../src/utils/masonryEngine.ts'

const samples = ['camA','camB',undefined,'camB','camA'].map((phoneAlbumKey,i)=>({
  id:i+1,path:'img'+i,kind:'image',hidden:i===4,phoneAlbumKey
}))
const picks=mutedPaths=>publicAssets(samples,{folders:{mutedPaths},privacy:{privateIds:[4]}}).map(a=>a.id)
test('Phone: child choice survives parent hide and restore; hidden and private stay excluded',()=>{
  const muted=['phone:camb']
  assert.deepEqual(picks(muted),[1,3])
  assert.deepEqual(picks([...muted,'phone:*']),[3])
  assert.deepEqual(picks(muted),[1,3])
  assert.deepEqual(picks([]),[1,2,3])
})
const assets=[[1,600,1000],[2,720,1000],[3,1600,900]].map(([id,width,height])=>({id,path:'img'+id,kind:'image',width,height}))
const pack=(extra={})=>computeMasonryLayout({assets,stageWidth:388,scale:180,gap:10,cardSizes:{},mediaDims:{},preserveInputOrder:true,...extra})
test('Gallery: auto card meets the wide card below without shifting assets',()=>{
  const {ordered, gap}=pack({fillGaps:true})
  assert.deepEqual(ordered.map(x=>x.id),['1','2','3'])
  const [a,b,c]=ordered.map(i=>i.box)
  assert.equal(c.colSpan,2)
  assert.equal(a.y+a.h+gap,c.y)
  assert.equal(b.y+b.h+gap,c.y)
})
test('Gallery: explicit height and the final row stay unchanged',()=>{
  const sizes={2:{colSpan:1,rowSpan:4}}
  assert.equal(pack({fillGaps:true,bentoSizes:sizes}).positionsById.get('2').rowSpan,4)
  assert.equal(pack({fillGaps:true,assets:assets.slice(0,2)}).positionsById.get('2').rowSpan,4)
})
test('Phone: stale selections cannot return phone paths after a visibility change',()=>{
  assert.deepEqual(resolveCutPaths(samples,new Set([4]),[1,2,3,4,5],new Set(['phone:*'])),['img2'])
})
test('Gallery: contain mode and custom coordinates stay intact',()=>{
  assert.equal(pack({fillGaps:true,cardFitModes:{2:'contain'}}).positionsById.get('2').rowSpan,4)
  const bentoScope={2:{2:{col:1,row:0}}}
  assert.equal(pack({fillGaps:true,preserveInputOrder:false,bentoScope}).positionsById.get('2').rowSpan,4)
})
