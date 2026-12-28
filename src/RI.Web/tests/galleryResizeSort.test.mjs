import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyBentoCommit } from '../src/utils/masonryEngine.ts'

const original = { sizes: {}, scopes: { library: { 4: { '10': { col: 1, row: 0 } } } } }
test('edge resize, presets and reset keep manual buckets untouched', () => {
  let state = original
  for (const value of [{ colSpan: 1, rowSpan: 5 }, { colSpan: 2, rowSpan: 4 }, null]) {
    state = applyBentoCommit(state, 'library', { size: { id: '10', value } })
    assert.equal(state.scopes, original.scopes)
    assert.deepEqual(state.sizes['10'], value)
  }
})
test('deliberate drag writes coordinates only', () => {
  const coordinates = { 10: { col: 0, row: 0 } }
  const state = applyBentoCommit(original, 'library', { coordinates, colCount: 4 })
  assert.deepEqual(state.scopes.library, { 4: coordinates })
  assert.equal(state.sizes, original.sizes)
})
