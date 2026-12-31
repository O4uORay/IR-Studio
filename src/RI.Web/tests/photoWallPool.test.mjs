import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wallSlot, buildWallFrame, reuseCardSlots } from '../src/utils/photoWall/assetPool.ts'
import { DEFAULT_CONFIG } from '../src/utils/photoWall/config.ts'
const frame = (assets,camX=0,camY=0) => buildWallFrame(assets, {}, {w:1440,h:900}, {camX,camY,cameraZoom:1,cameraPitch:0,cameraYaw:0,tiltX:0,tiltY:0}, DEFAULT_CONFIG)
const assets = Array.from({length:22016},(_,i)=>({id:i+1,path:'unit/'+i,width:800,height:600,kind:'image'}))

test('roaming crosses the sample wall boundary and reaches the final item without scanning the library',()=>{
 let reads=0
 const live = new Proxy(assets, {get(a,k){ if(!Number.isNaN(Number(k))) reads++; return a[k] }})
 for (const index of [0,1,359,360,22015]) {
   const {col,row}=wallSlot(index,live.length)
   const items=frame(live,col,row)
   assert.equal(items[0].asset, assets[index])
   assert.equal(new Set(items.map(i=>i.asset.id)).size,56)
   assert.equal(items[0].z,0)
 }
 assert.ok(reads <= 5*56)
})
test('small collections do not duplicate paths and moving the view reuses a bounded slot pool',()=>{
 for(const n of [0,1,2,4,9,30,72,73,99,100,101,189,22016]){
   const data=assets.slice(0,n)
   let slots=[]
   for(const x of [0,1,2,3.7,4,-2,100]){
     const items=frame(data,x), next=reuseCardSlots(slots,items)
     assert.ok(next.length<=Math.min(n,56))
     assert.equal(new Set(next.map(s=>s.asset.path)).size,next.length)
     assert.equal(new Set(next.map(s=>s.poolId)).size,next.length)
     for(const s of next){
       assert.ok(s.poolId>=0&&s.poolId<56)
       const prev=slots.find(p=>p.slotKey===s.slotKey)
       if(prev)assert.equal(prev.poolId,s.poolId)
     }
     if(n<10)assert.equal(next.length,n)
     slots=next
   }
 }
})
