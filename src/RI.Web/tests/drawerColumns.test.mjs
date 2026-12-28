import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeMasonryLayout, fitDrawerLayout, drawerProjection } from '../src/utils/masonryEngine.ts'

const assets = Array.from({ length: 320 }, (_, i) => ({
  id: i+1, path: String(i+1), kind: i%7 ? 'image' : 'video', width: 240+i%5*310, height: 550
}))
for (const preserveInputOrder of [false, true]) {
  test('drawer resizing preserves Bento slots, spans and lookup maps, sorted=' + preserveInputOrder, () => {
    const base = computeMasonryLayout({ assets, stageWidth: 1280, scale: 230, cardSizes: {},
      mediaDims: {}, bentoSizes: { 2: { colSpan: 2, rowSpan: 5 } }, preserveInputOrder })
    for (const width of [810, 1070, 1420, 1280]) {
      const next = fitDrawerLayout(base, width)
      const projection = drawerProjection(base, width)
      assert.equal(projection.layout.totalHeight, next.totalHeight)
      for (const [i, entry] of base.ordered.entries()) {
        const projected = projection.item(entry)
        assert.deepEqual(projected, next.ordered[i])
        assert.deepEqual(projection.box(entry.id), projected.box)
        const bottom = projected.box.y + projected.box.h
        for (const y of [0, bottom - .1, bottom, bottom + .1, next.totalHeight]) {
          assert.equal(entry.box.y + entry.box.h > projection.threshold(y), bottom > y)
        }
      }
      assert.deepEqual(projection.materialize(), next)
      assert.equal(projection.layout.ordered, projection.materialize().ordered)
      assert.equal(next.colCount, base.colCount)
      assert.equal(next.ordered.length, assets.length)
      assert.ok(Math.abs((next.colWidth + next.gap) * next.colCount - next.gap - width) < .01)
      next.ordered.forEach(({ asset, id, box }, i) => {
        assert.equal(id, base.ordered[i].id)
        for (const key of ['col','row','colSpan','rowSpan']) assert.equal(box[key], base.ordered[i].box[key])
        assert.equal(next.positions.get(asset.path), box)
        assert.equal(next.positionsById.get(id), box)
        assert.ok(box.w > 0 && box.x + box.w <= width + .01 && box.y + box.h <= next.totalHeight + .01)
      })
    }
    assert.equal(drawerProjection(base, 200), undefined)
    assert.equal(fitDrawerLayout(base, 200), undefined)
  })
}
