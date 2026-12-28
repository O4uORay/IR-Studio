import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseCardImageQuality, projectedWallScale } from '../src/utils/cardImageQuality.ts'
import { isStationaryMediaPress, mediaClickDelay } from '../src/utils/mediaClick.ts'

test('3D projection and display density select a readable source for a nominally small wall card', () => {
  const photo = { width: 2400, height: 1600, sizeBytes: 3_000_000 }
  const scale = projectedWallScale(0, 0, 1200, 800)
  assert.equal(chooseCardImageQuality(photo, 280, 190, 1, 'contain'), null)
  assert.equal(chooseCardImageQuality(photo, 280 * scale, 190 * scale, 1, 'contain'), 'raw')
  assert.equal(chooseCardImageQuality(photo, 280, 190, 2, 'contain'), 'raw')
  assert.equal(chooseCardImageQuality(photo, 280, 190, 2, 'contain', false), 1024)
  assert.ok(projectedWallScale(800, 600, 1200, 800) < scale)
})

test('cropped wide images account for physical pixels while large originals use bounded HD tiers', () => {
  const wide = { width: 4800, height: 1200, sizeBytes: 18_000_000 }
  assert.equal(chooseCardImageQuality(wide, 320, 280, 2, 'contain'), 1024)
  assert.equal(chooseCardImageQuality(wide, 320, 280, 2, 'cover'), 3072)
  assert.equal(chooseCardImageQuality(wide, 1000, 700, 3, 'cover'), 3840)
  assert.equal(chooseCardImageQuality({ width: 280, height: 190 }, 540, 420, 2, 'cover'), null)
})

test('media surface accepts a short press and leaves multi-clicks to the double-click action', () => {
  assert.equal(isStationaryMediaPress({ x: 10, y: 10 }, 12, 12), true)
  assert.equal(isStationaryMediaPress({ x: 10, y: 10 }, 14, 10), false)
  assert.equal(mediaClickDelay(0), 0)
  assert.equal(mediaClickDelay(1), 500)
  assert.equal(mediaClickDelay(2), null)
})
