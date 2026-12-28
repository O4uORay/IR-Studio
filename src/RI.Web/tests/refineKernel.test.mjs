import assert from 'node:assert/strict'
import {test} from 'node:test'
import {refineEdges} from '../src/utils/refineKernel.ts'

const defaults={mode:'smart',strength:100,scope:'all',protectKeep:true,protectHide:true,preserveSoft:true}
function scene(width=96,height=56,paint=(x,y)=>[x<48?20:240,x<45?255:0]){
  const n=width*height
  const rgba=new Uint8ClampedArray(n*4),alpha=new Uint8ClampedArray(n)
  const marks=new Uint8ClampedArray(n),selection=new Uint8ClampedArray(n)
  for(let i=0;i<n;i++){
    const [value,a,mark=0,select=0,source=255]=paint(i%width,Math.floor(i/width))
    const [r,g,b]=Array.isArray(value)?value:[value,value,value]
    rgba.set([r,g,b,source],i*4)
    alpha[i]=a;marks[i]=mark;selection[i]=select
  }
  const at=(x,y=height>>1)=>y*width+x
  return {rgba,alpha,marks,selection,at,run:(params={})=>refineEdges(
    width,height,rgba,alpha,marks,selection,{...defaults,...params}
  )}
}
test('smart aligns an undercut and an overcut using source colours without flattening the interior',()=>{
  for(const split of [45,51]){
    const f=scene(96,56,x=>[x<48?20:240,x<split?255:0])
    const {alpha,rgb,changed}=f.run()
    assert.ok(changed>0)
    assert.ok(alpha[f.at(47)]>175)
    assert.ok(alpha[f.at(48)]<75)
    assert.equal(alpha[f.at(20)],255)
    assert.equal(alpha[f.at(81)],0)
    assert.equal(rgb[f.at(20)*4],20)
  }
})
test('edit radius, explicit selection and hard keep/erase constrain both colour and coverage',()=>{
  const f=scene(96,88,(x,y)=>[x<48?20:240,x<45?255:0,x===46&&y===44?2:0,y<=15])
  const local=f.run({scope:'edits'})
  assert.equal(local.alpha[f.at(46)],0)
  assert.ok(local.alpha[f.at(47)]>120)
  assert.ok(f.run({scope:'edits',protectHide:false}).alpha[f.at(46)]>120)
  const area=f.run({scope:'selection'})
  assert.ok(area.alpha[f.at(46,8)]>120)
  for(let i=0;i<f.alpha.length;i++){
    const row=Math.floor(i/96)
    for(const r of [row>15?area:null,Math.abs(row-44)>=15?local:null]){
      if(!r)continue
      assert.equal(r.alpha[i],f.alpha[i])
      assert.deepEqual(r.rgb.subarray(i*4,i*4+4),f.rgba.subarray(i*4,i*4+4))
    }
  }
  const added=scene(96,56,x=>[x<48?20:240,x<51?255:0,x===50?1:0])
  const protectedEdge=added.run()
  assert.equal(protectedEdge.alpha[added.at(50)],255)
  assert.equal(protectedEdge.rgb[4*added.at(50)],240)
  assert.ok(added.run({protectKeep:false}).alpha[added.at(50)]<75)
})
test('defringe removes white and coloured spill in straight RGB, unchanged mask',()=>{
  for(const background of [[252,252,252],[35,230,175]]){
    const fg=[35,34,29],mix=fg.map((c,i)=>(c+background[i])/2)
    const f=scene(96,56,x=>x<48?[fg,255]:x===48?[mix,128]:[background,0])
    const result=f.run({mode:'defringe'})
    assert.deepEqual(result.alpha,f.alpha)
    assert.ok(result.changed>0)
    const j=f.at(48)*4
    for(let k=0;k<3;k++)assert.ok(Math.abs(result.rgb[j+k]-fg[k])<10)
    assert.equal(result.rgb[j+3],255)
  }
})
test('clean removes similar-colour isolated residue without growing the matte or erasing contrasting fragments',()=>{
  const f=scene(96,56,(x,y)=>[x===67&&y===28?20:240,(x===30||x===67)&&y===28?255:0])
  const r=f.run({mode:'clean'})
  assert.equal(r.alpha[f.at(30)],0)
  assert.equal(r.alpha[f.at(67)],255)
  assert.deepEqual(r.rgb,f.rgba)
  assert.ok(r.alpha.every((value,i)=>value<=f.alpha[i]))
})
test('hair recovers fine high-contrast strands and retains partial mask values',()=>{
  const f=scene(96,56,x=>[x<45||x===49?30:232,x<45?255:x===47?128:0])
  const hair=f.run({mode:'hair'})
  assert.ok(hair.alpha[f.at(49)]>130)
  assert.ok(hair.alpha[f.at(49)]>f.run().alpha[f.at(49)])
  assert.ok(hair.alpha[f.at(47)]>f.run({mode:'hair',preserveSoft:false}).alpha[f.at(47)])
  assert.ok(hair.alpha[f.at(48)]<40)
})
test('strength is continuous, zero is an exact no-op, and inputs are immutable',()=>{
  const f=scene(),before=structuredClone([f.rgba,f.alpha,f.selection,f.marks])
  const zero=f.run({strength:0}),half=f.run({strength:50}),full=f.run()
  assert.equal(zero.changed,0)
  assert.deepEqual(zero.alpha,f.alpha)
  assert.deepEqual(zero.rgb,f.rgba)
  assert.equal(f.run({scope:'edits'}).changed,0)
  assert.equal(f.run({scope:'selection'}).changed,0)
  assert.ok(Math.abs(half.alpha[f.at(46)]*2-full.alpha[f.at(46)])<=1)
  assert.deepEqual([f.rgba,f.alpha,f.selection,f.marks],before)
})
test('source holes and unrelated colours are not painted over; invalid arrays fail safely',()=>{
  const f=scene(96,56,x=>[x===47?[60,250,10]:x<48?20:240,x<45?255:0,0,1,x===46?0:255])
  const result=f.run()
  assert.equal(result.alpha[f.at(46)],0)
  assert.equal(result.rgb[f.at(46)*4+3],0)
  assert.ok(result.alpha[f.at(47)]<50)
  assert.equal(scene(1,1).run().changed,0)
  assert.throws(()=>refineEdges(6,2,f.rgba,f.alpha,f.marks,undefined,defaults))
  assert.throws(()=>f.run({strength:NaN}))
})
test('16 pixel halo matches whole-frame coverage and colour at every tile seam',()=>{
  const width=93,height=81
  const paint=(x,y)=>{
    const base=40+18*Math.sin(y*.2),a=Math.round(Math.min(255,Math.max(0,128+(base+3-x)*65)))
    return [x<base?20:220,a,(y===38||y===57)&&Math.abs(x-base)<7?1:0]
  }
  for(const mode of ['smart','hair','clean','defringe']){
    const opts={mode,scope:'edits'},whole=scene(width,height,paint).run(opts)
    assert.ok(whole.changed>0)
    for(let y=0;y<height;y+=23)for(let x=0;x<width;x+=27){
      const x0=Math.max(0,x-16),y0=Math.max(0,y-16)
      const w=Math.min(width,x+27+16)-x0,h=Math.min(height,y+23+16)-y0
      const tile=scene(w,h,(i,j)=>paint(x0+i,y0+j)).run(opts)
      for(let v=y;v<Math.min(height,y+23);v++)for(let u=x;u<Math.min(width,x+27);u++){
        const p=(v-y0)*w+u-x0,q=v*width+u
        assert.equal(tile.alpha[p],whole.alpha[q])
        for(let c=0;c<4;c++)assert.equal(tile.rgb[p*4+c],whole.rgb[q*4+c])
      }
    }
  }
})
test('a clean silhouette and flat or translucent interiors stay as-is',()=>{
  for(const pattern of [
    x=>[x<48?20:240,x<48?255:0],
    x=>[x<48?20:240,255],
    x=>[x<48?20:240,103],
    x=>[128,x<48?255:0]
  ]){
    const f=scene(96,56,pattern),r=f.run()
    assert.deepEqual(r.alpha,f.alpha)
    assert.deepEqual(r.rgb,f.rgba)
    assert.equal(r.changed,0)
  }
})
test('soft protection limits corrections along a brush fringe without locking its boundary',()=>{
  const f=scene(96,56,x=>[x<48?20:240,x<45?255:0,x===47?4:0])
  const full=f.run({protectHide:false}),partial=f.run()
  const k=f.at(47)
  assert.ok(partial.alpha[k]>0)
  assert.ok(Math.abs(4*partial.alpha[k]-full.alpha[k])<3)
})


test('hair reduces confirmed backdrop gaps without stripping actual dark lines or transparent fabric',()=>{
 const f=scene(96,56,x=>[x===42||x===47?20:245,x<40?255:x<49?140:0,0,1,x===45?160:255])
 const bg={w:8,h:5,rgba:new Uint8ClampedArray(8*5*4).fill(245),x:0,y:0}
 const run=back=>refineEdges(96,56,f.rgba,f.alpha,f.marks,f.selection,{...defaults,mode:'hair',strength:50},back)
 const old=run(undefined),now=run(bg)
 assert.ok(now.alpha[f.at(43)]<old.alpha[f.at(43)])
 assert.equal(now.alpha[f.at(42)],old.alpha[f.at(42)])
 assert.equal(now.alpha[f.at(45)],old.alpha[f.at(45)])
})
