import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pinLayoutAssets } from '../src/utils/galleryBrowseState.ts'
import { computeMasonryLayout, readBentoLayouts, cardWidthPreset, clearBentoPositions } from '../src/utils/masonryEngine.ts'
import { galleryTimeMs, sortGalleryByTime } from '../src/utils/colorAndMedia.ts'
import { thumbnailViewportPriority } from '../src/utils/viewportThumbnails.ts'

const video = (id, width = 1920, height = 1080) => ({ id, path: String(id), kind: 'video', width, height })
const layout = (assets, extra = {}) => computeMasonryLayout({ assets, stageWidth: 1110, scale: 200,
  cardSizes: {}, mediaDims: {}, ...extra })
const noOverlap = ({ ordered }) => {
  for (const { box: a, id: idA } of ordered) for (const { box: b, id: idB } of ordered) {
    if (idA !== idB) assert.ok(a.col + a.colSpan <= b.col || b.col + b.colSpan <= a.col ||
      a.row + a.rowSpan <= b.row || b.row + b.rowSpan <= a.row)
  }
}

test('saved pre-R2 Bento focuses 15–20 percent of a large video list without adjacent focus cards', () => {
  for (const count of [20, 37, 63, 503]) {
    const files = Array.from({ length: count }, (_, i) => video(i + 1))
    // Prior defaults saved as explicit sizes must not be upgraded on reload.
    const sizes = Object.fromEntries(files.map(({ id }) => {
      const rank = (Math.imul(id ^ (id >>> 16), 0x9e3779b1) >>> 0) / 0x100000000
      return [id, rank < .82 ? { colSpan: 1, rowSpan: 2 } : { colSpan: 2, rowSpan: rank >= .94 ? 5 : 3 }]
    }))
    const saved = () => readBentoLayouts(JSON.parse(JSON.stringify({ sizes, scopes: {} }))).sizes
    const boxes = layout(files, { preserveInputOrder: true, bentoSizes: saved() })
    for (const { id, box } of boxes.ordered) assert.equal(box.rowSpan, sizes[id].rowSpan)
    const spans = files.map(file => boxes.positionsById.get(String(file.id)).colSpan)
    const focused = spans.filter(span => span === 2).length
    assert.ok(focused / count >= .15 && focused / count <= .20, focused + '/' + count)
    assert.ok(spans.every((span, i) => span !== 2 || spans[i + 1] !== 2))
    assert.deepEqual(layout(files, { preserveInputOrder: true, bentoSizes: saved() }).ordered, boxes.ordered)
    noOverlap(boxes)
    const fresh = layout(files, { preserveInputOrder: true })
    const wide = fresh.ordered.filter(({ box }) => box.colSpan === 2).length
    assert.ok(wide / count >= .70 && wide / count <= .80)
    assert.ok(fresh.ordered.every(({ box }) => box.rowSpan >= 3))
    assert.deepEqual(layout(files, { preserveInputOrder: true }).ordered, fresh.ordered)
    noOverlap(fresh)
  }
})

test('mixed two-column cards backfill one-lane gaps within the lookahead window', () => {
  const files = [video(1), video(2), video(3), video(4)]
  const boxes = layout(files, { stageWidth: 630, preserveInputOrder: true,
    bentoSizes: { 1: { colSpan: 1, rowSpan: 5 }, 2: { colSpan: 1, rowSpan: 2 },
      3: { colSpan: 2, rowSpan: 4 }, 4: { colSpan: 1, rowSpan: 2 } } })
  assert.equal(boxes.colCount, 3)
  const byId = boxes.positionsById
  assert.deepEqual([byId.get('4').col, byId.get('4').row], [2, 0])
  assert.equal(byId.get('3').row, 2)
  noOverlap(boxes)
})

test('arrange by time clears only the active scope and uses the date bubble timestamp', () => {
  const old = Date.UTC(2024, 0, 1), recent = Date.UTC(2025, 0, 1), copy = Date.UTC(2026, 0, 1)
  const assets = [
    { ...video(1), createdAt: copy, modifiedAt: old },
    { ...video(2), exifTakenAt: recent, modifiedAt: old },
    { ...video(3), captureSortAt: null, indexedAt: copy }
  ]
  const before = { sizes: { 1: { colSpan: 1, rowSpan: 4 } },
    scopes: { current: { 4: { 1: { col: 2, row: 18 } } }, other: { 3: { 2: { col: 1, row: 2 } } } } }
  const after = clearBentoPositions(before, 'current')
  assert.deepEqual(after.scopes.current, {})
  assert.equal(after.scopes.other, before.scopes.other)
  assert.equal(after.sizes, before.sizes)
  assert.deepEqual(sortGalleryByTime(assets, false, copy).map(asset => galleryTimeMs(asset, copy)), [recent, old, null])
})

test('manual one/two-column presets round-trip and take precedence over default spans', () => {
  const files = [video(1), { id: 2, path: '2', kind: 'image', width: 1000, height: 1000 }]
  const narrow = layout(files, { stageWidth: 200 })
  const stored = readBentoLayouts(JSON.parse(JSON.stringify({ scopes: {}, sizes: {
    1: cardWidthPreset(files[0], 1, narrow, undefined, 0),
    2: cardWidthPreset(files[1], 2, narrow, undefined, 0)
  } })))
  assert.equal(stored.sizes[2].colSpan, 2)
  assert.equal(layout(files, { stageWidth: 200, bentoSizes: stored.sizes }).positionsById.get('2').colSpan, 1)
  assert.deepEqual(files.map(a => layout(files, { bentoSizes: stored.sizes }).positionsById.get(String(a.id)).colSpan), [1, 2])
})

test('thumbnail priority follows direction with one and a half screens ahead', () => {
  assert.equal(thumbnailViewportPriority(200, 400, 300, 600, 1), 2)
  assert.equal(thumbnailViewportPriority(1500, 1600, 300, 600, 1), 1)
  assert.equal(thumbnailViewportPriority(1500, 1600, 300, 600, -1), 0)
  assert.equal(thumbnailViewportPriority(0, 200, 300, 600, -1), 1)
  assert.equal(thumbnailViewportPriority(0, 200, 300, 600, 1), 0)
})

test('late dimensions retain all placed coordinates until the next browse scope', () => {
  const pinned = new Map()
  const assets = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, path: String(i + 1), kind: 'image' }))
  const before = layout(pinLayoutAssets(assets, {}, pinned))
  const width = { 1: { w: 4000, h: 800 }, 2: { w: 800, h: 1600 } }
  const after = layout(pinLayoutAssets(assets, width, pinned))
  assert.deepEqual(after.positionsById, before.positionsById)
  const next = layout(pinLayoutAssets(assets, width, new Map()))
  assert.notDeepEqual(next.positionsById, before.positionsById)
})

test('manual-order saved grid heals an isolated card-sized hole without changing spans or stored coordinates', () => {
  const files = Array.from({ length: 32 }, (_, i) => video(i + 1))
  const stored = Object.fromEntries(files.map((item, index) => [item.id, {
    col: index % 4, row: 2 * Math.floor(index / 4)
  }]))
  stored[6] = { col: 1, row: 16 }
  const sizes = Object.fromEntries(files.map(item => [item.id, { colSpan: 1, rowSpan: 2 }]))
  const actual = layout(files, { stageWidth: 850, bentoSizes: sizes, bentoScope: { 4: stored } })
  assert.equal(actual.colCount, 4)
  assert.ok(actual.ordered.some(({ box }) => box.col === 1 && box.row === 2))
  assert.equal(actual.ordered.length, files.length)
  for (const { asset, box } of actual.ordered) assert.deepEqual([box.colSpan, box.rowSpan],
    [sizes[asset.id].colSpan, sizes[asset.id].rowSpan])
  assert.deepEqual(stored[6], { col: 1, row: 16 })
  noOverlap(actual)
})
