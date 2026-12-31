import type { CardBox, GridGeometry, MasonryLayoutResult } from './masonryEngine.ts'

// Close short steps at multi-column landings without moving pinned or
// manually sized slots. All adjustments stay in integral rows so hit tests,
// resize and projection use exactly the same boxes as the renderer.
export function levelColumnSteps(
  ordered: MasonryLayoutResult['ordered'], grid: GridGeometry,
  caption: number, floor: number, maxRows: number, flexible: (id: string) => boolean
): boolean {
  const pitch = grid.rowUnit + grid.gap
  const lanes = Array.from({ length: grid.colCount }, () => ({ bottom: 0, run: [] as CardBox[] }))
  const canGrow = (tile: CardBox) =>
    tile.rowSpan < maxRows && pitch <= (tile.h - caption) * .40
  let moved = false
  for (const {id,asset,box} of ordered) {
    const auto = asset.kind === 'image' && flexible(id)
    const end = box.col + box.colSpan

    // If one side cannot take the entire step, the bridge can rise a row
    // when the other support can safely give one up. Its bottom stays put.
    if (auto && box.colSpan === 2 && canGrow(box)) {
      const a = lanes[box.col], b = lanes[box.col + 1]
      if (a.bottom !== b.bottom) {
        const short = a.bottom < b.bottom ? a : b
        const tall = a.bottom < b.bottom ? b : a
        let donor = tall.run.length - 1
        while (donor >= 0 && tall.run[donor].rowSpan <= floor) donor--
        if ((tall.bottom < box.row || donor >= 0) &&
            box.row - short.bottom > short.run.reduce((n, tile) => n + Number(canGrow(tile)), 0)) {
          if (tall.bottom === box.row) {
            tall.run[donor].rowSpan--
            tall.run[donor].h -= pitch
            tall.bottom--
            for (let i=donor+1; i<tall.run.length; i++) {
              tall.run[i].row--
              tall.run[i].y -= pitch
            }
          }
          box.row--
          box.y -= pitch
          box.rowSpan++
          box.h += pitch
          moved = true
        }
      }
    }

    for (let col = box.col; col < end; col++) {
      const lane = lanes[col], run = lane.run
      let missing = box.row - lane.bottom
      if (missing > 0) {
        // Distribute slack across contiguous automatic images, nearest first.
        // Each receives at most one extra row. No original is stretched.
        for (let i=run.length-1; i>=0 && missing>0; i--) {
          const tile = run[i]
          if (!canGrow(tile)) continue
          tile.rowSpan++
          tile.h += pitch
          missing--
          for (let j=i+1; j<run.length; j++) {
            run[j].row++
            run[j].y += pitch
            moved = true
          }
        }
        run.length = 0
      }
      if (auto && box.colSpan === 1) {
        if (run.length === maxRows) run.shift()
        run.push(box)
      } else run.length = 0
      lane.bottom = box.row + box.rowSpan
    }
  }
  return moved
}
