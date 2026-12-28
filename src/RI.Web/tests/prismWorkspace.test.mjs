import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createDefaultHsl, hslReference, HSL_BANDS} from '../src/utils/imageEffects.ts'
import {tr, acceptHostLanguage, notebookCategoryLabel} from '../src/utils/uiLanguage.ts'

test('Prism reference honors hue offset, gain, midtone curves and reset', () => {
  const p = createDefaultHsl()
  const original = hslReference(p,'red')
  assert.deepEqual([original.hue, original.sat, original.lum],[0,50,50])
  p.red.hue = 100
  assert.equal(hslReference(p,'red').hue,32)
  p.red.saturation = 60
  assert.equal(hslReference(p,'red').sat,80)
  p.red.saturation = 100
  assert.equal(hslReference(p,'red').sat,100)
  p.red.saturation = -50
  assert.equal(hslReference(p,'red').sat,25)
  p.satSat = [0,0,0,-20,0,0,0]
  p.lumaSat = [0,0,0,50,0,0,0]
  assert.ok(Math.abs(hslReference(p,'red').sat-30)<1e-7)
  p.red.hue = -100
  assert.equal(hslReference(p,'red').hue,328)
  assert.deepEqual(hslReference(createDefaultHsl(),'red'),original)
})
test('HSL band centers and adjacent falloff match filter weights',()=>{
  const p=createDefaultHsl()
  for(const band of HSL_BANDS) assert.equal(hslReference(p,band.key).hue,band.centerDeg)
  p.orange.hue = 100
  const offset = 16*(1+Math.cos(Math.PI*32/360/.14))
  assert.ok(Math.abs(hslReference(p,'red').hue-offset)<1e-6)
  assert.equal(hslReference(p,'blue').hue,228)
})
test('Only built-in labels change language. Interpolated file names remain opaque.',()=>{
  globalThis.document={documentElement:{lang:'zh-CN'}}
  try {
    acceptHostLanguage('en')
    assert.equal(tr('已复制 {}','画册'), 'Copied 画册')
    assert.equal(tr('已复制 {}','画册{}$1.jpg'),'Copied 画册{}$1.jpg')
    assert.equal(notebookCategoryLabel({id:'custom',name:'随手记'}),'随手记')
    assert.equal(notebookCategoryLabel({id:'cat-quick-notes',name:'随手记'}),'Quick notes')
    assert.equal(notebookCategoryLabel({id:'cat-quick-notes',name:'画册'}),'画册')
    acceptHostLanguage('zh')
    assert.equal(tr('已复制 {}','画册'),'已复制 画册')
  } finally { delete globalThis.document }
})