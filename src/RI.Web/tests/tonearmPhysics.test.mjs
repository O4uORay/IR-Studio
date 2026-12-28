import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  TONEARM_DRAG_MAX_ANGLE,
  TONEARM_DRAG_MIN_ANGLE,
  TONEARM_DROP_OFF_THRESHOLD,
  TONEARM_GROOVE_END_ANGLE,
  TONEARM_GROOVE_START_ANGLE,
  TONEARM_PARKED_ANGLE,
  TONEARM_PIVOT_X,
  TONEARM_PIVOT_Y,
  angleToTonearmProgress,
  computeStylusDeckPercent,
  pointerToTonearmAngle,
  progressToTonearmAngle,
  resolveTonearmDropAction
} from '../src/utils/tonearmPhysics.ts'

describe('tonearmPhysics: bi-directional progress & angle mapping', () => {
  it('maps normalized progress [0, 1] linearly across the black vinyl groove and round-trips cleanly', () => {
    assert.equal(progressToTonearmAngle(0), TONEARM_GROOVE_START_ANGLE)
    assert.equal(progressToTonearmAngle(1), TONEARM_GROOVE_END_ANGLE)
    assert.equal(
      progressToTonearmAngle(0.5),
      (TONEARM_GROOVE_START_ANGLE + TONEARM_GROOVE_END_ANGLE) / 2
    )

    for (const p of [0, 0.15, 0.5, 0.82, 1]) {
      const angle = progressToTonearmAngle(p)
      assert.ok(Math.abs(angleToTonearmProgress(angle) - p) < 1e-6)
    }

    // Clamps out-of-range and NaN safely
    assert.equal(progressToTonearmAngle(-0.5), TONEARM_GROOVE_START_ANGLE)
    assert.equal(progressToTonearmAngle(2.5), TONEARM_GROOVE_END_ANGLE)
    assert.equal(progressToTonearmAngle(Number.NaN), TONEARM_GROOVE_START_ANGLE)
    assert.equal(angleToTonearmProgress(-11), 0)
    assert.equal(angleToTonearmProgress(30), 1)
  })

  it('keeps stylus strictly inside black vinyl groove with ZERO overlap onto 64% center cover across 0%..100% and max drag', () => {
    // 100x100 deck surface: vinyl center (50,50), R_vinyl ≈ 44.5, 64% cover R_cover ≈ 28.5
    const vinylR = 44.5
    const coverR = vinylR * 0.64

    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const pos = computeStylusDeckPercent(progressToTonearmAngle(p))
      const dist = Math.hypot(pos.x - 50, pos.y - 50)
      assert.ok(dist > coverR + 1.2, `p=${p} stylus dist=${dist.toFixed(2)} must stay clear of coverR=${coverR.toFixed(2)}`)
      assert.ok(dist < vinylR - 2.0, `p=${p} stylus dist=${dist.toFixed(2)} must stay inside vinylR=${vinylR.toFixed(2)}`)
    }

    // Even at extreme inward drag clamp, stylus still never overlaps 64% cover
    const maxDragPos = computeStylusDeckPercent(TONEARM_DRAG_MAX_ANGLE)
    const maxDragDist = Math.hypot(maxDragPos.x - 50, maxDragPos.y - 50)
    assert.ok(maxDragDist > coverR + 0.8, `Max drag angle must never overlap cover (dist=${maxDragDist.toFixed(2)})`)

    // Parked angle (-11deg) swings completely off the vinyl record
    const parkedPos = computeStylusDeckPercent(TONEARM_PARKED_ANGLE)
    const parkedDist = Math.hypot(parkedPos.x - 50, parkedPos.y - 50)
    assert.ok(parkedDist > vinylR, `Parked stylus must rest outside vinyl disc (dist=${parkedDist.toFixed(2)})`)
  })

  it('clears the full SVG cartridge, stroked shell, wand and stylus through the sweep and drag limits', () => {
    assert.equal(TONEARM_GROOVE_START_ANGLE, 1.5)
    assert.equal(TONEARM_GROOVE_END_ANGLE, 10.55)
    assert.equal(TONEARM_DRAG_MAX_ANGLE, TONEARM_GROOVE_END_ANGLE)
    assert.equal(TONEARM_DROP_OFF_THRESHOLD, 0.5)
    assert.equal(TONEARM_PARKED_ANGLE, -11)
    let minGap = Infinity
    // Distance to a rounded rectangle = distance to its inset core minus corner radius.
    // Undo arm and cartridge transforms on the record centre, in SVG units.
    const k = 13 * Math.PI / 180
    for (let i = 0; i <= 10000; i++) {
      const progress = i / 10000
      const base = progressToTonearmAngle(progress)
      assert.ok(Math.abs(angleToTonearmProgress(base) - progress) < 1e-10)
      for (const deg of [base - 0.2, Math.min(base + 0.2, TONEARM_GROOVE_END_ANGLE),
        TONEARM_DRAG_MIN_ANGLE + progress * (TONEARM_DRAG_MAX_ANGLE - TONEARM_DRAG_MIN_ANGLE)]) {
        const t = deg * Math.PI / 180
        const x = -41 * Math.cos(t) + 34 * Math.sin(t) + 1.9
        const y = 41 * Math.sin(t) + 34 * Math.cos(t) - 42.3
        const hx = x * Math.cos(k) + y * Math.sin(k)
        const hy = y * Math.cos(k) - x * Math.sin(k)
        const shell = Math.hypot(Math.max(0, Math.abs(hx) - 1.05), Math.max(0, Math.abs(hy + 0.3) - 2.7)) - 1.1 - 0.225
        const cartridge = Math.hypot(Math.max(0, Math.abs(hx) - 0.9), Math.max(0, Math.abs(hy - 3.6) - 0.4)) - 0.4
        const lift = 1.9 - hx - 0.35
        // Conservative horizontal bound for the tube, collar and gimbal.
        const wand = 41 - 3.3 - 40 * Math.max(0, Math.sin(t))
        const tip = computeStylusDeckPercent(deg)
        // Both clearances are affine in size, so checking both endpoints covers all sizes.
        for (const deck of [640 * 0.46, 376]) {
          const cover = ((deck - 20) * 0.96 - 8) * 0.32
          const scale = (deck - 2) / 100
          minGap = Math.min(minGap, Math.min(shell, cartridge, lift, wand) * scale - cover,
            Math.hypot(tip.x - 50, tip.y - 50) * scale - 2 - cover)
        }
      }
    }
    assert.ok(minGap >= 3.45, `minimum clearance ${minGap}px`)
    console.log('TONEARM_MIN_GAP_PX', minGap)
  })

  it('converts screen-space pointer coordinates around pivot to accurate clamped clockwise angles', () => {
    // Simulated 400x400 deck positioned at (100, 100)
    const deckLeft = 100
    const deckTop = 100
    const deckSize = 400
    const pivotX = deckLeft + (TONEARM_PIVOT_X / 100) * deckSize
    const pivotY = deckTop + (TONEARM_PIVOT_Y / 100) * deckSize

    for (const inputDeg of [-11, 0, 1.5, 4.5, 9, 10.55, 13.5]) {
      const expectedDeg = Math.min(inputDeg, TONEARM_DRAG_MAX_ANGLE)
      const pos = computeStylusDeckPercent(inputDeg)
      const clientX = deckLeft + (pos.x / 100) * deckSize
      const clientY = deckTop + (pos.y / 100) * deckSize
      const computed = pointerToTonearmAngle(pivotX, pivotY, clientX, clientY)
      assert.ok(
        Math.abs(computed - expectedDeg) < 0.05,
        `expected=${expectedDeg}deg, computed=${computed.toFixed(3)}deg`
      )
    }

    // Extreme inward pointer clamps to TONEARM_DRAG_MAX_ANGLE
    assert.equal(pointerToTonearmAngle(pivotX, pivotY, deckLeft + 100, deckTop + 260), TONEARM_DRAG_MAX_ANGLE)
    // Extreme outward pointer clamps to TONEARM_DRAG_MIN_ANGLE
    assert.equal(pointerToTonearmAngle(pivotX, pivotY, deckLeft + 520, deckTop + 320), TONEARM_DRAG_MIN_ANGLE)
    // Singularity right at pivot returns fallback angle safely
    assert.equal(pointerToTonearmAngle(pivotX, pivotY, pivotX + 1, pivotY - 1, 7.5), 7.5)
  })

  it('resolves drop actions cleanly for off-rim pause vs groove seek/play transitions', () => {
    // Playing + dragged off outer rim (< 0.5deg) -> park & pause
    const offPlaying = resolveTonearmDropAction(TONEARM_DROP_OFF_THRESHOLD - 0.1, true)
    assert.deepEqual(offPlaying, {
      kind: 'pause',
      shouldPause: true,
      targetAngle: TONEARM_PARKED_ANGLE
    })

    // Paused + dropped outside rim -> stay parked, no redundant pause toggle
    const offPaused = resolveTonearmDropAction(-8, false)
    assert.deepEqual(offPaused, {
      kind: 'pause',
      shouldPause: false,
      targetAngle: TONEARM_PARKED_ANGLE
    })

    // Playing + dropped in middle groove -> seek without pausing
    const midAngle = progressToTonearmAngle(0.6)
    const seekPlaying = resolveTonearmDropAction(midAngle, true)
    assert.equal(seekPlaying.kind, 'seek')
    if (seekPlaying.kind === 'seek') {
      assert.ok(Math.abs(seekPlaying.progress - 0.6) < 1e-6)
      assert.equal(seekPlaying.shouldPlay, false)
      assert.ok(Math.abs(seekPlaying.targetAngle - midAngle) < 1e-6)
    }

    // Paused + dragged from rest onto vinyl groove -> seek & start playback
    const dropFromRest = resolveTonearmDropAction(progressToTonearmAngle(0.4), false)
    assert.equal(dropFromRest.kind, 'seek')
    if (dropFromRest.kind === 'seek') {
      assert.ok(Math.abs(dropFromRest.progress - 0.4) < 1e-6)
      assert.equal(dropFromRest.shouldPlay, true)
    }
  })
})
