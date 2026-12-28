import test from 'node:test'
import assert from 'node:assert/strict'
import { viewerTarget, nextViewerMode as next } from '../src/utils/viewerMode.ts'

test('standalone is default and preferences survive a settings round trip', () => {
  for (const unknown of [undefined, null, 'wrong', 1]) assert.equal(viewerTarget(unknown), 'standalone')
  for (const target of ['embedded', 'standalone']) {
    const saved = JSON.parse(JSON.stringify({ viewerPreferences: { target } }))
    assert.equal(viewerTarget(saved.viewerPreferences.target), target)
  }
})

test('window-fullscreen pure canvas mode and Escape step back strictly level by level', () => {
  // Normal -> Escape closes viewer
  assert.equal(next('normal', 'escape'), 'close')

  // Normal -> True fullscreen -> Escape restores Normal
  const full = next('normal', 'full')
  assert.equal(full, 'full')
  assert.equal(next(full, 'escape'), 'normal')

  // Normal -> Pure canvas window-fullscreen -> Escape restores Normal -> Escape closes
  const pure = next('normal', 'pure')
  assert.equal(pure, 'pure')
  assert.equal(next(pure, 'escape'), 'normal')
  assert.equal(next(pure, 'pure'), 'normal')

  // Normal -> Pure -> True fullscreen -> Escape restores Pure -> Escape restores Normal -> Escape closes
  const fullFromPure = next(pure, 'full')
  assert.equal(fullFromPure, 'fullFromPure')
  assert.equal(next(fullFromPure, 'escape'), 'pure')
  assert.equal(next(fullFromPure, 'full'), 'pure')

  // Direct switch from True fullscreen into Pure canvas mode
  assert.equal(next('full', 'pure'), 'pure')
  assert.equal(next('fullFromPure', 'pure'), 'pure')
})
