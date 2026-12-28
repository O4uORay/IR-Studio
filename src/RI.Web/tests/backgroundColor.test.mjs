import test from 'node:test'
import assert from 'node:assert/strict'
import { changeBackground, savedBackground } from '../src/utils/backgroundSettings.ts'
import { hexToHsl, hslToHex, wheelPoint } from '../src/utils/wheelColor.ts'

const initial={mode:'custom',customName:'花.jpg',customUrl:'https://ir-media.local/asset?path=fixture',
  customPath:'D:/albums/花.jpg',customMediaType:'image',posX:22,posY:76,zoom:147,blur:8,overlay:38,
  scrollParallax:true,adaptiveAccent:false,panelOpacity:78,panelBlur:15,presetId:'warm-linen'}
for (const media of ['image','video']) test('background retains '+media+' through alternate modes and restart',()=>{
  const src={...initial,customMediaType:media}
  let next=changeBackground(src,{mode:'preset'})
  next=changeBackground(next,{zoom:171,posX:35,posY:1,blur:5,overlay:24})
  next=changeBackground(next,{mode:'solid',solidLight:'#00AA00'})
  next=changeBackground(next,{mode:'default'})
  const restored=changeBackground(JSON.parse(JSON.stringify(savedBackground(next))),{mode:'custom'})
  for(const key of Object.keys(src))assert.equal(restored[key],src[key],key)
  assert.equal(changeBackground(restored,{mode:'preset'}).zoom,171)
  assert.equal(restored.solidLight,'#00AA00')
})
test('explicit clear survives the host shallow merge and does not delete a local file',()=>{
  const cleared=changeBackground(initial,{mode:'default',customUrl:undefined})
  const merged={...initial,...JSON.parse(JSON.stringify(savedBackground(cleared)))}
  for(const key of ['customName','customPath','customUrl','customMediaType','localFrame'])assert.equal(merged[key],null)
  assert.equal(initial.customName,'花.jpg')
})
test('replace while a preset is active resets the local framing',()=>{
  const bg=changeBackground(initial,{mode:'preset'})
  const next=changeBackground(bg,{mode:'custom',customUrl:'data:image/png;base64,AA==',customName:'new.png',customPath:undefined})
  assert.deepEqual([next.posX,next.posY,next.zoom],[50,50,100])
  assert.equal(savedBackground(next).customPath,null)
})
test('color conversion is reversible and polar inputs clamp to the disc',()=>{
  for(let v=0;v<=0xffffff;v+=7919){
    const text='#'+v.toString(16).padStart(6,'0').toUpperCase()
    assert.equal(hslToHex(hexToHsl(text)),text)
  }
  assert.equal(hslToHex(wheelPoint(2,0,[0,0,.5])),'#FF0000')
  assert.equal(hslToHex(wheelPoint(0,0,[0,0,.5])),'#808080')
  assert.equal(hslToHex([0,1,0]),'#000000')
  assert.equal(hslToHex([0,1,1]),'#FFFFFF')
})
