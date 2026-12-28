import {test} from 'node:test'
import assert from 'node:assert/strict'
import {cubic,insertKnot,closestT,translateKnot,validLayerMask,emptyMask,validPenPath} from '../src/utils/penPath.ts'
import {parseProject,serialize} from '../src/components/canvas/cut/project.ts'
import {CutSession,insertClip,editClip,editSequence,activeSequence} from '../src/components/canvas/cut/session.ts'
import {replaceMask} from '../src/components/canvas/cut/geometry.ts'
const c={closed:true,points:[
 {x:.1,y:.2,b:{x:.05,y:.57}},
 {x:.9,y:.1,a:{x:.76,y:.75}},
 {x:.61,y:.95,b:{x:.5,y:1.1}}
]}
test('Pen · insert a node anywhere including on closing segment without changing the contour',()=>{
 for(const i of [0,1,2]){
  const a=c.points[i],b=c.points[(i+1)%3],t=.643,location=cubic(a,b,t)
  assert.ok(Math.abs(closestT(a,b,location,16/9)-t)<.0001)
  const points=insertKnot(c,i,t).points
  for(let n=0;n<=80;n++){
   const u=n/80,v=cubic(a,b,u)
   const r=u<=t?cubic(points[i],points[i+1],u/t):cubic(points[i+1],points[(i+2)%4],(u-t)/(1-t))
   assert.ok(Math.hypot(r.x-v.x,r.y-v.y)<1e-9)
  }
 }
 assert.equal(c.points.length,3)
})
test('Pen · translation preserves handle offsets, only closed finite contours and pressure strokes load',()=>{
 const moved=translateKnot(c.points[0],{x:.4,y:-.25})
 assert.ok(Math.abs(moved.b.y-.32)<1e-8)
 assert.ok(validPenPath([c,c]))
 assert.equal(validPenPath([{...c,closed:false}]),false)
 assert.equal(validPenPath([{...c,points:c.points.slice(0,2)}]),false)
 assert.equal(validPenPath([{...c,points:[...c.points,{x:Infinity,y:.3}]}]),false)
 const m={...emptyMask(),path:[c],strokes:[{show:false,radius:.01,hardness:.8,opacity:.4,points:[{x:0,y:0,p:.75}]}]}
 assert.ok(validLayerMask(m))
 m.strokes[0].points[0].p=2
 assert.equal(validLayerMask(m),false)
})
test('Pen · path mask, work area and markers survive save and batch undo; invalid updates roll back',()=>{
 const session=new CutSession()
 const previous=session.apply(insertClip('solid',0,0))
 const id=activeSequence(previous).clips[0].id
 const mask={kind:'path',path:[c],enabled:true,invert:false,x:0,y:0,width:1920,height:1080,feather:5,radius:0,opacity:100,rotation:0}
 const current=session.apply([editClip(id,x=>replaceMask(x,mask)),editSequence(s=>({...s,workArea:{start:1,end:3},markers:[{id:'one',name:'副歌',time:3}]}))])
 const restored=activeSequence(parseProject(serialize(current)))
 assert.deepEqual(restored.clips[0].mask,{...mask,origin:{
   x:0,y:0,width:1920,height:1080,feather:5,radius:0,opacity:100,rotation:0
 }})
 assert.equal(mask.origin,undefined,'recording reset defaults must not mutate the input')
 assert.equal(restored.markers[0].time,3)
 assert.equal(restored.workArea.end,3)
 assert.throws(()=>session.apply(editSequence(s=>({...s,workArea:{start:2,end:1}}))))
 assert.throws(()=>session.apply(editSequence(s=>({...s,markers:[...s.markers,...s.markers]}))))
 assert.equal(session.read(),current)
 session.undo()
 assert.equal(session.read(),previous)
})
