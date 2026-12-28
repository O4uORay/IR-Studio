import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCubeLut3D, evaluateCubeLut, parseCubeLut } from '../src/utils/cubeLut.ts'
import {
  applyNeutralZoneDamping,
  BUILTIN_PRESETS,
  cloneEffectNode,
  createEffectNode,
  hslValueToRadius,
  isPresetCompatibleWithSketchbook,
  maxInscribedRectForStraighten,
  sanitizeCropRect,
  validEffectNode
} from '../src/utils/imageEffects.ts'
import { runCpuEffectChain } from '../src/utils/imageCpuPipeline.ts'
import { imageEditGeometry, originalRecipe, recipesMatch } from '../src/utils/imageEditing.ts'
import {
  cloneCreativeLayer,
  createAdjustmentLayer,
  createBaseLayer,
  createSolidLayer,
  createTextLayer,
  sanitizeCreativeLayers
} from '../src/utils/creativeLayers.ts'
import {
  formatSrtTime,
  getActiveSubtitles,
  mergeSubtitleCues,
  parseSrt,
  serializeSrt,
  splitSubtitleCue
} from '../src/utils/srtSubtitles.ts'

test('3D .cube LUT parses, validates, and performs true non-separable trilinear interpolation', () => {
  // Cross-channel 3D LUT (impossible to represent with per-channel 1D LUTs!):
  // output R depends on input G & B, output G depends on R, output B depends on R*G
  const cubeText = buildCubeLut3D('CrossChannel3D', 5, (r, g, b) => [
    Math.min(1, 0.5 * r + 0.5 * g),
    Math.min(1, 0.2 * r + 0.8 * b),
    Math.min(1, r * g)
  ])
  const parsed = parseCubeLut(cubeText)
  assert.equal(parsed.kind, '3d')
  assert.equal(parsed.size, 5)
  assert.equal(parsed.title, 'CrossChannel3D')
  assert.equal(parsed.data.length, 5 * 5 * 5 * 3)

  // Evaluate at midpoint (0.5, 0.25, 0.75) -> exact match to trilinear cross-channel transform
  const [r, g, b] = evaluateCubeLut(parsed, 0.5, 0.25, 0.75)
  assert.ok(Math.abs(r - 0.375) < 0.015, `expected r~0.375 got ${r}`)
  assert.ok(Math.abs(g - 0.70) < 0.015, `expected g~0.70 got ${g}`)
  assert.ok(Math.abs(b - 0.125) < 0.02, `expected b~0.125 got ${b}`)

  // Reject malformed .cube files
  assert.throws(() => parseCubeLut(''))
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 3\n0 0 0\n'))
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 99\n0 0 0'))
  assert.throws(() => parseCubeLut('LUT_1D_SIZE 2\nDOMAIN_MIN 1 0 0\nDOMAIN_MAX 0 1 1\n0 0 0\n1 1 1'))
})

test('exact pixel cropRect preserves precision after rotation and stays compatible with legacy % crop', () => {
  // Legacy % crop still exact
  const legacy = { ...originalRecipe, angle: 1, left: 10, right: 10, top: 20, bottom: 20 }
  const gLegacy = imageEditGeometry(legacy, 1000, 500) // oriented: 500 x 1000
  assert.deepEqual({ x: gLegacy.x, y: gLegacy.y, w: gLegacy.width, h: gLegacy.height }, { x: 50, y: 200, w: 400, h: 600 })

  // V3 pixel cropRect overrides legacy % without rounding back to %
  const px = { ...originalRecipe, angle: 1, cropRect: { x: 37, y: 113, width: 241, height: 389 } }
  const gPx = imageEditGeometry(px, 1000, 500)
  assert.deepEqual({ x: gPx.x, y: gPx.y, w: gPx.width, h: gPx.height }, { x: 37, y: 113, w: 241, h: 389 })

  // Clamping extreme / invalid rects
  assert.equal(sanitizeCropRect({ x: 0, y: 0, width: 500, height: 1000 }, 500, 1000), undefined)
  const clamped = sanitizeCropRect({ x: -20, y: 950, width: 9999, height: 9999 }, 500, 1000)
  assert.deepEqual(clamped, { x: 0, y: 950, width: 500, height: 50 })

  // Straighten inscribed rectangle shrinks cleanly and stays inside bounds
  const ins = maxInscribedRectForStraighten(1200, 800, 15)
  assert.ok(ins.x > 0 && ins.y > 0 && ins.width < 1200 && ins.height < 800)
  assert.ok(ins.x + ins.width <= 1200 && ins.y + ins.height <= 800)
})

test('all 12 non-destructive effects modify pixels, honor strength/enabled/order, and strictly protect transparent alpha', () => {
  const w = 24, h = 24
  const src = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      // Leftmost column is fully transparent (alpha=0) to verify alpha protection!
      src[i] = Math.round((x / (w - 1)) * 220 + 20)
      src[i + 1] = Math.round((y / (h - 1)) * 200 + 30)
      src[i + 2] = Math.round(((x + y) / (w + h - 2)) * 210 + 25)
      src[i + 3] = x === 0 ? 0 : (x === 1 ? 128 : 255)
    }
  }

  const lutText = buildCubeLut3D('WarmBoost', 5, (r, g, b) => [Math.min(1, r * 1.15), g, Math.max(0, b * 0.85)])
  const lutRegistry = new Map([['lut-warm-1', parseCubeLut(lutText)]])

  const nodes = [
    createEffectNode('colorBasic', { exposure: 0.6, contrast: 20, temperature: 25, vibrance: 30 }),
    createEffectNode('colorWheels', { shadows: { x: -0.4, y: 0.2, luma: -10 }, highlights: { x: 0.4, y: -0.2, luma: 12 } }),
    createEffectNode('hsl', { red: { hue: 30, saturation: 40, luminance: 10 }, blue: { hue: -25, saturation: -30, luminance: -10 } }),
    (() => { const n = createEffectNode('toneCurve'); n.params.grade.levels[0] = [10, 1.3, 240, 0, 255]; return n })(),
    createEffectNode('detail', { clarity: 40, texture: 30, sharpenAmount: 50 }),
    createEffectNode('lut', { lutId: 'lut-warm-1', lutName: 'WarmBoost' }),
    createEffectNode('blur', { mode: 'tiltShift', radius: 6 }),
    createEffectNode('lens', { vignetteAmount: -50, distortion: 15 }),
    createEffectNode('optics', { diffusionAmount: 45, glowAmount: 45, glowThreshold: 50 }),
    createEffectNode('gradient', { exposure: -1.2, colorAmount: 65, colorX: 0.5, colorY: -0.3 }),
    createEffectNode('film', { profile: 'irWarmNegative', halationAmount: 45, halationThreshold: 60 }),
    createEffectNode('grain', { seed: 4242, amount: 50, size: 1.2, redAmount: 80, greenAmount: 60, blueAmount: 100 })
  ]

  for (const node of nodes) {
    assert.ok(validEffectNode(node), `validEffectNode failed for ${node.type}`)
    const outFull = runCpuEffectChain(src, w, h, [node], lutRegistry)
    const outOff = runCpuEffectChain(src, w, h, [{ ...node, enabled: false }], lutRegistry)
    const outHalf = runCpuEffectChain(src, w, h, [{ ...node, strength: 50 }], lutRegistry)

    // Disabled node must be exact identity
    assert.deepEqual(outOff, src, `disabled ${node.type} must not alter pixels`)

    // Active node must measurably alter opaque pixels
    let diffSum = 0
    for (let y = 0; y < h; y++) {
      for (let x = 2; x < w; x++) {
        const i = (y * w + x) * 4
        diffSum += Math.abs(outFull[i] - src[i]) + Math.abs(outFull[i + 1] - src[i + 1]) + Math.abs(outFull[i + 2] - src[i + 2])
      }
    }
    assert.ok(diffSum > 100, `effect ${node.type} produced no visible pixel change (diffSum=${diffSum})`)

    // Strength 50% must differ from 100% (except distortion which scales continuously too)
    let halfDiff = 0
    for (let i = 0; i < src.length; i += 4) {
      halfDiff += Math.abs(outFull[i] - outHalf[i]) + Math.abs(outFull[i + 1] - outHalf[i + 1]) + Math.abs(outFull[i + 2] - outHalf[i + 2])
    }
    assert.ok(halfDiff > 10, `effect ${node.type} strength=50 did not scale output`)

    // Transparent pixels (x=0) must remain alpha=0 (except radial lens distortion which remaps coordinates)
    if (node.type !== 'lens') {
      for (let y = 0; y < h; y++) {
        const i = (y * w) * 4
        assert.equal(outFull[i + 3], 0, `${node.type} corrupted transparent alpha at row ${y}`)
        assert.equal(outFull[i], src[i], `${node.type} mutated transparent RGB at row ${y}`)
      }
    }
  }

  // Deterministic grain seed produces bit-identical output across repeated runs
  const gNode = createEffectNode('grain', { seed: 7777, amount: 45 })
  const run1 = runCpuEffectChain(src, w, h, [gNode])
  const run2 = runCpuEffectChain(src, w, h, [gNode])
  assert.deepEqual(run1, run2, 'deterministic grain seed must produce identical output')

  // Order matters in non-destructive chain (e.g., Film B&W before vs after Gradient tint)
  const bw = createEffectNode('film', { profile: 'irHighContrastBw' })
  const grad = createEffectNode('gradient', { colorX: 0.8, colorY: 0, colorAmount: 80, blendMode: 'normal' })
  const orderAB = runCpuEffectChain(src, w, h, [bw, grad])
  const orderBA = runCpuEffectChain(src, w, h, [grad, bw])
  let orderDiff = 0
  for (let i = 0; i < src.length; i++) orderDiff += Math.abs(orderAB[i] - orderBA[i])
  assert.ok(orderDiff > 500, 'reordering effect chain must change rendered output')

  // Clone node produces fresh id & recipesMatch detects effect chain mutations
  const cloned = cloneEffectNode(bw)
  assert.notEqual(cloned.id, bw.id)
  assert.equal(recipesMatch({ ...originalRecipe, effects: [bw] }, { ...originalRecipe, effects: [cloned] }), false)
})

test('all built-in presets contain valid serializable effect nodes', () => {
  assert.ok(BUILTIN_PRESETS.length >= 10)
  for (const preset of BUILTIN_PRESETS) {
    assert.ok(preset.id && preset.name)
    for (const node of preset.effects) {
      assert.ok(validEffectNode(node), `preset ${preset.id} has invalid node ${node.id}`)
    }
  }
})

test('HSL Luma-vs-Sat and Sat-vs-Sat 7-band curves truly modulate targeted pixels', () => {
  // 2x1 test image: pixel 0 is dark saturated red (luma~0.25), pixel 1 is bright saturated red (luma~0.75)
  const src = new Uint8ClampedArray([
    120, 20, 20, 255,
    245, 130, 130, 255
  ])
  // Desaturate shadows via lumaSat[1]=-100 while keeping highlights untouched
  const lumaNode = createEffectNode('hsl', {
    lumaSat: [-100, -100, -60, 0, 0, 0, 0]
  })
  const outLuma = runCpuEffectChain(src, 2, 1, [lumaNode])
  const darkChromaBefore = src[0] - src[1]
  const darkChromaAfter = outLuma[0] - outLuma[1]
  const brightChromaBefore = src[4] - src[5]
  const brightChromaAfter = outLuma[4] - outLuma[5]
  assert.ok(darkChromaAfter < darkChromaBefore * 0.4, 'lumaSat must desaturate dark pixel')
  assert.ok(Math.abs(brightChromaAfter - brightChromaBefore) <= 2, 'lumaSat shadows must leave bright pixel untouched')

  // Boost muted colors via satSat while clamping high-sat colors
  const srcSat = new Uint8ClampedArray([
    150, 118, 118, 255, // muted red (S ~ 0.25)
    240, 20, 20, 255    // vivid red (S ~ 0.88)
  ])
  const satNode = createEffectNode('hsl', {
    satSat: [0, 80, 80, 0, 0, -80, -80]
  })
  const outSat = runCpuEffectChain(srcSat, 2, 1, [satNode])
  assert.ok((outSat[0] - outSat[1]) > (srcSat[0] - srcSat[1]) + 10, 'satSat must boost muted pixel saturation')
  assert.ok((outSat[4] - outSat[5]) < (srcSat[4] - srcSat[5]) - 40, 'satSat must attenuate vivid pixel saturation')
})

test('Sketchbook preset compatibility strictly filters unsupported effects without silent dropping', () => {
  const compatible = BUILTIN_PRESETS.filter(isPresetCompatibleWithSketchbook)
  const incompatible = BUILTIN_PRESETS.filter(p => !isPresetCompatibleWithSketchbook(p))
  assert.ok(compatible.length >= 5, 'at least 5 built-in presets should be sketchbook-compatible')
  assert.ok(incompatible.length >= 5, 'presets with blur/film/grain/optics must be excluded from sketchbook')
  for (const p of compatible) {
    assert.ok(
      p.effects.every(n => !n.enabled || n.type === 'colorBasic' || n.type === 'hsl'),
      `compatible preset ${p.id} must only contain colorBasic/hsl`
    )
  }
})

test('Creative non-destructive layer stack creates, sanitizes, clones and tracks recipesMatch for adjustment/text/solid layers', () => {
  const base = createBaseLayer()
  const text = createTextLayer('主标题', 'IR Studio 标题')
  const adj = createAdjustmentLayer('电影调整层', [createEffectNode('colorBasic', { exposure: 0.6, temperature: 18 })])
  const solid = createSolidLayer('暖色氛围', '#1e293b')

  const stack = [base, text, solid, adj]
  const sanitized = sanitizeCreativeLayers([...stack, { id: 'bad', kind: 'evil' }])
  assert.equal(sanitized?.length, 4, 'invalid layer kinds must be filtered while valid layers survive')
  assert.equal(sanitized?.[3].kind, 'adjustment')
  assert.equal(sanitized?.[3].effects?.length, 1)

  const cloned = cloneCreativeLayer(adj)
  assert.notEqual(cloned.id, adj.id)
  assert.equal(cloned.kind, 'adjustment')
  assert.equal(cloned.effects?.length, 1)
  assert.notEqual(cloned.effects?.[0].id, adj.effects?.[0].id)

  assert.equal(recipesMatch({ ...originalRecipe, layers: stack }, { ...originalRecipe, layers: [base] }), false)
  assert.equal(recipesMatch({ ...originalRecipe, layers: stack }, { ...originalRecipe, layers: [...stack] }), true)
})

test('SRT subtitle parser, serializer, split, merge and active playhead lookup handle CJK & multi-line cues cleanly', () => {
  const sampleSrt = [
    '1',
    '00:00:01,250 --> 00:00:04,500',
    'IR Studio 视频剪辑字幕',
    'Second line English',
    '',
    '2',
    '00:00:05,000 --> 00:00:08,100',
    '日本語テスト字幕',
    ''
  ].join('\n')

  const cues = parseSrt(sampleSrt)
  assert.equal(cues.length, 2)
  assert.equal(cues[0].startSec, 1.25)
  assert.equal(cues[0].endSec, 4.5)
  assert.ok(cues[0].text.includes('Second line English'))
  assert.equal(cues[1].text, '日本語テスト字幕')

  assert.equal(formatSrtTime(65.432), '00:01:05,432')
  assert.equal(getActiveSubtitles(cues, 2.0).length, 1)
  assert.equal(getActiveSubtitles(cues, 4.75).length, 0)

  const split = splitSubtitleCue(cues[0], 2.5)
  assert.ok(split)
  assert.equal(split[0].endSec, 2.5)
  assert.equal(split[1].startSec, 2.5)

  const merged = mergeSubtitleCues(split[0], split[1])
  assert.equal(merged.startSec, 1.25)
  assert.equal(merged.endSec, 4.5)

  const roundTripped = parseSrt(serializeSrt(cues))
  assert.equal(roundTripped.length, 2)
  assert.equal(roundTripped[0].text, cues[0].text)
  assert.equal(roundTripped[1].text, cues[1].text)
})

test('HSL asymmetric radial mapping places neutral at 78% R, -100% at 10% R, and +100% at 96% R', () => {
  const discSize = 200 // maxR = 100
  assert.ok(Math.abs(hslValueToRadius(0, discSize) - 78) < 1e-6)
  assert.ok(Math.abs(hslValueToRadius(-100, discSize) - 10) < 1e-6)
  assert.ok(Math.abs(hslValueToRadius(100, discSize) - 96) < 1e-6)
  assert.ok(Math.abs(hslValueToRadius(-50, discSize) - 44) < 1e-6)
  assert.ok(Math.abs(hslValueToRadius(50, discSize) - 87) < 1e-6)
  // Clamping beyond [-100, 100]
  assert.ok(Math.abs(hslValueToRadius(200, discSize) - 96) < 1e-6)
  assert.ok(Math.abs(hslValueToRadius(-200, discSize) - 10) < 1e-6)
  // Neutral damping softens subtle delta near 0
  assert.ok(applyNeutralZoneDamping(10, 0) < 10 && applyNeutralZoneDamping(10, 0) > 7)
})
