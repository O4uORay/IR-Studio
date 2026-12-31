import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_WALL_EFFECTS as defaults, normalizeWallEffects, parseWallPreset, serializeWallPreset, WALL_RANGES } from '../src/utils/photoWall/effects.ts'
import { DEFAULT_CONFIG } from '../src/utils/photoWall/config.ts'
import { projectVisiblePool, computeFocusStageSize } from '../src/utils/photoWall/projection.ts'

const frame=(patch={},extra={})=>projectVisiblePool({
 viewportWidth:1920,viewportHeight:1080,camX:0,camY:0,config:{...DEFAULT_CONFIG,...patch},
 resolveAsset:()=>({aspectRatio:3/4}),...extra
}).items

test('v6 preset round trips all 14 controls, and saved UI settings normalize identically after reload',()=>{
 const custom={...defaults,wallBlur:true,stageDimStrength:.48,enableHoverTilt:false,magneticSnapEnabled:false,
  orbitAutoReturn:false,maxVisibleCards:84,wallDensity:.62,velocityTiltEnabled:false,hoverTiltMaxDeg:9.5,friction:6.8}
 assert.equal(Object.keys(defaults).length,14)
 assert.deepEqual(parseWallPreset(serializeWallPreset(custom)),{ok:true,value:custom,adjusted:false})
 const saved=JSON.parse(JSON.stringify({wallEffectsV1:custom}))
 assert.deepEqual(normalizeWallEffects(saved.wallEffectsV1),custom)
 assert.deepEqual(normalizeWallEffects({}),defaults)
 assert.equal(defaults.wallBlur,false)
 assert.equal(defaults.maxVisibleCards,56)
})
test('v6 is whitelisted. Invalid payloads leave the saved preset untouched and ranges are bounded',()=>{
 const json=params=>JSON.stringify({schema:'ir-studio.photowall.preset.v6',params})
 for(const raw of ['null','{','{}','[]',json({}),json({wallBlur:1}),json({wallBlur:'yes'}),json({typo:1}),json({friction:NaN}),
   json([]),json({maxVisibleCards:56}).replace('v6','v7'),' '.repeat(65537)])assert.deepEqual(parseWallPreset(raw),{ok:false})
 for(const [key,{min,max}] of Object.entries(WALL_RANGES))for(const [input,want] of [[-300,min],[300,max]]){
  const parsed=parseWallPreset(json({[key]:input,wallpaper:'mock',language:'ja',__proto__:null}))
  assert.ok(parsed.ok&&parsed.adjusted)
  assert.deepEqual(parsed.value,{...defaults,[key]:want})
 }
 assert.equal(parseWallPreset(json({maxVisibleCards:52.8})).value.maxVisibleCards,53)
})
test('live changes alter current pool, lighting, lens and spacing without enlarging the raster',()=>{
 const base=frame()
 assert.equal(base.length,56)
 for(const maxVisibleCards of [36,48,56,72,100]){
  assert.ok(frame({maxVisibleCards}).length<=maxVisibleCards)
  assert.equal(frame({maxVisibleCards},{cameraZoom:.85}).length,maxVisibleCards)
 }
 assert.ok(frame({maxOuterShade:.08}).every(c=>c.shade<=.08))
 assert.notEqual(frame({wallDensity:.4})[0].width,base[0].width)
 assert.notEqual(frame({fisheyeStrength:0})[0].width,base[0].width)
 assert.notEqual(frame({domeCurvature:0})[1].rotateY,base[1].rotateY)
 for(const cameraZoom of [.85,1,1.05,1.27,1.45])for(const fisheyeStrength of [0,.92,1.2]){
  for(const card of frame({fisheyeStrength},{cameraZoom})){
   assert.ok(card.scale<=1 && card.z<=0)
   assert.ok(card.scale*1120/(1120-card.z)<=1)
  }
 }
})
test('the wall preserves normal ratios, bounds extreme frames and never crops the darkroom',()=>{
 for(const ratio of [.1,.43,.5,.9,1.7,2.3,7]){
  const lead=frame({},{resolveAsset:()=>({aspectRatio:ratio})})[0]
  assert.ok(Math.abs(lead.width/lead.height-Math.max(.43,Math.min(ratio,2.3)))<1e-6)
  const focus=computeFocusStageSize(ratio,1920,1080)
  assert.ok(focus.width<=1920*.86 && focus.height<=1080*.8+1e-6)
  assert.ok(Math.abs(focus.width/focus.height-ratio)<1e-6)
 }
})