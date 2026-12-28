import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults,restoreInk,toHex,hsv,stabilizer,brushStroke,recent} from '../src/utils/brushEngine.ts'
import {ribbons} from '../src/utils/bookArt.ts'

test('ink preferences isolate pens, bound invalid input, retain 8 unique recent colors',()=>{
  const cfg=restoreInk({pressure:999,pen:{color:'#C3Ab12',smooth:65,size:600},marker:{color:'bad'},mini:[-1,4]})
  assert.deepEqual(cfg.mini,[0,1])
  assert.equal(cfg.pressure,100)
  assert.equal(cfg.pen.size,64)
  assert.equal(cfg.marker.smooth,35)
  assert.equal(cfg.marker.color,defaults.marker.color)
  assert.equal(recent(['a','b','c','d','e','f','g','h'],'i').length,8)
  assert.deepEqual(recent(['b','a'],'a'),['a','b'])
  for(const c of ['#000000','#FFFFFF','#AA143B','#8819CA','#806653'])assert.equal(toHex(...hsv(c)),c)
})
const run=(points,cfg=defaults)=>{
  const pen=stabilizer(cfg,'pen',1000,800)
  points.forEach((p,i)=>pen.push(p,i*8,true))
  return pen
}
test('jitter reduction with preserved corner and endpoint, raw mode bypass',()=>{
  const noisy=Array.from({length:200},(_,i)=>[.1+i*.002,.5+(i%2?1:-1)*.0015,.5])
  const rms=a=>Math.sqrt(a.reduce((v,p)=>v+(p[1]-.5)**2,0)/a.length)
  const path=run(noisy)
  assert.ok(rms(path.points)<rms(noisy)*.55)
  const heavy=run(noisy,{...defaults,pen:{...defaults.pen,smooth:75}})
  assert.ok(rms(heavy.points)<rms(path.points))
  assert.deepEqual(path.finish().at(-1),noisy.at(-1))
  assert.deepEqual(run(noisy,{...defaults,pen:{...defaults.pen,smooth:0}}).points[2],[.104,.4985,.5])
  const corner=run([[.1,.1,.2],[.11,.1,.2],[.12,.1,.2],[.12,.11,.2],[.12,.12,.2]])
  assert.ok(corner.finish().some(([x,y])=>x===.12&&y===.1))
})
test('pressure damping and per-stroke curves leave previous geometry untouched',()=>{
  const raw=[[.1,.1,.1],[.11,.11,.9],[.12,.12,.1]]
  const path=run(raw)
  assert.ok(path.points[1][2]<.9&&path.points[1][2]>.4)
  const a={...brushStroke('1',0,'pen',defaults),points:raw}
  assert.notDeepEqual(ribbons({...a,curve:'soft'}),ribbons({...a,curve:'hard'}))
  assert.deepEqual(ribbons(a),ribbons({...a,curve:undefined}))
})
test('long strokes remain compact with valid contours',()=>{
  const input=Array.from({length:4000},(_,i)=>[i/4000,.5+.08*Math.sin(i/70),.5+.25*Math.sin(i/100)])
  const path=run(input).finish()
  assert.ok(path.length<1000)
  assert.doesNotMatch(ribbons({...brushStroke('1',0,'pen',defaults),points:path})[0].d,/NaN|Infinity/)
})
