import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyPrismHandoffToRecipe,
  hasPrismHandoffChanges,
  normalizeHandoffDraft,
  resolveViewerQuickPresets
} from '../src/utils/prismHandoff.ts'
import { originalRecipe } from '../src/utils/imageEditing.ts'
import { BUILTIN_PRESETS, createEffectNode } from '../src/utils/imageEffects.ts'
import { createAdjustmentLayer, createBaseLayer } from '../src/utils/creativeLayers.ts'

test('empty or identity handoff draft is ignored losslessly', () => {
  assert.equal(hasPrismHandoffChanges(undefined), false)
  assert.equal(hasPrismHandoffChanges({ angle: 0, flipX: false, flipY: false }), false)
  assert.equal(
    hasPrismHandoffChanges({
      normalizedCrop: { x: 0, y: 0, width: 1, height: 1 },
      colorBasic: { exposure: 0, contrast: 0, saturation: 0, temperature: 0 }
    }),
    false
  )

  const res = applyPrismHandoffToRecipe(originalRecipe, {}, { naturalWidth: 1600, naturalHeight: 1000 })
  assert.equal(res.applied, false)
  assert.equal(res.recipe, originalRecipe)
})

test('viewer lightweight edits convert losslessly to cropRect, orientation, colorBasic node and preset nodes', () => {
  const draft = {
    angle: 90,
    flipX: true,
    normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 },
    colorBasic: { exposure: 0.65, contrast: 18, saturation: -12, temperature: 24 },
    presetId: 'preset-cinema-teal-amber',
    presetName: '青橙电影感',
    source: 'standalone-viewer'
  }
  assert.equal(hasPrismHandoffChanges(draft), true)

  const res = applyPrismHandoffToRecipe(originalRecipe, draft, {
    naturalWidth: 2000,
    naturalHeight: 1000
  })

  assert.equal(res.applied, true)
  // After 90° rotation (angle = 1 quarter-turn), oriented dimensions are 1000 x 2000
  assert.equal(res.recipe.angle, 1)
  assert.equal(res.recipe.flipX, true)
  assert.equal(res.recipe.flipY, false)
  assert.deepEqual(res.recipe.cropRect, { x: 100, y: 400, width: 500, height: 1000 })

  const effects = res.recipe.effects ?? []
  const preset = BUILTIN_PRESETS.find(p => p.id === 'preset-cinema-teal-amber')
  assert.ok(preset)
  assert.equal(effects.length, 1 + preset.effects.length)
  assert.equal(effects[0].type, 'colorBasic')
  if (effects[0].type === 'colorBasic') {
    assert.equal(effects[0].params.exposure, 0.65)
    assert.equal(effects[0].params.contrast, 18)
    assert.equal(effects[0].params.saturation, -12)
    assert.equal(effects[0].params.temperature, 24)
  }
  assert.equal(res.focusEffectId, effects[0].id)
  assert.deepEqual(res.appliedSummary, ['旋转/翻转', '裁剪', '基础调色', '预设「青橙电影感」'])
})

test('handoff merges safely onto an existing saved project without flattening layers or dropping old effects', () => {
  const existingFilm = createEffectNode('film', { vintage: 30 }, 85)
  const baseLayer = createBaseLayer()
  const adjLayer = createAdjustmentLayer('调整图层 1', [createEffectNode('grain', { amount: 22 }, 100)])
  const savedRecipe = {
    ...originalRecipe,
    angle: 1,
    flipX: true,
    effects: [existingFilm],
    layers: [baseLayer, adjLayer]
  }

  const draft = {
    angle: 1,
    flipX: true,
    colorBasic: { exposure: -0.5, temperature: -15 }
  }

  const res = applyPrismHandoffToRecipe(savedRecipe, draft, {
    naturalWidth: 1200,
    naturalHeight: 800
  })

  assert.equal(res.applied, true)
  assert.equal(res.recipe.angle, 2)
  assert.equal(res.recipe.flipX, false)
  assert.equal(res.recipe.effects?.length, 2)
  assert.equal(res.recipe.effects?.[0].type, 'film')
  assert.equal(res.recipe.effects?.[1].type, 'colorBasic')
  // Multi-layer non-destructive stack stays completely intact
  assert.equal(res.recipe.layers?.length, 2)
  assert.equal(res.recipe.layers?.[1].name, '调整图层 1')
})

test('normalizeHandoffDraft clamps extreme values and resolveViewerQuickPresets prioritizes favorites', () => {
  const normalized = normalizeHandoffDraft({
    angle: 450,
    colorBasic: { exposure: 9.9, contrast: -500, saturation: 250, temperature: 12.6 }
  })
  assert.ok(normalized)
  assert.equal(normalized.angle, 1)
  assert.equal(normalized.colorBasic?.exposure, 4)
  assert.equal(normalized.colorBasic?.contrast, -100)
  assert.equal(normalized.colorBasic?.saturation, 100)
  assert.equal(normalized.colorBasic?.temperature, 13)

  const fallback = resolveViewerQuickPresets([], [])
  assert.equal(fallback.length, 4)
  assert.ok(fallback.every(p => p.id !== 'preset-clean-reset'))

  const favOnly = resolveViewerQuickPresets([], ['preset-cinema-teal-amber'])
  assert.equal(favOnly.length, 1)
  assert.equal(favOnly[0].id, 'preset-cinema-teal-amber')
})

test('original can cover an overlay in both viewer and Prism',()=>{
 const base={id:'layer-base',kind:'base',name:'Base',locked:true,visible:true,opacity:100,blendMode:'source-over'}
 const overlay={...base,kind:'solid',id:'sky',name:'Blue',solidColor:'#2367aa',locked:false}
 const opts={naturalWidth:840,naturalHeight:520}
 const seen=applyPrismHandoffToRecipe(originalRecipe,{layers:[overlay,base]},opts)
 assert.deepEqual(seen.recipe.layers.map(l=>l.id),['sky','layer-base'])
 assert.equal(seen.recipe.layers[1].locked,true)
 const changed=applyPrismHandoffToRecipe(seen.recipe,{layers:[base,overlay]},opts)
 assert.deepEqual(changed.recipe.layers.map(l=>l.id),['layer-base','sky'])
})
