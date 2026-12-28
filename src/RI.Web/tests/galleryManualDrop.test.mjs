import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeMasonryLayout,
  startMasonryDrag,
  pickMasonryDragTarget,
  planLiveMasonryDrop,
  snapshotSlotMapFromLayout,
  MAX_MANUAL_ROW_SPAN
} from '../src/utils/masonryEngine.ts'

const asset = (id, width = 1200, height = 900) => ({ id, path: `asset-${id}.jpg`, kind: 'image', width, height })

function assertDisjoint(items, colCount) {
  const occupied = Array.from({ length: colCount }, () => new Set())
  for (const { box } of items) {
    assert.ok([box.col, box.row, box.colSpan, box.rowSpan].every(Number.isInteger))
    assert.ok(box.col >= 0 && box.row >= 0 && box.col + box.colSpan <= colCount && box.rowSpan >= 2 && box.rowSpan <= MAX_MANUAL_ROW_SPAN)
    for (let c = box.col; c < box.col + box.colSpan; c++) {
      for (let r = box.row; r < box.row + box.rowSpan; r++) {
        assert.ok(!occupied[c].has(r), `overlap at ${c}:${r}`)
        occupied[c].add(r)
      }
    }
  }
}

// Reproduces the exact 7-card 5-col Bili folder layout from the user's 2026-12-17 screen recording
function buildBili7Layout() {
  const rows = [
    // [id, col, row, colSpan, rowSpan, w, h]
    [1, 0, 0, 2, 4, 1920, 1080], // sofa landscape
    [2, 2, 0, 1, 4, 800, 1200],  // blue-hair portrait
    [3, 3, 0, 1, 4, 900, 1200],  // blonde close-up
    [4, 4, 0, 1, 3, 900, 1000],  // top-right portrait
    [5, 0, 4, 2, 4, 1920, 1080], // autumn leaves landscape
    [6, 2, 4, 2, 3, 1920, 1080], // black-hair sailor landscape (DRAGGED CARD!)
    [7, 4, 3, 1, 3, 900, 1000]   // purple-hair portrait
  ]
  const assets = rows.map(([id, , , , , w, h]) => asset(id, w, h))
  const bentoSizes = Object.fromEntries(rows.map(([id, , , colSpan, rowSpan]) => [id, { colSpan, rowSpan }]))
  const bentoScope = { 5: Object.fromEntries(rows.map(([id, col, row]) => [id, { col, row }])) }
  const layout = computeMasonryLayout({
    assets,
    stageWidth: 5 * 190 + 4 * 12,
    scale: 185,
    cardSizes: {},
    mediaDims: {},
    bentoSizes,
    bentoScope
  })
  assert.equal(layout.colCount, 5)
  assertDisjoint(layout.ordered, 5)
  return { assets, bentoSizes, layout }
}

test('grabbing right half of 2-col landscape card and moving to center gap stays in col 2..3 (not col 3..4)', () => {
  const { layout } = buildBili7Layout()
  const snap = startMasonryDrag(layout, '6')
  const colPitch = layout.colWidth + layout.gap
  const rowPitch = layout.rowUnit + layout.gap

  // User grabs right half of card 6 (offsetX = 1.4 * colPitch), drags so ghostLeft is at col 2, pointerRelX is in col 3!
  const ghostLeft = 2 * colPitch + 6
  const ghostTop = 6.2 * rowPitch
  const pointerRelX = ghostLeft + 1.4 * colPitch
  const pointerRelY = ghostTop + 60

  const hit = pickMasonryDragTarget(snap, ghostLeft, ghostTop, pointerRelX, pointerRelY)
  assert.ok(hit, 'center gap must produce a valid drop target')
  assert.equal(hit.target.col, 2, 'must use ghostLeft column (2), not cursor column (3)')
  assert.equal(hit.target.row, 4, 'must snap cleanly under blue/blonde cards at row 4')
})

test('dragging 2-col card to bottom-left open space saves & reloads at exact previewed coordinates without touching other cards', () => {
  const { assets, bentoSizes, layout } = buildBili7Layout()
  const snap = startMasonryDrag(layout, '6')
  const colPitch = layout.colWidth + layout.gap
  const rowPitch = layout.rowUnit + layout.gap

  // Drag card 6 under autumn-leaves card (col 0..1, row 8)
  const hit = pickMasonryDragTarget(snap, 8, 8.2 * rowPitch, 1.2 * colPitch, 8.8 * rowPitch)
  assert.ok(hit)
  assert.deepEqual([hit.target.col, hit.target.row], [0, 8])

  const plan = planLiveMasonryDrop(snap, hit.target, hit.pointerRow)
  assertDisjoint(plan.ordered, 5)
  assert.deepEqual([plan.placeholder.col, plan.placeholder.row], [0, 8])

  // Unrelated cards 1,2,3,4,5,7 MUST NOT move!
  for (const id of ['1', '2', '3', '4', '5', '7']) {
    const before = layout.positionsById.get(id)
    const after = plan.ordered.find(i => i.id === id).box
    assert.deepEqual([after.col, after.row], [before.col, before.row], `unrelated card ${id} should not move`)
  }

  // Persist and reload via computeMasonryLayout -> MUST NOT be overwritten by isSavedLayoutSparse!
  const saved = snapshotSlotMapFromLayout(plan)
  const reloaded = computeMasonryLayout({
    assets,
    stageWidth: 5 * 190 + 4 * 12,
    scale: 185,
    cardSizes: {},
    mediaDims: {},
    bentoSizes,
    bentoScope: { 5: saved }
  })
  const pos6 = reloaded.positionsById.get('6')
  assert.deepEqual([pos6.col, pos6.row], [0, 8], 'reloaded card 6 must stay at exact bottom-left drop slot (0,8)')
})

test('dragging 2-col card to bottom-right open space (col 3..4, row 6) saves & reloads identically', () => {
  const { assets, bentoSizes, layout } = buildBili7Layout()
  const snap = startMasonryDrag(layout, '6')
  const colPitch = layout.colWidth + layout.gap
  const rowPitch = layout.rowUnit + layout.gap

  const hit = pickMasonryDragTarget(snap, 3 * colPitch + 10, 6.4 * rowPitch, 3.8 * colPitch, 7 * rowPitch)
  assert.ok(hit)
  assert.deepEqual([hit.target.col, hit.target.row], [3, 6])

  const plan = planLiveMasonryDrop(snap, hit.target, hit.pointerRow)
  assertDisjoint(plan.ordered, 5)
  assert.deepEqual([plan.placeholder.col, plan.placeholder.row], [3, 6])

  const reloaded = computeMasonryLayout({
    assets,
    stageWidth: 5 * 190 + 4 * 12,
    scale: 185,
    cardSizes: {},
    mediaDims: {},
    bentoSizes,
    bentoScope: { 5: snapshotSlotMapFromLayout(plan) }
  })
  assert.deepEqual([reloaded.positionsById.get('6').col, reloaded.positionsById.get('6').row], [3, 6])
})

test('dragging card A directly below card B in same columns produces clean A<->B swap with zero void', () => {
  const { layout } = buildBili7Layout()
  const snap = startMasonryDrag(layout, '1') // sofa at col 0..1, row 0..4
  const rowPitch = layout.rowUnit + layout.gap

  // Drag sofa below autumn leaves (col 0..1, row 4..8, midpoint 6.0)
  const hit = pickMasonryDragTarget(snap, 10, 6.5 * rowPitch, 80, 7.5 * rowPitch)
  assert.ok(hit)
  const plan = planLiveMasonryDrop(snap, hit.target, hit.pointerRow)
  assertDisjoint(plan.ordered, 5)
  const box5 = plan.ordered.find(i => i.id === '5').box
  const box1 = plan.ordered.find(i => i.id === '1').box
  assert.deepEqual([box5.col, box5.row], [0, 0], 'autumn card lifts to row 0')
  assert.deepEqual([box1.col, box1.row], [0, 4], 'sofa settles tightly below autumn card at row 4 with zero gap')
})

test('switching 5-col manual layout to 6-col drawer-closed preserves top-left reading order (card 1 stays at col 0, row 0)', () => {
  const { assets, bentoSizes, layout } = buildBili7Layout()
  const scope5 = { 5: snapshotSlotMapFromLayout(layout) }

  const six = computeMasonryLayout({
    assets,
    stageWidth: 6 * 190 + 5 * 12,
    scale: 185,
    cardSizes: {},
    mediaDims: {},
    bentoSizes,
    bentoScope: scope5
  })
  assert.equal(six.colCount, 6)
  assertDisjoint(six.ordered, 6)
  const sofa6 = six.positionsById.get('1')
  assert.deepEqual([sofa6.col, sofa6.row], [0, 0], 'top-left hero card must not fly to top-right when opening/closing drawer')
})

test('dropping portrait 1-col card into a pocket between two stacked cards fits cleanly without disturbing neighbors', () => {
  const rows = [
    [1, 0, 0, 1, 3],
    [2, 0, 6, 1, 3], // open 3-row pocket at col 0, row 3..6
    [3, 1, 0, 1, 3]  // dragged card
  ]
  const assets = rows.map(([id]) => asset(id, 800, 1000))
  const bentoSizes = Object.fromEntries(rows.map(([id, , , colSpan, rowSpan]) => [id, { colSpan, rowSpan }]))
  const bentoScope = { 4: Object.fromEntries(rows.map(([id, col, row]) => [id, { col, row }])) }
  const layout = computeMasonryLayout({ assets, stageWidth: 4 * 150 + 3 * 12, scale: 145, cardSizes: {}, mediaDims: {}, bentoSizes, bentoScope })
  const snap = startMasonryDrag(layout, '3')
  const rowPitch = layout.rowUnit + layout.gap

  const hit = pickMasonryDragTarget(snap, 6, 3.1 * rowPitch, 40, 4 * rowPitch)
  assert.ok(hit)
  assert.deepEqual([hit.target.col, hit.target.row], [0, 3])
  const plan = planLiveMasonryDrop(snap, hit.target, hit.pointerRow)
  assertDisjoint(plan.ordered, 4)
  assert.deepEqual([plan.placeholder.col, plan.placeholder.row], [0, 3])
  assert.deepEqual([plan.ordered.find(i => i.id === '1').box.row, plan.ordered.find(i => i.id === '2').box.row], [0, 6])
})
