import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareRecentViews, mergeRecentViews, RECENT_SORT_DEFAULT } from '../src/utils/recentViews.ts'

test('a saved view timestamp promotes the viewed image to the top of the recent gallery', () => {
  const images = ['first.png', 'second.png']
  const snapshot = [{ path: images[1], lastViewedAt: 200 }, { path: images[0], lastViewedAt: 100 }]
  const order = updates => {
    const ranks = new Map(mergeRecentViews(snapshot, updates).map(({ path }, rank) => [path, rank]))
    return [...images].sort((a, b) => compareRecentViews(ranks, a, b, RECENT_SORT_DEFAULT.direction))
  }
  assert.deepEqual(RECENT_SORT_DEFAULT, { mode: 'recent', direction: 'desc' })
  assert.deepEqual(order([]), ['second.png', 'first.png'])
  assert.deepEqual(order([{ path: 'first.png', lastViewedAt: 300 }]), ['first.png', 'second.png'])
  assert.deepEqual(order([{ path: 'first.png', lastViewedAt: 200 }]), ['first.png', 'second.png'])
})

test('older responses cannot overwrite a newer view, and unviewed assets sort last', () => {
  const saved = [{ path: 'a.png', lastViewedAt: 300 }]
  const updates = [{ path: 'a.png', lastViewedAt: 100 }, { path: 'b.png', lastViewedAt: 200 }]
  const combined = mergeRecentViews(saved, updates)
  assert.deepEqual(combined, [{ path: 'a.png', lastViewedAt: 300 }, { path: 'b.png', lastViewedAt: 200 }])
  const ranks = new Map(combined.map(({ path }, rank) => [path, rank]))
  assert.deepEqual(['c.png', 'b.png', 'a.png'].sort((a, b) => compareRecentViews(ranks, a, b, 'desc')), ['a.png', 'b.png', 'c.png'])
  assert.deepEqual(['c.png', 'a.png', 'b.png'].sort((a, b) => compareRecentViews(ranks, a, b, 'asc')), ['b.png', 'a.png', 'c.png'])
})
