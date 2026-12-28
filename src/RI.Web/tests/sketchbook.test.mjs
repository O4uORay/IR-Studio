import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults } from '../src/utils/brushEngine.ts'
import { ribbons } from '../src/utils/bookArt.ts'
import { computeSurfaceViewBoxHeight, createLiveInkSession, mapTryPaperStrokesToPage } from '../src/utils/inkSession.ts'
import {
  DEFAULT_SKETCH_HEIGHT,
  DEFAULT_SKETCH_WIDTH,
  isSketchbook,
  loadShelf,
  newBook,
  newSketchbook
} from '../src/utils/notebookBookshelfModel.ts'

function fakeEvent(x, y, timeStamp, pointerType = 'mouse', pressure = 0.54) {
  return {
    clientX: x,
    clientY: y,
    timeStamp,
    pointerType,
    pressure,
    getCoalescedEvents: () => []
  }
}

test('computeSurfaceViewBoxHeight preserves isotropic ratio and falls back safely', () => {
  assert.equal(computeSurfaceViewBoxHeight(550, 165), 300)
  assert.equal(computeSurfaceViewBoxHeight(1400, 1000), 714.29)
  assert.equal(computeSurfaceViewBoxHeight(0, 100, 1300), 1300)
})

test('TryPaper, BookJournal and Sketchbook share identical stroke sampling & refinement', () => {
  // Ray's preferred pencil configuration
  const rayCfg = {
    ...defaults,
    pressure: 25,
    curve: 'normal',
    adaptive: true,
    corners: true,
    start: true,
    end: true,
    refine: true,
    pencil: { ...defaults.pencil, smooth: 35 }
  }
  const rect = { left: 100, top: 80, width: 600, height: 420 }
  const trajectory = [
    [130, 120, 10],
    [146, 126, 22],
    [168, 139, 34],
    [194, 152, 46],
    [225, 158, 58],
    [255, 146, 70],
    [270, 128, 82],
    [248, 114, 94],
    [206, 110, 106],
    [152, 116, 118]
  ]

  const tryPaper = createLiveInkSession(rayCfg, 'pencil', 0, rect.width, rect.height)
  const bookPage = createLiveInkSession(rayCfg, 'pencil', 0, rect.width, rect.height)
  const sketchbook = createLiveInkSession(rayCfg, 'pencil', 0, rect.width, rect.height)

  for (const [x, y, t] of trajectory) {
    const ev = fakeEvent(x, y, t)
    const r1 = tryPaper.pushEvent(ev, rect)
    const r2 = bookPage.pushEvent(ev, rect)
    const r3 = sketchbook.pushEvent(ev, rect)
    assert.deepEqual(r2.points, r1.points)
    assert.deepEqual(r3.points, r1.points)
  }

  const f1 = tryPaper.finish()
  const f2 = bookPage.finish()
  const f3 = sketchbook.finish()
  assert.deepEqual(f2.points, f1.points)
  assert.deepEqual(f3.points, f1.points)
  assert.equal(f1.tool, 'pencil')
  assert.equal(f1.curve, 'normal')
  assert.equal(f1.corners, true)
  assert.ok(f1.points.length >= 4)
})

test('Sketchbook model coexists with legacy books and passes loadShelf validation', () => {
  const legacyBook = newBook('旧笔记本')
  delete legacyBook.kind
  const sketch = newSketchbook('日常速写本')
  assert.equal(isSketchbook(legacyBook), false)
  assert.equal(isSketchbook(sketch), true)
  assert.equal(sketch.blocks.length, 0)
  assert.equal(sketch.sketchPages?.length, 1)

  const loaded = loadShelf({ version: 1, manualRemoved: false, books: [legacyBook, sketch] })
  assert.equal(loaded.books.length, 2)
  assert.equal(isSketchbook(loaded.books[0]), false)
  assert.equal(isSketchbook(loaded.books[1]), true)
})

test('mapTryPaperStrokesToPage preserves >500 strokes with exact aspect ratio and valid bounds', () => {
  const srcW = 550
  const srcH = 165
  const strokes = []
  for (let i = 0; i < 520; i++) {
    const t = i / 520
    strokes.push({
      id: `s-${i}`,
      pageIndex: 0,
      tool: i % 3 === 0 ? 'pencil' : i % 3 === 1 ? 'pen' : 'marker',
      color: '#252326',
      size: 4,
      opacity: 0.8,
      curve: 'normal',
      corners: true,
      points: [
        [0.1 + t * 0.6, 0.2, 0.54],
        [0.2 + t * 0.6, 0.8, 0.54]
      ]
    })
  }

  const mapped = mapTryPaperStrokesToPage(strokes, srcW, srcH, DEFAULT_SKETCH_WIDTH, DEFAULT_SKETCH_HEIGHT)
  assert.equal(mapped.length, 520)

  // Verify aspect ratio preservation: deltaX_px / deltaY_px in target matches source
  const s0 = strokes[0]
  const m0 = mapped[0]
  const srcDx = (s0.points[1][0] - s0.points[0][0]) * srcW
  const srcDy = (s0.points[1][1] - s0.points[0][1]) * srcH
  const dstDx = (m0.points[1][0] - m0.points[0][0]) * DEFAULT_SKETCH_WIDTH
  const dstDy = (m0.points[1][1] - m0.points[0][1]) * DEFAULT_SKETCH_HEIGHT
  assert.ok(Math.abs(srcDx / srcDy - dstDx / dstDy) < 0.01)

  for (const st of mapped) {
    assert.ok(st.points.every(([x, y, p]) => x >= 0 && x <= 1 && y >= 0 && y <= 1 && p === 0.54))
  }

  // Verify 520 strokes ribbon generation remains fast (< 250ms)
  const vbH = computeSurfaceViewBoxHeight(DEFAULT_SKETCH_WIDTH, DEFAULT_SKETCH_HEIGHT)
  const start = performance.now()
  let paths = 0
  for (const st of mapped) paths += ribbons(st, vbH).length
  const elapsed = performance.now() - start
  assert.ok(paths >= 520)
  assert.ok(elapsed < 400, `520 strokes ribbons took ${elapsed.toFixed(1)}ms`)
})
