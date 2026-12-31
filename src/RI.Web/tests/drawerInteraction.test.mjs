import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { DRAWER_TRAVEL_MS, DRAWER_TRAVEL_EASE, drawerCardOffset, drawerShortcut, drawerTargetWidth, intersectsDrawerViewport } from '../src/utils/drawerInteraction.ts'

test('drawer reflow uses workspace width and destination drawer footprints', () => {
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
  const styles = readFileSync(new URL('../src/styles/canvas-studio.css', import.meta.url), 'utf8')
  const leftWidth = Number(tokens.match(/--size-sidebar:\s*(\d+)px/)[1])
  const rightWidth = Number(tokens.match(/--size-inspector:\s*(\d+)px/)[1])
  assert.deepEqual([leftWidth, rightWidth], [196, 256])
  assert.equal(DRAWER_TRAVEL_MS, 240)
  assert.match(styles, new RegExp('--drawer-travel-duration:\\s*' + DRAWER_TRAVEL_MS + 'ms'))
  const metrics = { workspaceWidth: 1280, leftWidth, rightWidth, horizontalInset: 48 }
  assert.equal(drawerTargetWidth({ ...metrics, leftOpen: true, rightDocked: true }), 780)
  assert.equal(drawerTargetWidth({ ...metrics, leftOpen: false, rightDocked: true }), 976)
  assert.equal(drawerTargetWidth({ ...metrics, leftOpen: true, rightDocked: false }), 1036)
  assert.equal(drawerTargetWidth({ ...metrics, leftOpen: false, rightDocked: false }), 1232)
  assert.equal(drawerTargetWidth({ ...metrics, workspaceWidth: 100, leftOpen: true, rightDocked: true }), 1)
})

test('drawer animation translates only cards intersecting the starting viewport', () => {
  const view = { left: 196, top: 50, right: 1024, bottom: 700 }
  const first = { left: 230, top: 110, right: 430, bottom: 300 }
  const last = { left: 35, top: 80, right: 325, bottom: 285 }
  assert.equal(intersectsDrawerViewport(first, view), true)
  assert.equal(intersectsDrawerViewport({ ...first, top: 750, bottom: 940 }, view), false)
  assert.equal(intersectsDrawerViewport({ ...first, left: 0, right: 196 }, view), false)
  assert.deepEqual(drawerCardOffset(first, last), { x: 195, y: 30 })
  const css = readFileSync(new URL('../src/styles/canvas-studio.css', import.meta.url), 'utf8')
  assert.ok(css.includes('--drawer-travel-ease: ' + DRAWER_TRAVEL_EASE))
  for (const selector of ['.cs-drawer-shell', '.cs-masonry-stage.ready .cs-gallery-card']) {
    const rule = css.split(selector + ' {').at(-1).split('}')[0]
    assert.doesNotMatch(rule, /transition[^;]*\b(width|height|left|top)\b/)
  }
})

test('plain bracket keys toggle their drawer and ignore modifiers, repeats and IME', () => {
  assert.equal(drawerShortcut({ key: '[', target: null }), 'left')
  assert.equal(drawerShortcut({ key: ']', target: null }), 'right')
  assert.equal(drawerShortcut({ key: 'a', target: null }), null)
  for (const flag of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'isComposing', 'repeat']) {
    assert.equal(drawerShortcut({ key: ']', target: null, [flag]: true }), null, flag)
  }
})

test('both bracket keys are ignored inside form controls and editable regions', () => {
  const targets = [
    ...['input', 'textarea', 'select'].map(tag => ({ closest: selector => selector.split(', ').includes(tag) ? {} : null })),
    { isContentEditable: true, closest: () => null },
    ...['', 'true', 'plaintext-only'].map(value => ({
      closest: selector => selector === '[contenteditable]' ? { getAttribute: () => value } : null
    }))
  ]
  for (const target of targets) {
    for (const key of ['[', ']']) assert.equal(drawerShortcut({ key, target }), null)
  }
})

import { createMasonryLayoutCache, drawerWarmWidths, computeGalleryLayout as packGallery } from '../src/utils/masonryEngine.ts'

test('four rounded drawer widths share a bounded, version-scoped LRU', () => {
  const built = []
  const cache = createMasonryLayoutCache(width => {
    built.push(width)
    return { width }
  })
  const widths = [1232, 1036, 976, 780]
  for (const width of widths) cache.warm(width)
  for (const width of [1232.1, 976, 780, 1036, 1232]) assert.ok(cache.get(width))
  assert.deepEqual(built, widths)
  cache.warm(1330)
  assert.equal(cache.get(976), undefined)
  assert.equal(cache.get(1232).width, 1232)
  assert.equal(createMasonryLayoutCache(width => ({ width })).get(1232), undefined)
})

test('large galleries preheat just the inspector; visited sidebar widths remain usable',()=>{
  const widths=[1380,1174,1128,922]
  for(let i=0;i<4;i++) {
    assert.deepEqual(drawerWarmWidths(widths,i,22581),[widths[i^2]])
    assert.equal(drawerWarmWidths(widths,i,512).length,3)
  }
})
test('zoom caches only equivalent full geometry for each width, including manual layouts',()=>{
  const assets=Array.from({length:90},(_,i)=>({id:i+1,path:'asset'+i,kind:i%7?'image':'video',width:300+i*30,height:640}))
  for (const stageWidth of [1174,922,1380,1128]) {
    for(const showCaptions of [false,true]){
      const pack=(width,scale)=>packGallery({assets,stageWidth:width,scale,showCaptions,fillGaps:true,
          cardSizes:{5:{customHeight:360}},bentoSizes:{1:{rowSpan:3,colSpan:2}},mediaDims:{},cardFitModes:{}},
          {slots:[1,2,3],occupants:[3,2,1]})
      let calls=0
      const cache=createMasonryLayoutCache((w,z)=>{calls++;return pack(w,z)})
      for(let scale=150;scale<=270;scale+=10){
        const current=cache.warm(stageWidth,scale)
        assert.deepEqual(current.ordered,pack(stageWidth,scale).ordered)
      }
      assert.ok(calls<=5)
      assert.equal(cache.get(stageWidth,150),undefined)
      assert.equal(cache.get(stageWidth+1,270),undefined)
    }
  }
})
