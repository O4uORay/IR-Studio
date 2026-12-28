import assert from 'node:assert/strict'
import { test } from 'node:test'
import { performance } from 'node:perf_hooks'
import {
  computeMasonryLayout, startMasonryDrag, pickMasonryDrop, planMasonryDrop, gridGeometry,
  inferBentoSize, matchRowSpanForColSpan, toCardBox, previewMasonryResize, snapshotSlotMapFromLayout,
  computeResizeMetrics, compactMasonryDrop, MAX_MANUAL_ROW_SPAN, MIN_IMAGE_MEDIA_HEIGHT,
  MASONRY_CAPTION_HEIGHT, minImageRowSpan
} from '../src/utils/masonryEngine.ts'

const asset = id => ({ id, path: 'asset-' + id, kind: 'image' })
const run = (rows, colCount = 5, bentoSizes, bentoScope) => computeMasonryLayout({
  assets: rows.map(item => asset(item[0])), stageWidth: colCount * 112 - 12, scale: 100,
  cardSizes: {}, mediaDims: {},
  bentoSizes: bentoSizes ?? Object.fromEntries(rows.map(([id, , , colSpan, rowSpan]) => [id, { colSpan, rowSpan }])),
  bentoScope: bentoScope ?? { [colCount]: Object.fromEntries(rows.map(([id, col, row]) => [id, { col, row }])) }
})

function assertGrid(items, colCount) {
  const occupied = Array.from({length: colCount}, () => new Set())
  for (const { box } of items) {
    assert.ok([box.col, box.row, box.colSpan, box.rowSpan].every(Number.isInteger))
    assert.ok(box.col >= 0 && box.row >= 0 && box.col + box.colSpan <= colCount && box.rowSpan >= 2 && box.rowSpan <= MAX_MANUAL_ROW_SPAN)
    for (let col = box.col; col < box.col + box.colSpan; col++) {
      for (let row = box.row; row < box.row + box.rowSpan; row++) {
        assert.ok(!occupied[col].has(row), 'overlap at ' + col + ':' + row)
        occupied[col].add(row)
      }
    }
  }
}

test('a two-column card trades into freed columns without changing any footprint', () => {
  const layout = run([[1, 0, 0, 2, 3], [2, 2, 0, 1, 2], [3, 4, 0, 1, 4]])
  const snap = startMasonryDrag(layout, '1')
  const target = pickMasonryDrop(snap, 112, 0)
  const plan = planMasonryDrop(snap, target)
  assert.deepEqual(snapshotSlotMapFromLayout(plan), { 1:{col:1,row:0}, 2:{col:0,row:0}, 3:{col:4,row:0} })
  for (const {id,box} of plan.ordered) {
    const old = layout.positionsById.get(id)
    assert.deepEqual([box.colSpan,box.rowSpan],[old.colSpan,old.rowSpan])
  }
  assertGrid(plan.ordered, 5)
  assert.equal(planMasonryDrop(snap,pickMasonryDrop(snap,0,0)).ordered,layout.ordered)
})

test('upper-card guard deflects a grazing drag and permits deliberate crossing', () => {
  const layout = run([[1, 0, 4, 1, 3], [2, 1, 0, 3, 4], [3, 4, 0, 1, 4]])
  const snap = startMasonryDrag(layout, '1')
  const graze = planMasonryDrop(snap, pickMasonryDrop(snap,112,3 * 52))
  assert.equal(graze.placeholder.row, 4)
  assert.equal(graze.ordered.find(item => item.id === '2').box, layout.positionsById.get('2'))
  const above = planMasonryDrop(snap, pickMasonryDrop(snap,112,52))
  assert.equal(above.placeholder.row,1)
  assert.ok(above.ordered.find(item => item.id === '2').box.row >= 4)
  assertGrid(graze.ordered, 5)
  assertGrid(above.ordered, 5)
})

test('legacy pixel settings are ordered and safely quantized in memory', () => {
  const slots={1:{col:77,index:0,y:-93.5},2:{col:-8,index:0,y:1299.5}}
  const sizes={1:{customWidth:1811,customHeight:10000},2:{customWidth:86,customHeight:130}}
  const before = JSON.stringify([slots,sizes])
  const layout=computeMasonryLayout({assets:[asset(2),asset(1)],stageWidth:547,scale:100, cardSizes:sizes,
    mediaDims:{},slotMap:slots})
  assertGrid(layout.ordered,layout.colCount)
  assert.equal(layout.ordered[0].id,'1')
  assert.equal(layout.ordered[0].box.row,0)
  assert.equal(JSON.stringify([slots,sizes]),before)
})

test('extreme aspect ratios clamp and the last column meets the available edge', () => {
  const size=inferBentoSize({...asset(1),width:100,height:15000},220)
  assert.equal(size.rowSpan,8)
  const available=1051.375
  const grid=gridGeometry(available,170)
  const right=toCardBox({col:grid.colCount-1,row:0,colSpan:1,rowSpan:2},grid)
  assert.ok(Math.abs(right.x+right.w-available)<1e-9)
})

test('five-column coordinates recover while dimensions and inventory are global', () => {
  const rows=[[1,0,0,1,3],[2,2,4,1,2],[3,4,1,1,2],[99,1,0,1,2]]
  const original=run(rows)
  const five=snapshotSlotMapFromLayout(original)
  const scopes={5:five}
  const sizes=Object.fromEntries(rows.map(([id,,,colSpan,rowSpan])=>[id,{colSpan,rowSpan}]))
  const four=run(rows,4,sizes,scopes)
  const resized=previewMasonryResize(four,'1',{...four.positionsById.get('1'),colSpan:2,rowSpan:4})
  assertGrid(resized.ordered,4)
  sizes[1]={colSpan:2,rowSpan:4}
  delete sizes[99]
  sizes[4]={colSpan:1,rowSpan:2}
  const updated=[...rows.slice(0,3),[4,0,0,1,2]]
  const restored=run(updated,5,sizes,{...scopes,4:snapshotSlotMapFromLayout(resized)})
  const coords=snapshotSlotMapFromLayout(restored)
  assert.deepEqual(coords[2],five[2])
  assert.deepEqual(coords[3],five[3])
  assert.ok(coords[4] && !coords[99])
  assert.equal(restored.positionsById.get('1').rowSpan,4)
  assert.equal(restored.positionsById.get('1').colSpan,2)
  assertGrid(restored.ordered,5)
})

test('manual vertical stretching reaches sixteen grid rows and reload keeps it', () => {
  const rows = [[1,0,0,1,3],[2,0,3,1,3],[3,3,1,1,2]]
  const layout = run(rows)
  const before = layout.positionsById.get('1')
  const metrics = computeResizeMetrics(layout, before, 'bottom', 0, 10_000)
  assert.equal(metrics.target.rowSpan, 16)
  assert.equal(metrics.liveH, toCardBox(metrics.target, layout).h)
  const preview = previewMasonryResize(layout, '1', metrics.target)
  assertGrid(preview.ordered, 5)
  const saved = snapshotSlotMapFromLayout(preview)
  const loaded = run(rows, 5, {1:{colSpan:1,rowSpan:16},2:{colSpan:1,rowSpan:3},3:{colSpan:1,rowSpan:2}}, {5:saved})
  assert.equal(loaded.positionsById.get('1').rowSpan,16)
  assert.equal(inferBentoSize({...asset(1),width:100,height:10000},100).rowSpan,8)
})

test('a rightward tall-card swap starts inside the actual freed slot', () => {
  const layout = run([[1,0,10,2,16],[2,2,23,1,2],[3,0,30,1,4],[4,4,1,1,2]])
  const snapshot = startMasonryDrag(layout, '1')
  const target = pickMasonryDrop(snapshot, 112, 10 * 52)
  const plan = planMasonryDrop(snapshot, target)
  const swapped = plan.ordered.find(item => item.id === '2').box
  assert.deepEqual([swapped.col,swapped.row,swapped.rowSpan],[0,10,2])
  assertGrid(compactMasonryDrop(snapshot,plan).ordered,5)
})

test('origin release and ordinary release compact affected columns without moving unrelated cards', () => {
  const layout = run([[1,0,0,1,2],[2,0,7,1,3],[3,0,14,1,3],[4,4,9,1,3]])
  const snapshot = startMasonryDrag(layout, '1')
  const originPlan = planMasonryDrop(snapshot, pickMasonryDrop(snapshot,0,0))
  assert.equal(originPlan.ordered,layout.ordered)
  const origin = compactMasonryDrop(snapshot,originPlan)
  assert.deepEqual(snapshotSlotMapFromLayout(origin),{1:{col:0,row:0},2:{col:0,row:2},3:{col:0,row:5},4:{col:4,row:9}})
  const moved = compactMasonryDrop(snapshot,planMasonryDrop(snapshot,pickMasonryDrop(snapshot,112,0)))
  assert.deepEqual(snapshotSlotMapFromLayout(moved),{1:{col:1,row:0},2:{col:0,row:0},3:{col:0,row:3},4:{col:4,row:9}})
  assertGrid(origin.ordered,5)
  assertGrid(moved.ordered,5)
})

test('10,000 cards stay disjoint during replay', () => {
  const assets=Array.from({length:10000},(_,i)=>asset(i+1))
  const cardSizes=Object.fromEntries(assets.map(({id})=>[id,{customHeight:72+id*137%410,colSpan:id%19===0?3:id%8===0?2:1}]))
  const start=performance.now()
  const layout=computeMasonryLayout({assets,cardSizes,stageWidth:1090,scale:100,mediaDims:{}})
  const layoutMs=performance.now()-start
  assertGrid(layout.ordered,layout.colCount)
  const snap=startMasonryDrag(layout,'152')
  const times=[]
  const vertical=new Set()
  for(let i=0;i<50;i++){
    const target=pickMasonryDrop(snap,128+97*(i%7),snap.source.y+i*8)
    vertical.add(pickMasonryDrop(snap,128,snap.source.y+i*8).key)
    const now=performance.now()
    const move=planMasonryDrop(snap,target)
    times.push(performance.now()-now)
    if(i%10===0)assertGrid(move.ordered,layout.colCount)
  }
  times.sort((a,b)=>a-b)
  console.log(JSON.stringify({layoutMs, p50:times[25], p95:times[47], verticalUpdates:vertical.size}))
})

function measureInternalHoleRatio(items, colCount) {
  let maxRow = 0
  const rowCounts = new Map()
  for (const { box } of items) {
    maxRow = Math.max(maxRow, box.row + box.rowSpan)
    for (let r = box.row; r < box.row + box.rowSpan; r++) {
      rowCounts.set(r, (rowCounts.get(r) ?? 0) + box.colSpan)
    }
  }
  const coreRows = Math.max(0, maxRow - Math.min(maxRow, 6))
  if (coreRows === 0) return { ratio: 0, emptyRows: 0 }
  let emptyCells = 0
  let emptyRows = 0
  for (let r = 0; r < coreRows; r++) {
    const occ = rowCounts.get(r) ?? 0
    if (occ === 0) emptyRows++
    emptyCells += Math.max(0, colCount - occ)
  }
  return { ratio: emptyCells / (coreRows * colCount), emptyRows }
}

test('6 cols switching to 5 cols (with 2-col wide cards) compacts tightly without large holes or overlaps', () => {
  const assets = Array.from({ length: 36 }, (_, i) => ({
    ...asset(i + 1),
    width: i % 5 === 0 ? 1600 : 832,
    height: i % 5 === 0 ? 900 : 1210
  }))
  const bentoSizes = {}
  for (const a of assets) {
    if (a.id % 6 === 1) bentoSizes[a.id] = { colSpan: 2, rowSpan: 5 }
    else if (a.id % 9 === 0) bentoSizes[a.id] = { colSpan: 2, rowSpan: 8 }
  }
  const six = computeMasonryLayout({
    assets,
    stageWidth: 6 * 200 + 5 * 12,
    scale: 190,
    cardSizes: {},
    mediaDims: {},
    bentoSizes
  })
  assert.equal(six.colCount, 6)
  assertGrid(six.ordered, 6)

  // Toggle drawer -> shrink to 5 columns with only 6-col coordinates saved
  const scope = { 6: snapshotSlotMapFromLayout(six) }
  const five = computeMasonryLayout({
    assets,
    stageWidth: 5 * 200 + 4 * 12,
    scale: 190,
    cardSizes: {},
    mediaDims: {},
    bentoSizes,
    bentoScope: scope
  })
  assert.equal(five.colCount, 5)
  assertGrid(five.ordered, 5)
  const holes = measureInternalHoleRatio(five.ordered, 5)
  assert.equal(holes.emptyRows, 0)
  assert.ok(holes.ratio < 0.1, `expected tight 5-col layout (<10% internal holes), got ${(holes.ratio * 100).toFixed(1)}%`)

  // Abnormally sparse saved 5-col coordinates should auto-heal & compact tightly
  const sparseFiveScope = {
    5: Object.fromEntries(assets.map((a, idx) => [a.id, { col: idx % 4, row: idx * 7 }]))
  }
  const healed = computeMasonryLayout({
    assets,
    stageWidth: 5 * 200 + 4 * 12,
    scale: 190,
    cardSizes: {},
    mediaDims: {},
    bentoSizes,
    bentoScope: sparseFiveScope
  })
  assertGrid(healed.ordered, 5)
  const healedHoles = measureInternalHoleRatio(healed.ordered, 5)
  assert.equal(healedHoles.emptyRows, 0)
  assert.ok(healedHoles.ratio < 0.1, `expected healed layout (<10% internal holes), got ${(healedHoles.ratio * 100).toFixed(1)}%`)
})

test('portrait 832x1210 aspect ratio maps to proportional rowSpan across 1-col and 2-col cards', () => {
  const grid = gridGeometry(5 * 198 + 4 * 12, 190)
  const rows1 = matchRowSpanForColSpan(grid, 1, 832, 1210, 0)
  const rows2 = matchRowSpanForColSpan(grid, 2, 832, 1210, 0)
  assert.ok(rows1 >= 4 && rows1 <= 5, `expected 1-col portrait rowSpan 4..5, got ${rows1}`)
  assert.ok(rows2 >= 8 && rows2 <= 10, `expected 2-col portrait rowSpan 8..10 (not squashed 6), got ${rows2}`)

  const box2 = toCardBox({ col: 0, row: 0, colSpan: 2, rowSpan: rows2 }, grid)
  const actualAspect = box2.w / box2.h
  const naturalAspect = 832 / 1210
  assert.ok(Math.abs(actualAspect - naturalAspect) < 0.12, `expected close aspect match, actual=${actualAspect.toFixed(3)} vs natural=${naturalAspect.toFixed(3)}`)

  const inferred2 = inferBentoSize({ ...asset(1), width: 832, height: 1210 }, 190, { colSpan: 2 }, undefined, undefined, 12, grid, 0)
  assert.equal(inferred2.colSpan, 2)
  assert.equal(inferred2.rowSpan, rows2)
})

test('drawer width changes compact saved coordinates on each destination grid without altering preferences', () => {
  const assets = [1, 2, 3].map(asset)
  const bentoSizes = { 1: { colSpan: 2, rowSpan: 2 }, 2: { colSpan: 1, rowSpan: 2 }, 3: { colSpan: 1, rowSpan: 2 } }
  const bentoScope = {
    3: { 1: { col: 1, row: 4 }, 2: { col: 0, row: 8 }, 3: { col: 2, row: 12 } },
    4: { 1: { col: 1, row: 6 }, 2: { col: 0, row: 8 }, 3: { col: 3, row: 12 } }
  }
  const original = structuredClone(bentoScope)
  const inputs = { assets, scale: 100, cardSizes: {}, mediaDims: {}, bentoSizes, bentoScope }
  const normal = computeMasonryLayout({ ...inputs, stageWidth: 324 })
  assert.equal(normal.positionsById.get('1').row, 4)
  for (const stageWidth of [324, 436, 340, 324]) {
    const layout = computeMasonryLayout({ ...inputs, stageWidth, compactAdapted: true })
    assertGrid(layout.ordered, layout.colCount)
    assert.equal(layout.positionsById.get('1').row, 0)
    assert.equal(layout.positionsById.get('1').col, 0)
    const bottom = Math.max(...layout.ordered.map(({box}) => box.row + box.rowSpan))
    assert.equal(bottom, layout.colCount === 4 ? 2 : 4)
  }
  assert.deepEqual(bentoScope, original)
})

test('wide panoramic images (1672x756, 2400x800) never collapse below 112px media height and prefer 2-col spread', () => {
  const assets = [
    { ...asset(1), width: 1672, height: 756 },   // 2.21:1 ultrawide
    { ...asset(2), width: 1000, height: 1200 },  // portrait spacer
    { ...asset(3), width: 2400, height: 800 },   // 3.0:1 ultrawide
    { ...asset(4), width: 3200, height: 900 },   // adjacent ultrawide -> anti-clustering keeps 1-col with height floor
    { ...asset(5), width: 1200, height: 900 },   // 4:3 regular landscape
    { ...asset(6), width: 832, height: 1210 }    // portrait
  ]
  const cases = [
    { stageWidth: 320, scale: 140, showCaptions: false },   // 2-col narrow viewport
    { stageWidth: 680, scale: 160, showCaptions: false },   // 4-col compact
    { stageWidth: 980, scale: 160, showCaptions: true },    // 5-col with captions
    { stageWidth: 1120, scale: 200, showCaptions: false },  // 5-col standard
    { stageWidth: 1420, scale: 260, showCaptions: true },   // 5-col large
    { stageWidth: 560, scale: 100, showCaptions: false }    // 5-col dense small scale
  ]
  for (const cfg of cases) {
    const layout = computeMasonryLayout({
      assets,
      stageWidth: cfg.stageWidth,
      scale: cfg.scale,
      showCaptions: cfg.showCaptions,
      cardSizes: {},
      mediaDims: {}
    })
    assertGrid(layout.ordered, layout.colCount)
    const captionH = cfg.showCaptions ? MASONRY_CAPTION_HEIGHT : 0
    const floorRows = minImageRowSpan(layout, captionH)
    for (const { id, box } of layout.ordered) {
      const mediaH = box.h - captionH
      assert.ok(
        mediaH >= 112 && mediaH >= MIN_IMAGE_MEDIA_HEIGHT && box.rowSpan >= floorRows,
        `card ${id} at width=${cfg.stageWidth}/scale=${cfg.scale}/cap=${cfg.showCaptions} collapsed to mediaH=${mediaH} (rowSpan=${box.rowSpan}, floor=${floorRows})`
      )
    }
    const b1 = layout.positionsById.get('1')
    const b3 = layout.positionsById.get('3')
    const b4 = layout.positionsById.get('4')
    if (layout.colCount >= 3) {
      assert.equal(b1.colSpan, 2, `expected 1672x756 to expand to 2 cols at colCount=${layout.colCount}`)
      assert.equal(b3.colSpan, 2, `expected 2400x800 to expand to 2 cols at colCount=${layout.colCount}`)
      assert.equal(b4.colSpan, 1, `expected adjacent ultrawide card 4 to respect anti-clustering (colSpan=1)`)
    } else {
      assert.ok(b1.h - captionH >= 112, 'narrow viewport keeps >= 112px height')
    }
  }
})

test('manual bentoLayoutsV2 sizes keep strict precedence over ultrawide auto-promotion and image floor', () => {
  const assets = [
    { ...asset(1), width: 1672, height: 756 },
    { ...asset(2), width: 2400, height: 800 }
  ]
  const layout = computeMasonryLayout({
    assets,
    stageWidth: 980,
    scale: 160,
    cardSizes: {},
    mediaDims: {},
    bentoSizes: { 1: { colSpan: 1, rowSpan: 2 }, 2: { colSpan: 3, rowSpan: 4 } }
  })
  assertGrid(layout.ordered, layout.colCount)
  assert.equal(layout.positionsById.get('1').colSpan, 1)
  assert.equal(layout.positionsById.get('1').rowSpan, 2)
  assert.equal(layout.positionsById.get('2').colSpan, 3)
  assert.equal(layout.positionsById.get('2').rowSpan, 4)
})

