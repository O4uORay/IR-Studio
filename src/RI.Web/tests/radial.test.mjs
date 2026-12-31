import test from 'node:test'
import assert from 'node:assert/strict'
import { ASSET_ACTIONS, BLANK_ACTIONS, RADIUS, HUB, aimFlick, finishGesture, radialPosition, radialSector } from '../src/utils/radial.ts'
import { DEFAULT_RADIAL, assignHotkey, readHotkeySettings, restoreHotkey, matchesHotkey } from '../src/utils/hotkeyRegistry.ts'

test('two six-command wheels map screen directions clockwise, starting at noon', () => {
  assert.deepEqual(ASSET_ACTIONS, ['favorite', 'album', 'prism', 'similar', 'locate', 'viewer'])
  assert.deepEqual(BLANK_ACTIONS, ['add', 'wall', 'dedupe', 'note', 'snap', 'settings'])
  const center = { x: 470, y: 450 }
  for (let i = 0; i < 6; i++) {
    for (const bias of [-29, 0, 29]) {
      const angle = (60 * i + bias) * Math.PI / 180
      for (const distance of [HUB + 1, 106, 800]) {
        const cursor = { x: center.x + distance * Math.sin(angle), y: center.y - distance * Math.cos(angle) }
        assert.equal(radialSector(center, cursor), i)
      }
    }
  }
})

test('clamping never converts a stationary edge or corner release into a command', () => {
  for (const [w,h] of [[1920, 1080], [960, 700], [305, 210]]) {
    for (const x of [0, w/2, w]) for (const y of [0, h/2, h]) {
      const from = {x, y}, center = radialPosition(from, w, h), radius = center.scale * RADIUS
      assert.ok(center.x >= radius + 10 && center.x + radius <= w - 10)
      assert.ok(center.y >= radius + 10 && center.y + radius <= h - 10)
      assert.equal(aimFlick(from, center, from), -1)
      assert.equal(aimFlick(from, center, center), -1)
    }
  }
  assert.equal(aimFlick({x:10,y:480}, radialPosition({x:10,y:480},960,700), { x:10, y:370 }), 0)
})

test('tap, hold, movement back to the center, and mode-specific release behavior', () => {
  assert.equal(finishGesture('both', -1, 8, 80), 'pick')
  assert.equal(finishGesture('both', -1, 0, 600), 'cancel')
  assert.equal(finishGesture('both', -1, 90, 100), 'cancel')
  assert.equal(finishGesture('both', 0, 90, 40), 'run')
  assert.equal(finishGesture('hold', -1, 0, 40), 'cancel')
  assert.equal(finishGesture('hold', 5, 100, 900), 'run')
  assert.equal(finishGesture('click', 5, 100, 800), 'pick')
})

test('old preferences, custom chords, remapping conflicts and restoring middle button', () => {
  const old = readHotkeySettings({ bindings: { search: 'Ctrl+KeyJ' } })
  assert.deepEqual(old.radial ?? DEFAULT_RADIAL, { enabled: true, mode: 'both' })
  assert.equal(assignHotkey(old, 'radial', 'Ctrl+KeyJ').conflict, 'search')
  assert.equal(assignHotkey(old, 'radial', 'Escape').conflict, 'dismiss')
  for (const mode of ['both', 'click', 'hold']) {
    const radial = { enabled: mode !== 'both', mode }
    let prefs = assignHotkey({ ...old, radial }, 'radial', 'Alt+KeyR').settings
    prefs = assignHotkey(prefs, 'screenshot', 'KeyG').settings
    prefs = readHotkeySettings(JSON.parse(JSON.stringify(restoreHotkey(prefs, 'screenshot').settings)))
    assert.ok(matchesHotkey(prefs, 'radial', { code: 'KeyR', altKey: true }))
    assert.deepEqual(restoreHotkey(prefs, 'radial').settings, { ...old, radial })
  }
  assert.deepEqual(readHotkeySettings({ radial: { enabled: false, mode: 'other' }}).radial, { enabled:false, mode:'both' })
})
