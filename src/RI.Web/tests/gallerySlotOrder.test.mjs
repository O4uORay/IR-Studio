import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyBentoCommit, clearBentoPositions, computeGalleryLayout, computeMasonryLayout, exchangeSlots,
  moveToFreeSlot, pickMasonryDragTarget, planLiveMasonryDrop, readBentoLayouts, startMasonryDrag,
} from '../src/utils/masonryEngine.ts'
const images=Array.from({length:711},(_,index)=>({
 id:index+1,kind:'image',path:'fixture'+index,name:'A'+((index*23)%711),width:[640,200,224,900,420,380,280][index%7],height:320
}))
const input=(assets,width=1174)=>({assets,stageWidth:width,scale:170,cardSizes:{},mediaDims:{},fillGaps:true})
const pos=(layout,id)=>layout.positionsById.get(String(id))
const geometry=(layout,id)=>{const {x,y,w,h}=pos(layout,id);return [x,y,w,h]}
function exchange(grid,i,j,sizes={}){
 const from=pos(grid,i),to=pos(grid,j),drag=startMasonryDrag(grid,String(i))
 const x=to.x+to.w*.5,y=to.y+to.h*.5
 const hit=pickMasonryDragTarget(drag,x-from.w*.5,y-from.h*.5,x,y,true)
 assert.equal(hit.hitId,String(j))
 const plan=planLiveMasonryDrop(drag,hit.target,hit.pointerRow)
 assert.equal(plan.swapId,String(j));assert.equal(plan.placeholder,to)
 for(const t of plan.ordered)assert.equal(t.box,pos(grid,t.asset.id===i?j:t.asset.id===j?i:t.id))
 return exchangeSlots(grid,String(i),String(j),sizes)
}
for(const [name,sorted] of [
 ['time',images],['name',images.slice().sort((a,b)=>a.name.localeCompare(b.name))],
 ['size',images.slice().sort((a,b)=>a.width-b.width)],['created',images.slice().reverse()],
 ['manual',images.slice(60).concat(images.slice(0,60))]
])test(name+' uses material time packing with the selected input order, including both drawer widths',()=>{
 const layout=computeGalleryLayout(input(sorted))
 const [a,b]=layout.ordered.slice(0,2).map(t=>t.asset.id)
 const plan=exchange(layout,a,b)
 let saved=applyBentoCommit({sizes:{},scopes:{}},'gallery',{exchange:plan,keepSaved:false})
 saved=readBentoLayouts(JSON.parse(JSON.stringify(saved)))
 for(const width of [1174,922,1128,655,922,1174]){
   const expected=computeMasonryLayout({...input(sorted,width),preserveInputOrder:true})
   const after=computeGalleryLayout(input(images,width),saved.manual.gallery)
   for(const {id} of images)assert.deepEqual(geometry(after,id),geometry(expected,id===a?b:id===b?a:id))
 }
})
test('consecutive unequal exchanges keep exact original slots and never override a different scope',()=>{
 const base=computeGalleryLayout(input(images))
 const first=exchange(base,1,2)
 const second=exchange(computeGalleryLayout(input(images),first),1,7)
 const final=computeGalleryLayout(input(images),second)
 for(const {id} of images)assert.deepEqual(geometry(final,id),geometry(base,({1:7,7:2,2:1})[id]??id))
 const other=clearBentoPositions({sizes:{},scopes:{},manual:{a:first,b:second}},'b')
 assert.equal(other.manual.a,first);assert(!other.manual.b)
})
test('filtering, missing files, newly added cards and invalid persisted data never duplicate or revive a hidden ID',()=>{
 const base=computeGalleryLayout(input(images))
 const ex=exchange(base,1,3)
 const filtered=images.filter(a=>a.id%3).concat({...images[0],id:901,path:'new'})
 const revived=computeGalleryLayout(input(filtered),ex)
 assert.deepEqual(new Set(revived.ordered.map(x=>x.asset.id)),new Set(filtered.map(x=>x.id)))
 assert.equal(revived.ordered.length,filtered.length)
 assert.equal(readBentoLayouts({manual:{x:{slots:[1,2],occupants:[1,1]}}}).manual?.x,undefined)
})
test('releasing on origin, even after dwelling, cannot move a neighbour',()=>{
 const layout=computeGalleryLayout(input(images))
 const drag=startMasonryDrag(layout,'1'),box=drag.source
 const hit=pickMasonryDragTarget(drag,box.x,box.y,box.x+10,box.y+10,true)
 assert.equal(hit.hitId,'origin')
 assert.equal(planLiveMasonryDrop(drag,hit.target).ordered,layout.ordered)
})
test('moving to free space after a swap preserves both the permutation and untouched geometry',()=>{
 const base=computeGalleryLayout(input(images))
 const grid=computeGalleryLayout(input(images),exchange(base,1,2))
 const row=Math.ceil(grid.totalHeight/(grid.rowUnit+grid.gap))
 const p=planLiveMasonryDrop(startMasonryDrag(grid,'3'),{col:0,row,key:'free'})
 const saved=moveToFreeSlot(grid,'3',p.placeholder)
 const result=computeGalleryLayout(input(images),saved)
 for(const a of images)assert.deepEqual(pos(result,a.id),a.id===3?p.placeholder:pos(grid,a.id))
})
test('preserve pre-existing manual card dimensions and custom coordinates on slot exchange',()=>{
 const sizes={1:{colSpan:2,rowSpan:6},2:{colSpan:1,rowSpan:4}}
 const args={...input(images),bentoSizes:sizes,cardSizes:{3:{customWidth:168,customHeight:330}},bentoScope:{6:{1:{col:1,row:0},2:{col:3,row:0}}}}
 const grid=computeGalleryLayout(args)
 const updated=computeGalleryLayout(args,exchange(grid,1,3,sizes))
 for(const a of images)assert.deepEqual(pos(updated,a.id),pos(grid,a.id===1?3:a.id===3?1:a.id))
})
