import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resizeCard,angle,position,point,reorder,nib,ribbons,simplify,intersects,change} from '../src/utils/bookArt.ts'
import {loadShelf,newBook} from '../src/utils/notebookBookshelfModel.ts'

const s={id:'a',source:{assetId:3},pageIndex:0,width:.4,x:.3,y:.5,rotation:12,zIndex:0,frameStyle:'none'}
const pen={id:'b',pageIndex:0,tool:'pen',opacity:1,color:'1',size:8,points:[[.1,.2,.15],[.5,.2,.9],[.9,.2,.1]]}
test('sticker drag, clipping, scale, continuous angle, snap and reset',()=>{
  assert.deepEqual(position(s,.6,.8,.25),{...s,x:.6,y:.8,width:.25})
  const a=position(s,-1,3,2)
  assert.ok(a.x>0&&a.y<1&&a.width<=1)
  assert.deepEqual([angle(271),angle(-22,true),angle(57,true),angle(360)],[-89,-15,60,0])
})
test('eight card grips keep the opposite anchor fixed even after rotation',()=>{
  for(const rotation of [0,38,90,-130])for(const side of ['n','s','e','w','nw','ne','sw','se']){
    const card={...s,rotation,x:.5,y:.5}
    const rad=rotation*Math.PI/180
    const x=side.includes('w')?-200:side.includes('e')?200:0
    const y=side.includes('n')?-140:side.includes('s')?140:0
    const dx=x*Math.cos(rad)-y*Math.sin(rad),dy=x*Math.sin(rad)+y*Math.cos(rad)
    const next=resizeCard(card,side,200,140,500,650,dx*.2,dy*.2)
    assert.ok(Math.abs(next.width-.48)<1e-6)
    assert.ok(Math.abs((next.x-.5)*500-dx*.1)<1e-6)
    assert.ok(Math.abs((next.y-.5)*650-dy*.1)<1e-6)
  }
})
test('reordering, frames, captions and pressure survive shelf reload',()=>{
  const items=[s,{...s,id:'c',zIndex:1}]
  const moved=reorder(items,'a',true)
  assert.equal(moved[1].id,'a')
  assert.equal(reorder(moved,'a',false)[0].id,'a')
  const book=newBook('手帐')
  book.artwork=[{pageId:'p',pageIndex:0,anchor:{id:'',offset:0},stickers:moved.map((x,i)=>({...x,caption:'笔记',frameStyle:i?'polaroid':'tape'})),strokes:[pen]}]
  assert.deepEqual(loadShelf(JSON.parse(JSON.stringify({version:1,books:[book]}))).books[0],book)
})
test('pressure peaks survive simplification even on a straight line',()=>{
  assert.deepEqual(point(-1,.456789,2),[0,.4568,1])
  assert.equal(simplify([[0,0,.5],[.5,.5,.5],[1,1,.5]],500,700).length,2)
  assert.deepEqual(simplify(pen.points,500,700),pen.points)
  const density=ribbons({...pen,tool:'pencil'}).map(x=>x.opacity)
  assert.ok(Math.max(...density)-Math.min(...density)>.35)
  assert.ok(nib(pen,.9)>nib(pen,.15)*2)
  assert.notEqual(ribbons(pen)[0].d,ribbons({...pen,points:pen.points.map(([x,y])=>[x,y,.2])})[0].d)
  assert.match(ribbons(pen)[0].d,/Q.*Z/)
  assert.ok(ribbons({...pen,tool:'pencil',points:[[0,0,.1],[1,1,.2]]})[0].opacity<ribbons({...pen,tool:'pencil',points:[[0,0,.85],[1,1,.95]]})[0].opacity)
})
test('segment erasure, page-local history, clear and bounded retention',()=>{
  assert.ok(intersects(pen,[.25,.2,1],600,700))
  assert.ok(!intersects(pen,[.25,.4,1],600,700))
  const h={past:[],future:[]}
  const empty=change(h,[pen],[])
  assert.deepEqual(JSON.parse(JSON.stringify(empty)),[])
  assert.deepEqual(change(h,empty,'undo'),[pen])
  assert.deepEqual(change(h,[pen],'redo'),[])
  for(let i=0;i<70;i++)change(h,[],[pen])
  assert.equal(h.past.length,60)
})
