import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createWallFrames} from '../src/components/canvas/photoWall/wallFrames.ts'
import {createPlaybackClock} from '../src/utils/photoWall/playbackClock.ts'
import {wallLookahead,buildWallFrame} from '../src/utils/photoWall/assetPool.ts'
import {DEFAULT_CONFIG} from '../src/utils/photoWall/config.ts'

const frame=(src,size=8)=>({src,image:{naturalWidth:size,naturalHeight:size,isConnected:false}})
test('a frame can only be handed to the same versioned source and cannot be borrowed twice',()=>{
 const bank=createWallFrames(()=>()=>{})
 const f=frame('photo?v=1')
 bank.release(f.src,f)
 bank.borrow('photo?v=2',x=>assert.equal(x,null))
 bank.borrow(f.src,x=>assert.equal(x,f))
 bank.borrow(f.src,x=>assert.equal(x,null))
})
test('reversing an in-flight request invalidates its callback and never steals the next image',()=>{
 const started=[], cancelled=[]
 const bank=createWallFrames((key,done)=>{started.push(done);return ()=>cancelled.push(key)})
 bank.prepare(['a'])
 bank.prepare(['b'])
 bank.prepare(['a'])
 let shown
 const cancel=bank.borrow('a',f=>{shown=f})
 started[0](frame('old'))
 assert.equal(shown,undefined)
 const fresh=frame('a')
 started[2](fresh)
 assert.equal(shown,fresh)
 cancel()
 assert.deepEqual(cancelled,['a','b'])
})
test('warming, return-cache pixels and lifetime are bounded separately',()=>{
 let loads=0, cancels=0
 const bank=createWallFrames(()=>{loads++;return ()=>{cancels++}},3,128)
 bank.prepare(Array.from({length:400},(_,i)=>String(i)))
 assert.equal(loads,8)
 for(const src of ['a','b','c'])bank.release(src,frame(src))
 bank.borrow('a',x=>assert.equal(x,null))
 bank.borrow('b',x=>assert.equal(x.src,'b'))
 bank.release('huge',frame('huge',16))
 bank.borrow('huge',x=>assert.equal(x,null))
 bank.clear()
 assert.equal(cancels,loads)
 bank.borrow('c',x=>assert.equal(x,null))
})
test('lookahead never predicts active items, duplicate assets or video decoders',()=>{
 const assets=Array.from({length:22016},(_,i)=>({id:i,path:String(i),kind:i%5===0?'video':'image',extension:'.jpg',thumbUrl:'mock:'+i}))
 const pool=buildWallFrame(assets,{},{w:1440,h:900},{camX:0,camY:0,cameraZoom:1},DEFAULT_CONFIG)
 const active=new Set(pool.map(n=>n.asset.id))
 const direction=sign=>wallLookahead(pool,assets,sign*6,0)
 const next=direction(1)
 assert.ok(next.length>0&&next.length<=32)
 assert.equal(new Set(next).size,next.length)
 assert.ok(next.every(a=>!active.has(a.id)&&a.kind==='image'))
 assert.notDeepEqual(direction(-1),next)
})
test('time updates only reach active subscribers; unchanged time and invalid samples do nothing',()=>{
 const time=createPlaybackClock()
 let n=0
 const off=time.subscribe(()=>n++)
 time.set(1);time.set(1);time.set(NaN)
 assert.equal(time.get(),1)
 off();time.set(2)
 assert.equal(n,1)
})
test('a released frame with a revoked source is never presented as ready',()=>{
 const bank=createWallFrames(()=>()=>{})
 const f=frame('discarded')
 bank.release(f.src,f)
 f.image.naturalWidth=0
 bank.borrow(f.src,x=>assert.equal(x,null))
})
