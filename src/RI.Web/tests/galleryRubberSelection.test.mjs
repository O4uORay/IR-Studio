import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { computeGalleryLayout, exchangeSlots } from '../src/utils/masonryEngine.ts'

const hook = registerHooks({
  resolve(name, context, next) {
    return next(name === './colorAndMedia' ? './colorAndMedia.ts' : name, context)
  }
})
const { createGalleryRubberSelection, indexViewportItems, firstViewportItem } =
  await import('../src/utils/galleryScrollRail.ts')
hook.deregister()

const entry = (path, x, y, w = 50, h = 60) => ({ asset: { path }, box: { x, y, w, h } })
const fixture = ordered => ({ ordered, positions: new Map(ordered.map(({asset, box}) => [asset.path, box])) })
const origin = {left: 0, top: 0}
const selector = layout => createGalleryRubberSelection({ layout, index: indexViewportItems(layout.ordered) })

test('spatial lookup handles unsorted previews, equal rows and tall cards without mutating the input', () => {
  const cards = Object.freeze([entry('right', 60, 100), entry('tall', 0, 0, 50, 230), entry('left', 0, 100)])
  const index = indexViewportItems(cards)
  assert.deepEqual(index.items.map(x => x.asset.path), ['tall','left','right'])
  assert.deepEqual(index.bottoms, [230,230,230])
  assert.equal(firstViewportItem(index.bottoms, 230), 3)
  assert.equal(index.byPath.get('right'), cards[0])
  assert.deepEqual([...selector(fixture(cards))({left: 0, top: 130, width: 110, height: 30}, origin)],
    ['right','tall','left'])
})

test('touching the edge counts, including fractional stage offsets, tall cards and zero-area bands', () => {
  const select = selector(fixture([entry('tall', 0, 0, 20, 120),entry('edge', 20, 120, 10, 10)]))
  const stage = {left: 10.75, top: -32.25}
  const point = {left: 30.75, top: 87.75, width: 0, height: 0}
  assert.deepEqual([...select(point, stage)], ['tall','edge'])
  assert.deepEqual([...select({...point, top: 87.751}, stage)], ['edge'])
  assert.deepEqual([...select({...point, left: 30.749}, stage)], ['tall'])
  assert.deepEqual([...selector(fixture([]))(point, stage)], [])
})

test('duplicate paths follow the same last-box and first-key rules as the layout map', () => {
  const select = selector(fixture([entry('a',0,0), entry('b',60,100), entry('a',0,100)]))
  assert.deepEqual([...select({left:0,top:0,width:200,height:90},origin)], [])
  assert.deepEqual([...select({left:0,top:100,width:200,height:60},origin)], ['a','b'])
})

test('normal and exchanged masonry selection preserve exact paths and primary item across scrolling', () => {
  const options = {
    assets: Array.from({length:1000},(_,id)=>({ id:id+1, path:'example-'+id, kind:'image',
      width:[163,254,767,980,310][id%5], height:320 })),
    scale:175, stageWidth:1195, fillGaps:true, mediaDims:{}, cardSizes:{}
  }
  const base = computeGalleryLayout(options)
  const exchanged = computeGalleryLayout(options, exchangeSlots(base, '2', '12', {}))
  for (const layout of [base, exchanged]) {
    const select = selector(layout)
    for (let i=0; i<150; i++) {
      const stage = { left: 36.25, top: 22.875 - Math.round(layout.totalHeight*i/150) }
      const rect = { left: (i*113)%678, top: (i*31)%250, width: (i*97)%780, height: (i*59)%790 }
      const expected = []
      for (const [path, box] of layout.positions) {
        const left = stage.left + box.x, top = stage.top + box.y
        if (left+box.w >= rect.left && left <= rect.left+rect.width &&
            top+box.h >= rect.top && top <= rect.top+rect.height) expected.push(path)
      }
      assert.deepEqual([...select(rect, stage)], expected)
    }
  }
})

test('selection reuses the viewport index and never scans all card boxes per pointer event', () => {
  const layout = fixture(Array.from({length:10000},(_,i)=>entry(String(i),0,i*100)))
  const index = indexViewportItems(layout.ordered)
  let reads = 0
  const items = new Proxy(index.items, {get(array, key){
    if(typeof key === 'string' && /^\d+$/.test(key)) reads++
    return array[key]
  }})
  const select = createGalleryRubberSelection({layout, index:{...index, items}})
  for(let i=0;i<100;i++){
    const hits=select({left:0,top:500000+i/4,width:40,height:300}, origin)
    assert.equal(hits.size,4)
  }
  assert.ok(reads <= 600, String(reads))
})
