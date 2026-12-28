import test from 'node:test'
import assert from 'node:assert/strict'
import { blends, blendGroups } from '../src/utils/artFill.ts'
import { blendPixels, isPixelBlend, drawPixelBlend } from '../src/utils/artBlend.ts'

const legacy = 'source-over darken multiply color-burn lighten screen color-dodge overlay soft-light hard-light difference exclusion hue saturation color luminosity'.split(' ')
const rgb = 'linear-burn linear-dodge vivid-light linear-light pin-light hard-mix subtract divide'.split(' ')
const matte = 'stencil-alpha stencil-luma silhouette-alpha silhouette-luma'.split(' ')

test('seven localized groups cover 16 original keys and 12 actual extensions exactly once', () => {
  const keys = blendGroups.flatMap(g => g.modes)
  assert.deepEqual(blendGroups.map(g => g.label), ['基础','变暗','变亮','对比','差值','颜色','Alpha 合成'])
  assert.deepEqual([...keys].sort(), [...legacy, ...rgb, ...matte].sort())
  assert.deepEqual(Object.keys(blends).sort(), [...keys].sort())
  assert.equal(new Set(keys.map(k => blends[k])).size, keys.length)
  assert.equal(legacy.some(isPixelBlend), false)
  assert.ok([...rgb, ...matte].every(isPixelBlend))
  assert.ok(!isPixelBlend('constructor') && !isPixelBlend(undefined))
})

function mix(mode, back, front, opacity=1) {
  const dst = Uint8ClampedArray.from(back)
  const src = Uint8ClampedArray.from(front)
  blendPixels(dst, src, mode, opacity)
  assert.deepEqual([...src], front)
  return [...dst]
}

test('eight RGB formulas agree with byte references for colored and neutral pixels', () => {
  const expected = [
    [0,0,145], [100,248,255], [0,120,255], [0,113,255],
    [36,128,225], [0,0,255], [0,8,0], [143,255,170]
  ]
  for (const [i,mode] of rgb.entries()) {
    assert.deepEqual(mix(mode,[36,128,160,255],[64,120,240,255]),[...expected[i],255],mode)
  }
  assert.deepEqual(mix('divide',[0,90,250,255],[0,0,250,255]),[255,255,255,255])
  assert.deepEqual(mix('vivid-light',[255,0,127,255],[0,255,128,255]),[255,0,128,255])
})

test('all 65,536 opaque channel pairs per RGB mode agree with a normalized reference', () => {
  const clamp = x => Math.min(1, Math.max(0,x))
  const reference = {
    'linear-burn': (b,s) => clamp(b+s-1),
    'linear-dodge': (b,s) => clamp(b+s),
    'vivid-light': (b,s) => s<.5
      ? b===1 ? 1 : s===0 ? 0 : clamp(1-(1-b)/(s*2))
      : b===0 ? 0 : s===1 ? 1 : clamp((b*.5)/(1-s)),
    'linear-light': (b,s) => clamp(b+2*s-1),
    'pin-light': (b,s) => Math.max(2*s-1,Math.min(b,2*s)),
    'hard-mix': (b,s) => Math.round(255*b)+Math.round(255*s)>=255 ? 1 : 0,
    subtract: (b,s) => clamp(b-s),
    divide: (b,s) => s ? clamp(b/s) : 1
  }
  for(const [mode,formula] of Object.entries(reference)){
    const back=new Uint8ClampedArray(65536*4), front=new Uint8ClampedArray(back.length)
    for(let i=0;i<65536;i++){
      back[4*i]=i>>8
      front[4*i]=i&255
      back[4*i+3]=front[4*i+3]=255
    }
    blendPixels(back,front,mode,1)
    for(let i=0;i<65536;i++){
      const expected=255*formula((i>>8)/255,(i&255)/255)
      assert.ok(Math.abs(back[4*i]-expected)<.5000001,mode)
    }
  }
})

test('straight RGBA coverage applies layer opacity once and never leaks transparent RGB', () => {
  const dst = [100,80,20,128], src = [60,160,240,128]
  for (const mode of rgb) {
    assert.deepEqual(mix(mode,dst,src,0),dst)
    assert.deepEqual(mix(mode,dst,[60,160,240,0]),dst)
    assert.deepEqual(mix(mode,[100,80,20,0],src,.5),[60,160,240,64])
  }
  // Source-only, overlap and backdrop-only terms have approximate weights 1:1:3.
  assert.deepEqual(mix('linear-dodge', dst, src, .5),[104,128,111,160])
})

test('matte opacity, transparent pixels and luma preserve the underlying color', () => {
  const back = [46,23,149,200]
  for (const mode of matte) {
    assert.deepEqual(mix(mode,back,[255,255,255,255],0),back)
    assert.deepEqual(mix(mode,back,[255,255,255,0]),mode.startsWith('stencil') ? [0,0,0,0] : back)
  }
  assert.deepEqual(mix('stencil-alpha',back,[0,0,0,128],.5),[46,23,149,150])
  assert.deepEqual(mix('silhouette-alpha',back,[0,0,0,128],.5),[46,23,149,150])
  assert.deepEqual(mix('stencil-luma',back,[255,0,0,255]),[46,23,149,43])
  assert.deepEqual(mix('silhouette-luma',back,[255,0,0,255]),[46,23,149,157])
  assert.deepEqual(mix('stencil-luma',back,[127,127,127,128]),[46,23,149,50])
})

test('tile readback offsets sample the original layer, destination writes stay within requested bounds', () => {
  const calls = []
  const context = name => ({
    getImageData(x,y,w,h){ calls.push([name,x,y,w,h]); return {data:new Uint8ClampedArray(w*h*4)} },
    putImageData(image,x,y){ calls.push(['write',x,y,image.data.length]) }
  })
  const dst = context('dst'), src = context('src')
  drawPixelBlend(dst,{getContext:()=>src},'subtract',1,2,7,5,3,90,40)
  assert.deepEqual(calls,[['dst',2,7,5,3],['src',92,47,5,3],['write',2,7,60]])
})
