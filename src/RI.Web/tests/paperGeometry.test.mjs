import test from 'node:test'
import assert from 'node:assert/strict'
import {transform} from '../src/utils/paperGeometry.ts'
import {readPieces} from '../src/utils/notebookModel.ts'
const piece={id:'img',kind:'image',source:{key:'ref:0'},ratio:.5,width:200,x:300,y:200}
const near=(a,b)=>assert.ok(Math.abs(a-b)<.0001)
test('all four corners rotate about the same center, shift snaps, pending never resizes',()=>{
 for(const corner of ['ne','se','sw','nw']){
  const x=corner[1]==='w'?-100:100,y=corner[0]==='n'?-50:50
  const g={piece,corner,start:{x:400+x,y:250+y},mode:'rotate'}
  near(transform(g,{x:400-y,y:250+x}).angle,90)
  near(transform(g,{x:400-y+3,y:250+x},true).angle,90)
  assert.equal(transform({...g,mode:'pending'},{x:0,y:0}),piece)
 }
})
test('resizing rotated images keeps the opposite corner stationary',()=>{
 const g={piece:{...piece,angle:90},corner:'se',start:{x:350,y:350},mode:'resize'}
 const p=transform(g,{x:330,y:390})
 near(p.width,240);near(p.x+p.width*.75,450);near(p.y-p.width*.25,150)
 assert.deepEqual(readPieces([p]),[p])
 assert.equal(transform({...g,piece:{...piece,locked:true}},{x:0,y:0}).width,200)
})
