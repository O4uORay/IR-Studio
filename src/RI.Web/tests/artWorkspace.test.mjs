import test from 'node:test'
import assert from 'node:assert/strict'

const storeMap = new Map()
globalThis.localStorage = {
  getItem: k => (storeMap.has(k) ? storeMap.get(k) : null),
  setItem: (k, v) => { storeMap.set(k, String(v)) },
  removeItem: k => { storeMap.delete(k) },
  clear: () => { storeMap.clear() },
  get length() { return storeMap.size },
  key: i => Array.from(storeMap.keys())[i] ?? null
}

const {
  ART_LEFT_DEFAULT_WIDTH,
  ART_LEFT_MAX,
  ART_LEFT_MIN,
  ART_RIGHT_DEFAULT_WIDTH,
  ART_RIGHT_MAX,
  ART_RIGHT_MIN,
  enterArtWorkspace,
  getArtWorkspaceLayout,
  leaveArtWorkspace,
  resetArtDrawerWidth,
  setArtDrawerWidth,
  setArtImmersed,
  setArtLeftOpen,
  setArtRightOpen,
  setArtRightPinned,
  toggleArtImmersed
} = await import('../src/utils/artWorkspaceStore.ts')

test('artWorkspaceStore isolates art drawer prefs, clamps widths, and restores cleanly on leave', () => {
  enterArtWorkspace()
  assert.equal(getArtWorkspaceLayout().active, true)
  assert.equal(getArtWorkspaceLayout().immersed, false)

  setArtLeftOpen(false)
  setArtRightOpen(true)
  setArtRightPinned(false)
  setArtDrawerWidth('left', 999, true)
  setArtDrawerWidth('right', 120, true)

  const mid = getArtWorkspaceLayout()
  assert.equal(mid.leftOpen, false)
  assert.equal(mid.rightOpen, true)
  assert.equal(mid.rightPinned, false)
  assert.equal(mid.leftWidth, ART_LEFT_MAX)
  assert.equal(mid.rightWidth, ART_RIGHT_MIN)

  toggleArtImmersed()
  assert.equal(getArtWorkspaceLayout().immersed, true)
  setArtLeftOpen(true)
  assert.equal(getArtWorkspaceLayout().immersed, false)

  resetArtDrawerWidth('left')
  resetArtDrawerWidth('right')
  assert.equal(getArtWorkspaceLayout().leftWidth, ART_LEFT_DEFAULT_WIDTH)
  assert.equal(getArtWorkspaceLayout().rightWidth, ART_RIGHT_DEFAULT_WIDTH)

  setArtDrawerWidth('left', 50, true)
  setArtDrawerWidth('right', 999, true)
  assert.equal(getArtWorkspaceLayout().leftWidth, ART_LEFT_MIN)
  assert.equal(getArtWorkspaceLayout().rightWidth, ART_RIGHT_MAX)

  setArtImmersed(true)
  leaveArtWorkspace()
  assert.equal(getArtWorkspaceLayout().active, false)
  assert.equal(getArtWorkspaceLayout().immersed, false)
})
