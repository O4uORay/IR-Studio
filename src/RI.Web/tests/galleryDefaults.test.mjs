import test from 'node:test'
import assert from 'node:assert/strict'
import { computeMasonryLayout, inferBentoSize, readBentoLayouts } from '../src/utils/masonryEngine.ts'
const item = (id,kind='image',width=900,height=1500) => ({id,path:String(id),kind,width,height})
const run = (assets,extra={}) => computeMasonryLayout({assets,stageWidth:1200,scale:220,cardSizes:{},mediaDims:{},...extra})
const sizes = l => Object.fromEntries(l.ordered.map(({id,box:b})=>[id,[b.colSpan,b.rowSpan]]))
test('per-asset defaults survive prepend, sort, filter and restart',()=>{
  const assets = Array.from({length:120},(_,i)=>[item(i),item(i,'video',1920,1080),item(i,'audio',0,0),item(i,'image',2300,900)][i%4])
  const original = sizes(run(assets))
  for(const batch of [[item(122),...assets],assets.toReversed(),assets.filter(a=>a.id%3),JSON.parse(JSON.stringify(assets))]){
    const current=sizes(run(batch,{preserveInputOrder:true}))
    for(const a of batch) if(original[a.id]) assert.deepEqual(current[a.id],original[a.id])
  }
})
test('portraits vary, panoramas can spread, long art is bounded, audio stays square',()=>{
  const batch=Array.from({length:100},(_,i)=>item(i+1))
  const rows=Object.values(sizes(run(batch))).map(s=>s[1])
  assert.deepEqual([...new Set(rows)].sort(),[4,5,6])
  assert.deepEqual(sizes(run([item(1,'image',500,12000),item(2,'video',1080,1920),item(3,'audio'),item(4,'image',480,480)])),
    {1:[1,8],2:[1,5],3:[1,3],4:[1,3]})
  assert.equal(sizes(run([item(3,'image',2400,800)]))[3][0],2)
})
test('manual square, audio override, legacy size and explicit reset survive storage',()=>{
  const assets=[item(1),item(2,'audio'),item(3),item(4),item(5)]
  const bentoSizes=readBentoLayouts(JSON.parse(JSON.stringify({sizes:{1:{colSpan:1,rowSpan:3},2:{colSpan:2,rowSpan:6},4:null},scopes:{}}))).sizes
  const result=run(assets,{bentoSizes,cardSizes:{3:{customHeight:230},4:{customHeight:230}},slotMap:{5:{span:2}}})
  const s=sizes(result)
  assert.deepEqual(s[1],[1,3]);assert.deepEqual(s[2],[2,6]);assert.deepEqual(s[3],[1,3])
  assert.deepEqual(s[4],sizes(run([item(4)]))[4]);assert.equal(s[5][0],2)
})
test('fallback dimensions and reset preview use the same grid at every zoom',()=>{
  const a=item(7,'video',0,0),dim={w:640,h:1152}
  for(const stageWidth of [240,750,1300]) for(const scale of [130,220,300]){
    const l=run([a],{stageWidth,scale,mediaDims:{7:dim}})
    const b=inferBentoSize(a,scale,null,dim,undefined,l.gap,l)
    assert.deepEqual(sizes(l)[7],[b.colSpan,b.rowSpan]);assert.ok(b.rowSpan>=4)
  }
})
test('automatic landscape media stay square or larger across zoom and captions',()=>{
  for(const kind of ['image','video']) for(const stageWidth of [190,460,870,1400]) for(const scale of [130,220,300]) for(const showCaptions of [true,false]){
    const assets=Array.from({length:100},(_,i)=>item(i+1,kind,1920,1080))
    const l=run(assets,{stageWidth,scale,showCaptions})
    const wide=l.ordered.filter(x=>x.box.colSpan===2).length
    assert.ok(l.ordered.every(x=>x.box.rowSpan>=3 && x.box.colSpan<=l.colCount))
    if(l.colCount===1)assert.equal(wide,0)
    else if(kind==='video')assert.ok(wide>=70 && wide<=80)
    else assert.ok(wide>=35 && wide<=45)
  }
})
test('manual 1x2 survives reload and reset discards both overrides and legacy span',()=>{
  const assets=[item(1,'image',1920,1080),item(2,'video',1920,1080)]
  const small={colSpan:1,rowSpan:2}
  const bentoSizes=readBentoLayouts(JSON.parse(JSON.stringify({sizes:{1:small,2:small},scopes:{}}))).sizes
  const extra={cardSizes:{1:{customHeight:120},2:{customHeight:120}},slotMap:{1:{span:2},2:{span:2}}}
  assert.deepEqual(sizes(run(assets,{...extra,bentoSizes})),{1:[1,2],2:[1,2]})
  assert.deepEqual(sizes(run(assets,{...extra,bentoSizes:{1:null,2:null}})),sizes(run(assets)))
})
test('wide media fallback and panorama retain deterministic sizing',()=>{
  for(const kind of ['image','video']){
    const batch=Array.from({length:100},(_,i)=>item(i+1,kind,0,0))
    const mediaDims=Object.fromEntries(batch.map(a=>[a.id,{w:2400,h:800}]))
    const initial=sizes(run(batch,{mediaDims}))
    assert.deepEqual(sizes(run(batch.toReversed(),{mediaDims,preserveInputOrder:true})),initial)
    assert.ok(Object.values(initial).every(([c,r])=>r>=3))
    assert.ok(Object.values(initial).filter(([c])=>c===2).length>=(kind==='video'?70:44))
  }
})
