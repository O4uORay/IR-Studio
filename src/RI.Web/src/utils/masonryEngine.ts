import { levelColumnSteps } from './fitMasonryGaps.ts'
import type { Asset, CardSizeOverride } from '../types'

export const MASONRY_GAP = 12
export const MASONRY_CAPTION_HEIGHT = 48
export const MAX_MANUAL_ROW_SPAN = 16
export const MIN_VIDEO_ROW_SPAN = 2
export const MIN_VIDEO_MEDIA_HEIGHT = 120
export const MIN_IMAGE_MEDIA_HEIGHT = 116
export const ULTRAWIDE_IMAGE_ASPECT = 1.95
const MAX_AUTOMATIC_ROW_SPAN = 8
export type BentoPosition = { col: number; row: number }
export type BentoSize = { colSpan: number; rowSpan: number }
export type BentoRect = BentoPosition & BentoSize
export type BentoCoordinates = Record<string, BentoPosition>
export type BentoScope = Record<string, BentoCoordinates>
// Geometry belongs to the slot. These two parallel ID lists capture the
// original input order and the current occupant of each slot, not file paths.
// Re-packing at another width therefore uses precisely the same slot template.
export type ManualSlots = {
  slots: number[]
  occupants: number[]
  // Free-space drops move a slot only at that particular column count.
  moves?: BentoScope
  overrides?: Record<string, BentoSize | null | 'inherited'>
}
export type BentoLayouts = { manual?: Record<string, ManualSlots>; sizes: Record<string, BentoSize | null>; scopes: Record<string, BentoScope> }
// Read-only adapter for v11 settings.
export type SlotMap = Record<string, { col: number; index: number; y?: number; span?: number }>
export type CardBox = BentoRect & { x: number; y: number; w: number; h: number }
export type GridGeometry = { colCount: number; colWidth: number; rowUnit: number; gap: number }
type LayoutItem = { asset: Asset; id: string; box: CardBox }
export type MasonryLayoutResult = GridGeometry & {
  manualSlots?: ManualSlots
  positions: Map<string, CardBox>
  positionsById: Map<string, CardBox>
  ordered: LayoutItem[]
  totalHeight: number
}
export type MasonryDropPlan = { swapId?:string; ordered: LayoutItem[]; placeholder: CardBox; totalHeight: number }
export type BentoCommit =
  | { size: { id: string; value: BentoSize | null } }
  | { colCount: number; coordinates: BentoCoordinates }
  | { exchange:ManualSlots; keepSaved:boolean }

// Positions belong to an explicit drag. Resizing must not replace any manual bucket.
export function applyBentoCommit(prev: BentoLayouts, scope: string, next: BentoCommit): BentoLayouts {
  if ('size' in next) {
    const {id,value}=next.size
    const updated={...prev,sizes:{...prev.sizes,[id]:value}}
    const state=prev.manual?.[scope]
    if(state){
      const idx=state.occupants.indexOf(+id)
      if(idx>=0 && (state.slots[idx]!==+id || Object.hasOwn(state.overrides??{},id))){
        const overrides={...state.overrides,[state.slots[idx]]:value}
        updated.manual={...prev.manual,[scope]:{...state,overrides}}
      }
    }
    return updated
  }
  if ('exchange' in next){
    const mask=next.keepSaved?prev.scopes:{...prev.scopes,[scope]:{}}
    return {...prev,scopes:mask,manual:{...prev.manual,[scope]:next.exchange}}
  }
  return {...clearBentoPositions(prev,scope),scopes:{...prev.scopes,[scope]:{[next.colCount]:next.coordinates}}}
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const integer = (n: unknown, fallback: number) => typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : fallback
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

export function gridGeometry(availableWidth: number, targetColWidth: number, gap = MASONRY_GAP,
  colCount = Math.max(1, Math.floor((availableWidth + gap) / (targetColWidth + gap)))): GridGeometry {
  const colWidth = (availableWidth - (colCount - 1) * gap) / colCount
  return { colCount, colWidth, rowUnit: Math.max(40, Math.round((colWidth - 2 * gap) / 3)), gap }
}

export function toCardBox(rect: BentoRect, grid: GridGeometry): CardBox {
  return { col: rect.col, row: rect.row, colSpan: rect.colSpan, rowSpan: rect.rowSpan,
    x: rect.col * (grid.colWidth + grid.gap), y: rect.row * (grid.rowUnit + grid.gap),
    w: rect.colSpan * (grid.colWidth + grid.gap) - grid.gap,
    h: rect.rowSpan * (grid.rowUnit + grid.gap) - grid.gap }
}

/** A fitted drawer keeps row/column order, so the original binary-search
 * index is valid in row space. Only project mounted cards on the input path.
 * Editing gestures can still request the full maps in destination pixels. */
export function drawerProjection(base: MasonryLayoutResult, width: number) {
  const grid = fittedGrid(base, width)
  if (!grid) return
  const oldPitch = base.rowUnit + base.gap
  const pitch = grid.rowUnit + grid.gap
  const rows = Math.floor((base.totalHeight + base.gap) / oldPitch)
  let full: MasonryLayoutResult | undefined
  const materialize = () => full ??= fitDrawerLayout(base, width)!
  const layout: MasonryLayoutResult = {
    ...grid, totalHeight: Math.max(0, rows * pitch - grid.gap),
    get ordered() { return materialize().ordered },
    get positions() { return materialize().positions },
    get positionsById() { return materialize().positionsById }
  }
  return {
    layout,
    materialize,
    // Bottoms are exact multiples of pitch minus gap. Preserve strict > at row boundaries.
    threshold: (y: number) => Math.floor((y + grid.gap) / pitch) * oldPitch - base.gap,
    item: (entry: LayoutItem) => ({ ...entry, box: toCardBox(entry.box, grid) }),
    box(id: string) {
      const slot = base.positionsById.get(id)
      return slot && toCardBox(slot, grid)
    }
  }
}

function fittedGrid(base: MasonryLayoutResult, width: number) {
  const grid = gridGeometry(width, base.colWidth, base.gap, base.colCount)
  return base.colCount > 1 && grid.colWidth < Math.min(120, base.colWidth) ? undefined : grid
}

/** Reuse the workspace's packing. Only a genuinely narrow viewport needs fewer lanes. */
export function fitDrawerLayout(base: MasonryLayoutResult, width: number): MasonryLayoutResult | undefined {
  const { gap } = base
  const grid = fittedGrid(base, width)
  if (!grid) return undefined
  if (grid.colWidth === base.colWidth) return base
  const positions = new Map<string, CardBox>()
  const positionsById = new Map<string, CardBox>()
  let rows = 0
  const ordered = base.ordered.map(({ asset, id, box: slot }) => {
    const box = toCardBox(slot, grid)
    positions.set(asset.path, box)
    positionsById.set(id, box)
    rows = Math.max(rows, slot.row + slot.rowSpan)
    return { asset, id, box }
  })
  return { ...grid, ordered, positions, positionsById, totalHeight: Math.max(0, rows * (grid.rowUnit + gap) - gap) }
}

function clampSize(size: BentoSize, colCount: number, minRows = 2): BentoSize {
  return {
    colSpan: clamp(integer(size.colSpan, 1), 1, colCount),
    rowSpan: clamp(integer(size.rowSpan, 3), Math.max(2, minRows), MAX_MANUAL_ROW_SPAN)
  }
}

/**
 * Video cards host a top metadata pill, centered play button and bottom scrub rail.
 * Guarantee a comfortable minimum rowSpan (>= 2 and >= 120px media height) regardless of extreme aspect ratios.
 */
export function minVideoRowSpan(grid: GridGeometry, captionHeight = 0): number {
  const minTotalHeight = MIN_VIDEO_MEDIA_HEIGHT + Math.max(0, captionHeight)
  const needed = Math.ceil((minTotalHeight + grid.gap) / (grid.rowUnit + grid.gap))
  return clamp(Math.max(MIN_VIDEO_ROW_SPAN, needed), MIN_VIDEO_ROW_SPAN, MAX_MANUAL_ROW_SPAN)
}

/**
 * Guarantee every auto-laid-out image card keeps a comfortable visual height (>= 116px media height)
 * so wide/panoramic shots never collapse into thin 1-col strips.
 */
export function minImageRowSpan(grid: GridGeometry, captionHeight = 0): number {
  const minTotalHeight = MIN_IMAGE_MEDIA_HEIGHT + Math.max(0, captionHeight)
  const needed = Math.ceil((minTotalHeight + grid.gap) / (grid.rowUnit + grid.gap))
  return clamp(Math.max(2, needed), 2, MAX_MANUAL_ROW_SPAN)
}

export function matchRowSpanForColSpan(
  grid: GridGeometry,
  colSpan: number,
  naturalWidth?: number,
  naturalHeight?: number,
  captionHeight = 0,
  maxRows = MAX_MANUAL_ROW_SPAN
): number | null {
  if (!positive(naturalWidth) || !positive(naturalHeight)) return null
  const aspect = naturalWidth / naturalHeight
  const clampedCols = clamp(integer(colSpan, 1), 1, Math.max(1, grid.colCount))
  const cardPixelWidth = clampedCols * (grid.colWidth + grid.gap) - grid.gap
  const targetMediaHeight = cardPixelWidth / aspect
  const targetCardHeight = targetMediaHeight + Math.max(0, captionHeight)
  return clamp(Math.round((targetCardHeight + grid.gap) / (grid.rowUnit + grid.gap)), 2, maxRows)
}

export function inferBentoSize(asset: Asset, targetWidth: number, old?: CardSizeOverride | null,
  dimensions?: { w: number; h: number }, legacySpan?: number, gap = MASONRY_GAP,
  actualGrid?: GridGeometry, captionHeight = 0): BentoSize {
  const w = asset.width || dimensions?.w
  const h = asset.height || dimensions?.h
  const aspect = positive(w) && positive(h) ? w / h : asset.kind === 'video' ? 16 / 9 : 1
  const reference = actualGrid ?? gridGeometry(targetWidth, targetWidth, gap)
  if (old == null && legacySpan == null && (asset.kind === 'image' || asset.kind === 'video' || asset.kind === 'audio'))
    return defaultMediaSize(asset, aspect, reference, captionHeight)
  if (old == null && legacySpan == null) return { colSpan: 1, rowSpan: aspect >= 1.2 ? 2 : 3 }
  const savedWidth = old?.customWidth
  const span = positive(savedWidth) ? Math.round((savedWidth + gap) / (reference.colWidth + gap))
    : old?.colSpan === 'full' ? Math.max(1, legacySpan ?? reference.colCount)
    : old?.colSpan ?? (old?.featured ? 2 : legacySpan ?? 1)
  const colSpan = clamp(integer(span, 1), 1, Math.max(actualGrid ? reference.colCount : 64, 1))
  const width = positive(savedWidth) ? Math.min(savedWidth, reference.colWidth * colSpan + gap * (colSpan - 1))
    : reference.colWidth * colSpan + gap * (colSpan - 1)
  const mediaHeight = positive(old?.customHeight) ? old.customHeight
    : positive(old?.heightRatio) ? width * old.heightRatio : width / aspect
  const totalHeight = mediaHeight + (positive(old?.customHeight) ? 0 : Math.max(0, captionHeight))
  const maxRows = positive(old?.customHeight) || (colSpan >= 2 && asset.kind !== 'video')
    ? MAX_MANUAL_ROW_SPAN : MAX_AUTOMATIC_ROW_SPAN
  const minRows = positive(old?.customHeight)
    ? 2
    : asset.kind === 'video'
      ? minVideoRowSpan(reference, captionHeight)
      : asset.kind === 'image'
        ? minImageRowSpan(reference, captionHeight)
        : 2
  return { colSpan, rowSpan: clamp(integer((totalHeight + gap) / (reference.rowUnit + gap), 3), minRows, maxRows) }
}

export function sizeFromEdit(current: BentoSize, patch: CardSizeOverride, grid: GridGeometry, caption: number): BentoSize {
  return clampSize({
    colSpan: positive(patch.customWidth) ? Math.round((patch.customWidth + grid.gap) / (grid.colWidth + grid.gap))
      : patch.colSpan === 'full' ? grid.colCount : patch.colSpan ?? (patch.featured ? 2 : current.colSpan),
    rowSpan: positive(patch.customHeight) ? Math.round((patch.customHeight + caption + grid.gap) / (grid.rowUnit + grid.gap))
      : current.rowSpan
  }, grid.colCount)
}

export function cardWidthPreset(asset: Asset, colSpan: 1 | 2, grid: GridGeometry,
  dimensions: { w: number; h: number } | undefined, captionHeight: number): BentoSize {
  const presetGrid = { ...grid, colCount: Math.max(grid.colCount, colSpan) }
  return { colSpan, rowSpan: inferBentoSize(asset, grid.colWidth, { colSpan }, dimensions, undefined,
    grid.gap, presetGrid, captionHeight).rowSpan }
}

export function clearBentoPositions(layouts: BentoLayouts, scope: string): BentoLayouts {
  const cleared={...layouts,scopes:{...layouts.scopes,[scope]:{}}}
  if(layouts.manual?.[scope]){
    cleared.manual={...layouts.manual}
    delete cleared.manual[scope]
  }
  return cleared
}

export function readBentoLayouts(raw: unknown): BentoLayouts {
  if (!raw || typeof raw !== 'object') return { sizes: {}, scopes: {} }
  const value = raw as Partial<BentoLayouts>
  const record = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
  const result:BentoLayouts={sizes:record(value.sizes)?value.sizes!:{},scopes:record(value.scopes)?value.scopes!:{}}
  if(record(value.manual)){
    const manual:Record<string,ManualSlots>={}
    for(const [scope,state] of Object.entries(value.manual!)){
      if(!state||!Array.isArray(state.slots)||!Array.isArray(state.occupants)||!state.slots.length||
        state.slots.length!==state.occupants.length||!state.slots.every(id=>Number.isSafeInteger(id)&&id>0))continue
      const ids=new Set(state.slots)
      if(ids.size!==state.slots.length||!state.occupants.every(id=>ids.delete(id)))continue
      manual[scope]=state
    }
    if(Object.keys(manual).length)result.manual=manual
  }
  return result
}

const overlapsX = (a: BentoRect, b: BentoRect) => a.col < b.col + b.colSpan && b.col < a.col + a.colSpan
const overlaps = (a: BentoRect, b: BentoRect) => overlapsX(a, b) && a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan
const same = (a: BentoRect, b: BentoRect) => a.col === b.col && a.row === b.row && a.colSpan === b.colSpan && a.rowSpan === b.rowSpan

/** Sparse rows with 32 columns per word. All collision boundaries are integral. */
class Cells {
  private readonly bands: number[][]
  readonly cols: number
  constructor(cols: number) {
    this.cols = cols
    this.bands = Array.from({ length: Math.ceil(cols / 32) }, () => [])
  }
  private mask(col: number, span: number, band: number) {
    const start = Math.max(0, col - band * 32)
    const end = Math.min(32, col + span - band * 32)
    return (-1 >>> (32 - (end - start))) << start
  }
  private blockedRow(rect: BentoRect) {
    let blocked = Infinity
    for (let band = rect.col >>> 5; band <= (rect.col + rect.colSpan - 1) >>> 5; band++) {
      const mask = this.mask(rect.col, rect.colSpan, band)
      const cells = this.bands[band]
      for (let row = rect.row; row < Math.min(blocked, rect.row + rect.rowSpan); row++) {
        if (cells[row] & mask) { blocked = row; break }
      }
    }
    return blocked
  }
  free(rect: BentoRect) {
    return this.blockedRow(rect) === Infinity
  }
  write(rect: BentoRect, occupied = true) {
    for (let band = rect.col >>> 5; band <= (rect.col + rect.colSpan - 1) >>> 5; band++) {
      const mask = this.mask(rect.col, rect.colSpan, band)
      const cells = this.bands[band]
      for (let row = rect.row; row < rect.row + rect.rowSpan; row++) {
        cells[row] = occupied ? cells[row] | mask : cells[row] & ~mask
      }
    }
  }
  first(size: BentoSize, from = 0, minCol = 0, endCol = this.cols, pairHeight?: readonly number[]): BentoRect {
    const rect = { colSpan: size.colSpan, rowSpan: size.rowSpan, col: minCol, row: from }
    while (true) {
      let next = Infinity
      let bestCol = -1
      let bestDifference = Infinity
      for (let col = minCol; col <= endCol - size.colSpan; col++) {
        rect.col = col
        const blocked = this.blockedRow(rect)
        if (blocked === Infinity) {
          if (!pairHeight) return rect
          const difference = Math.abs(pairHeight[col] - pairHeight[col + 1])
          if (difference < bestDifference) { bestDifference = difference; bestCol = col }
        } else next = Math.min(next, blocked + 1)
      }
      if (bestCol !== -1) return { ...rect, col: bestCol }
      rect.row = next
    }
  }
  /** Contiguous empty rows directly above (col, row), capped by maxProbe. */
  gapAbove(col: number, row: number, maxProbe = 8): number {
    if (row <= 0) return 0
    const band = col >>> 5
    const mask = 1 << (col & 31)
    const cells = this.bands[band]
    const stop = Math.max(0, row - maxProbe)
    let gap = 0
    for (let r = row - 1; r >= stop; r--) {
      if (cells[r] & mask) break
      gap++
    }
    return gap
  }
  /** Contiguous empty rows strictly below (col, startRow), up to limitRow; returns -1 if open to limitRow. */
  enclosedHeightAt(col: number, startRow: number, limitRow: number): number {
    const band = col >>> 5
    const mask = 1 << (col & 31)
    const cells = this.bands[band]
    let r = startRow
    while (r < limitRow) {
      if (cells[r] & mask) return r - startRow
      r++
    }
    return -1
  }
  /** Void penalty directly beneath a candidate placement; heavily penalizes unfillable slivers (< minCardRow). */
  voidPenaltyUnder(col: number, colSpan: number, row: number, minCardRow: number): { sliverCells: number; totalVoid: number; cost: number } {
    if (row <= 0) return { sliverCells: 0, totalVoid: 0, cost: 0 }
    let sliverCells = 0
    let totalVoid = 0
    let cost = 0
    for (let c = col; c < col + colSpan; c++) {
      const gap = this.gapAbove(c, row, 10)
      if (gap === 0) continue
      totalVoid += gap
      if (gap < minCardRow) {
        sliverCells += gap
        cost += 140 * gap
      } else {
        cost += 16 * gap
      }
    }
    return { sliverCells, totalVoid, cost }
  }
  /**
   * Flat-landing / minimum-void slot selector for multi-column cards (GALLERY-O):
   * Scans all feasible columns across [earliestRow .. earliestRow + lookRows] so wide cards
   * seek flush adjacent column pairs instead of carving permanent 1-row unfillable cliffs.
   */
  bestFit(
    size: BentoSize,
    from = 0,
    minCol = 0,
    endCol = this.cols,
    minCardRow = 2,
    lookRows = 2,
    pairHeight?: readonly number[]
  ): BentoRect {
    const earliest = this.first(size, from, minCol, endCol, pairHeight)
    if (size.colSpan <= 1 || endCol - minCol <= size.colSpan) return earliest

    let best = earliest
    let bestScore = Infinity
    const maxRow = earliest.row + Math.max(0, lookRows)

    for (let r = earliest.row; r <= maxRow; r++) {
      const rowPenalty = (r - earliest.row) * 24
      if (rowPenalty >= bestScore) break
      for (let col = minCol; col <= endCol - size.colSpan; col++) {
        const cand: BentoRect = { col, row: r, colSpan: size.colSpan, rowSpan: size.rowSpan }
        if (!this.free(cand)) continue
        const vp = this.voidPenaltyUnder(col, size.colSpan, r, minCardRow)
        const pairPenalty = pairHeight ? Math.abs(pairHeight[col] - pairHeight[col + 1]) * 4 : 0
        const score = vp.cost + rowPenalty + pairPenalty + col * 0.1
        if (score < bestScore) {
          bestScore = score
          best = cand
          if (vp.cost === 0 && r === earliest.row && pairPenalty === 0) return best
        }
      }
    }
    return best
  }
}

function order(a: LayoutItem, b: LayoutItem) {
  return a.box.row - b.box.row || a.box.col - b.box.col
}

// Spread emphasis across sequential library IDs without depending on list length,
// filters or neighbours. Explicit sizes and legacy spans never enter this path.
function defaultMediaSize(asset: Asset, aspect: number, grid: GridGeometry, caption: number): BentoSize {
  if (asset.kind === 'audio') return { colSpan: 1, rowSpan: 3 }
  const video = asset.kind === 'video'
  const floor = video ? minVideoRowSpan(grid, caption) : minImageRowSpan(grid, caption)
  const rank = (Math.imul(asset.id ^ (asset.id >>> 16), 0x9e3779b1) >>> 0) / 0x100000000
  const panorama = !video && aspect >= ULTRAWIDE_IMAGE_ASPECT
  // Stable per asset. Keep most landscape videos wide without spanning every image.
  const wideThreshold = video ? .25 : panorama && grid.colCount >= 3 ? .55 : .60
  const wide = grid.colCount >= 2 && aspect >= 1.2 && rank >= wideThreshold
  const colSpan = wide ? 2 : 1
  const width = colSpan * (grid.colWidth + grid.gap) - grid.gap
  const ideal = (width / aspect + caption + grid.gap) / (grid.rowUnit + grid.gap)
  let rows = 3
  if (aspect < .95) {
    // Vary rounding near the natural height. Keep long art within the existing cap.
    rows = Math.max(4, Math.round(ideal + (rank - .5) * 1.5))
  } else if (wide) {
    rows = clamp(Math.round(ideal), 3, 5)
    if (aspect < 1.85 && rank >= .94) rows = 5
  }
  return { colSpan, rowSpan: clamp(rows, floor, MAX_AUTOMATIC_ROW_SPAN) }
}

// Warm the inspector pair first. With a large library the less common
// sidebar combinations only enter the LRU after the user visits them.
export function drawerWarmWidths(widths: readonly number[], current: number, count: number) {
  const masks = count > 512 ? [2] : [2, 1, 3]
  return [...new Set(masks.map(mask => widths[current ^ mask]))]
    .filter(width => width > 0 && width !== widths[current])
}

// In one generation assets, saved slots, fit, captions and dimensions are fixed.
// At a given stage width the slider only changes the initial column count:
// inferBentoSize uses the actual grid, including for manual span overrides.
// Keep a single column variant per width, never 13 full slider snapshots.
export function createMasonryLayoutCache<T>(build: (width: number, scale: number) => T) {
  const buckets = new Map<number, { columns: number; value: T }>()
  function get(width: number, scale = width) {
    const key = Math.round(width)
    const hit = buckets.get(key)
    if (!hit || hit.columns !== gridGeometry(key, scale).colCount) return
    buckets.delete(key)
    buckets.set(key, hit)
    return hit.value
  }
  return {
    get,
    warm(width: number, scale = width) {
      const key = Math.round(width)
      const existing = get(key, scale)
      if (existing !== undefined) return existing
      const value = build(key, scale)
      buckets.delete(key)
      if (buckets.size === 4) buckets.delete(buckets.keys().next().value!)
      buckets.set(key, { columns: gridGeometry(key, scale).colCount, value })
      return value
    }
  }
}

export function computeMasonryLayout({
  assets, stageWidth, scale, showCaptions = false, cardSizes, mediaDims, slotMap, bentoSizes, bentoScope, compactAdapted = false, preserveInputOrder = false, preferSaved=false, fillGaps = false, cardFitModes, gap = MASONRY_GAP
}: {
  assets: Asset[]; stageWidth: number; scale: number; showCaptions?: boolean
  cardSizes: Record<string, CardSizeOverride>; mediaDims: Record<string, { w: number; h: number }>
  preferSaved?:boolean; fillGaps?: boolean; cardFitModes?: Record<string, 'cover' | 'contain'>
  slotMap?: SlotMap; bentoSizes?: BentoLayouts['sizes']; bentoScope?: BentoScope; compactAdapted?: boolean; preserveInputOrder?: boolean; gap?: number
}): MasonryLayoutResult {
  let grid = gridGeometry(stageWidth, scale, gap)
  const captionHeight = showCaptions ? MASONRY_CAPTION_HEIGHT : 0
  const createItems = () => assets.map((asset, index) => {
    const id = String(asset.id)
    const legacy = slotMap?.[id]
    const override = bentoSizes?.[id]
    const size = override != null ? clampSize(override, grid.colCount) : inferBentoSize(asset, scale,
      override === null ? null : cardSizes[id], mediaDims[id], override === null ? undefined : legacy?.span,
      gap, grid, captionHeight)
    return { asset, id, size, legacy, index }
  })
  let items = createItems()
  if (grid.colCount > 2 && grid.colCount % 2 && items.length &&
      items.filter(item => item.size.colSpan === 2).length * 5 >= items.length * 3) {
    grid = gridGeometry(stageWidth, scale, gap, grid.colCount - 1)
    items = createItems()
  }
  const saved = bentoScope?.[grid.colCount]

  const buildResult = (rectsByItem: Map<string, BentoRect>): MasonryLayoutResult => {
    const positions = new Map<string, CardBox>()
    const positionsById = new Map<string, CardBox>()
    const ordered: LayoutItem[] = []
    let rows = 0
    for (const item of items) {
      const rect = rectsByItem.get(item.id)
      if (!rect) continue
      const box = toCardBox(rect, grid)
      positions.set(item.asset.path, box)
      positionsById.set(item.id, box)
      ordered.push({ asset: item.asset, id: item.id, box })
      rows = Math.max(rows, rect.row + rect.rowSpan)
    }
    ordered.sort(order)
    // Operate on transient slots only. The maps above reference the same boxes.
    if (fillGaps && grid.colCount > 1) {
      const shifted = levelColumnSteps(ordered, grid, captionHeight, minImageRowSpan(grid, captionHeight),
        MAX_AUTOMATIC_ROW_SPAN, id => !saved?.[id] && !slotMap?.[id] && !bentoSizes?.[id] &&
          !cardSizes[id] && cardFitModes?.[id] !== 'contain')
      if (shifted) ordered.sort(order)
    }
    return { ...grid, ordered, positions, positionsById, totalHeight: Math.max(0, rows * (grid.rowUnit + gap) - gap) }
  }

  // Determine minimum 1-col card height present in this folder so we know which small gaps are genuinely unfillable
  // (e.g. 1-row slivers are always unfillable; 2-row gaps are also unfillable when minImageRowSpan === 3 or arrangeByResolution).
  const computeMinOneColRow = (list: readonly { size: BentoSize }[]): number => {
    let minR = Infinity
    for (let i = 0; i < list.length; i++) {
      if (list[i].size.colSpan === 1 && list[i].size.rowSpan < minR) {
        minR = list[i].size.rowSpan
        if (minR <= 2) return 2
      }
    }
    return Number.isFinite(minR) ? minR : 2
  }

  /**
   * Zero-distortion local 2-opt sliver sealer (GALLERY-O):
   * Eliminates residual enclosed unfillable gaps (height < minCardRow, e.g. 1-row strips above 2-col cards)
   * by swapping the 1-col card directly above the sliver (rowSpan = h) with a nearby 1-col card (rowSpan = h + gap)
   * whose column can cleanly absorb the shorter card without creating any new interior hole.
   * Preserves every image's exact natural rowSpan (0% stretch, 0% crop).
   */
  const sealResidualSlivers = <T extends { rect: BentoRect; orderIndex?: number }>(
    cells: Cells,
    placed: T[],
    minCardRow: number,
    maxRowDist: number,
    maxIndexDist: number,
    protectTopLeft: boolean
  ) => {
    if (grid.colCount <= 1 || placed.length < 4 || placed.length > 2500) return

    const colBottoms = new Array<number>(grid.colCount).fill(0)
    const updateBottoms = () => {
      colBottoms.fill(0)
      for (const p of placed) {
        const end = p.rect.row + p.rect.rowSpan
        for (let c = p.rect.col; c < p.rect.col + p.rect.colSpan; c++) {
          if (end > colBottoms[c]) colBottoms[c] = end
        }
      }
    }

    const maxPasses = Math.min(48, Math.ceil(placed.length / 4))
    for (let pass = 0; pass < maxPasses; pass++) {
      let swappedAny = false
      updateBottoms()
      // Index 1-col placed cards by column for fast lookup
      const byCol: T[][] = Array.from({ length: grid.colCount }, () => [])
      for (const p of placed) {
        if (p.rect.colSpan === 1) byCol[p.rect.col].push(p)
      }
      for (let c = 0; c < grid.colCount; c++) {
        byCol[c].sort((a, b) => a.rect.row - b.rect.row)
      }

      for (let col = 0; col < grid.colCount; col++) {
        const colItems = byCol[col]
        for (let i = 0; i < colItems.length; i++) {
          const cardA = colItems[i]
          if (protectTopLeft && cardA.rect.row === 0 && cardA.rect.col === 0) continue
          const aEnd = cardA.rect.row + cardA.rect.rowSpan
          if (aEnd >= colBottoms[col]) continue
          // Measure enclosed empty sliver directly below cardA
          const gap = cells.enclosedHeightAt(col, aEnd, colBottoms[col])
          if (gap <= 0 || gap >= minCardRow) continue

          const targetRowSpan = cardA.rect.rowSpan + gap
          let bestB: T | null = null
          let bestChain: T[] | null = null
          let bestDist = Infinity

          for (let bCol = 0; bCol < grid.colCount; bCol++) {
            const bColItems = byCol[bCol]
            for (let j = 0; j < bColItems.length; j++) {
              const cardB = bColItems[j]
              if (cardB === cardA || cardB.rect.rowSpan !== targetRowSpan) continue
              if (protectTopLeft && cardB.rect.row === 0 && cardB.rect.col === 0) continue
              const rowDist = Math.abs(cardB.rect.row - cardA.rect.row)
              if (rowDist > maxRowDist) continue
              if (maxIndexDist < Infinity && cardA.orderIndex !== undefined && cardB.orderIndex !== undefined) {
                if (Math.abs(cardB.orderIndex - cardA.orderIndex) > maxIndexDist) continue
              }

              // Check whether replacing cardB with shorter cardA (by `gap` rows) is hole-free:
              // All 1-col cards stacked below cardB in bCol must slide cleanly up by `gap` rows to column bottom
              // (or into an existing 0-sliver flush boundary without hitting any 2-col obstacle).
              const bEnd = cardB.rect.row + cardB.rect.rowSpan
              let canAbsorb = false
              const shiftChain: T[] = []
              if (bEnd >= colBottoms[bCol]) {
                // cardB is at the very bottom of bCol -> zero interior hole created!
                canAbsorb = true
              } else if (bCol !== col) {
                // Check contiguous 1-col tail from cardB downward to colBottoms[bCol]
                let cursorRow = bEnd
                let blockedByWide = false
                for (let k = j + 1; k < bColItems.length; k++) {
                  const nextCard = bColItems[k]
                  if (nextCard.rect.row !== cursorRow) {
                    blockedByWide = true
                    break
                  }
                  shiftChain.push(nextCard)
                  cursorRow = nextCard.rect.row + nextCard.rect.rowSpan
                }
                if (!blockedByWide && cursorRow >= colBottoms[bCol]) {
                  canAbsorb = true
                }
              }

              if (canAbsorb && rowDist < bestDist) {
                bestDist = rowDist
                bestB = cardB
                bestChain = shiftChain
              }
            }
          }

          if (bestB && bestChain) {
            const aRect = cardA.rect
            const bRect = bestB.rect
            // Clear old footprints
            cells.write(aRect, false)
            cells.write(bRect, false)
            for (const s of bestChain) cells.write(s.rect, false)

            // Apply zero-distortion swap: B fills A + sliver exactly; A moves to B's top; tail slides up by `gap`
            const newB: BentoRect = { col: aRect.col, row: aRect.row, colSpan: 1, rowSpan: bRect.rowSpan }
            const newA: BentoRect = { col: bRect.col, row: bRect.row, colSpan: 1, rowSpan: aRect.rowSpan }
            const newChain = bestChain.map(s => ({ ...s.rect, row: s.rect.row - gap }))

            const allFree = cells.free(newB) && cells.free(newA) && newChain.every(r => cells.free(r))
            if (allFree) {
              bestB.rect = newB
              cardA.rect = newA
              cells.write(newB, true)
              cells.write(newA, true)
              for (let k = 0; k < bestChain.length; k++) {
                bestChain[k].rect = newChain[k]
                cells.write(newChain[k], true)
              }
              swappedAny = true
              break
            } else {
              // Rollback safely
              cells.write(aRect, true)
              cells.write(bRect, true)
              for (const s of bestChain) cells.write(s.rect, true)
            }
          }
        }
        if (swappedAny) break
      }
      if (!swappedAny) break
    }
  }

  // Only honor explicitly placed cells at the width they were saved for.
  // At a different column count carry forward the user's reading order,
  // then use the same packing and animation as all other sort modes.
  if (preserveInputOrder && !(preferSaved && saved && Object.keys(saved).length)) {
    if(preferSaved)items=manualReadingOrder(items,grid,bentoScope,slotMap).items
    // Strict-order 2D Dense Waterfall (GALLERY-O, date / created / name / size / recent):
    // 1) Never forces cards to float above open columns (always rests on the highest open slot via exact sizeCursors).
    // 2) For multi-col cards, prefers flat flush column pairs (bestFit) and checks up to 4 immediately following
    //    1-col items to level cliffs or seal pockets underneath — preserving strict date/name locality (max jump <= 12)
    //    while eliminating both floating gaps and 1-row cliff slivers.
    // 3) Strictly O(N) on 10,000+ card libraries.
    const cells = new Cells(grid.colCount)
    const slots = new Map<string, BentoRect>()
    const placedStrict: Array<{ item: typeof items[number]; rect: BentoRect; orderIndex: number }> = []
    const sizeCursors = new Map<number, number>()
    const sizeKeyOf = (colSpan: number, rowSpan: number) => (colSpan << 5) | rowSpan
    const minCardRow = computeMinOneColRow(items)
    const isLarge = items.length > 2500

    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      if (slots.has(item.id)) continue
      const { colSpan, rowSpan } = item.size
      const key = sizeKeyOf(colSpan, rowSpan)
      const cursor = sizeCursors.get(key) ?? 0

      if (colSpan <= 1) {
        const best = cells.first(item.size, cursor)
        sizeCursors.set(key, best.row)
        cells.write(best)
        slots.set(item.id, best)
        placedStrict.push({ item, rect: best, orderIndex: index })
        continue
      }

      let best = cells.bestFit(item.size, cursor, 0, grid.colCount, minCardRow, isLarge ? 1 : 2)

      // Before landing a 2-col card on an uneven support, check up to 5 immediately following 1-col cards
      // to seal pockets or raise a cliff column underneath so zero void is buried!
      if (!isLarge && best.row > 0) {
        for (let attempt = 0; attempt < 3; attempt++) {
          const vp = cells.voidPenaltyUnder(best.col, colSpan, best.row, minCardRow)
          if (vp.totalVoid === 0) break

          // Find a column under `best` that has an empty gap directly above `best.row`
          let targetCol = -1
          let targetGap = 0
          for (let c = best.col; c < best.col + colSpan; c++) {
            const g = cells.gapAbove(c, best.row, MAX_MANUAL_ROW_SPAN)
            if (g > 0 && (targetCol < 0 || g < targetGap)) {
              targetCol = c
              targetGap = g
            }
          }
          if (targetCol < 0) break
          const gapStart = best.row - targetGap

          // Pick best 1-col candidate among the next 5 items (strictly local sort order)
          let pickIdx = -1
          let pickScore = Infinity
          const endIdx = Math.min(items.length, index + 6)
          for (let next = index + 1; next < endIdx; next++) {
            const cand = items[next]
            if (cand.size.colSpan !== 1 || slots.has(cand.id)) continue
            const candRect: BentoRect = { col: targetCol, row: gapStart, colSpan: 1, rowSpan: cand.size.rowSpan }
            if (!cells.free(candRect)) continue

            // Exact seal under best (gapStart + rowSpan === best.row) is gold!
            if (targetGap >= minCardRow && cand.size.rowSpan <= targetGap) {
              const rem = targetGap - cand.size.rowSpan
              const remPen = rem === 0 ? 0 : rem < minCardRow ? 220 : 25 + rem * 3
              const score = remPen + (next - index) * 0.5
              if (score < pickScore) { pickScore = score; pickIdx = next }
            } else if (targetGap < minCardRow) {
              // Raising a cliff column: prefer matching an adjacent column's top to create a flush landing!
              const newTop = gapStart + cand.size.rowSpan
              const flushLeft = targetCol > 0 && cells.gapAbove(targetCol - 1, newTop, 1) === 0 && cells.free({ col: targetCol - 1, row: newTop, colSpan: 1, rowSpan: 1 })
              const flushRight = targetCol + 1 < grid.colCount && cells.gapAbove(targetCol + 1, newTop, 1) === 0 && cells.free({ col: targetCol + 1, row: newTop, colSpan: 1, rowSpan: 1 })
              const score = (flushLeft || flushRight ? 5 : 40) + (next - index) * 1.5
              if (score < pickScore) { pickScore = score; pickIdx = next }
            }
          }
          if (pickIdx < 0 || pickScore >= 200) break
          const chosen = items[pickIdx]
          const fillRect: BentoRect = { col: targetCol, row: gapStart, colSpan: 1, rowSpan: chosen.size.rowSpan }
          cells.write(fillRect)
          slots.set(chosen.id, fillRect)
          placedStrict.push({ item: chosen, rect: fillRect, orderIndex: pickIdx })
          best = cells.bestFit(item.size, cursor, 0, grid.colCount, minCardRow, 2)
        }
      }

      sizeCursors.set(key, Math.max(cursor, best.row - (isLarge ? 1 : 2)))
      cells.write(best)
      slots.set(item.id, best)
      placedStrict.push({ item, rect: best, orderIndex: index })
    }

    // Tightly bounded local 2-opt sliver polish (stays within ~1 visual row of original sort neighborhood)
    if (!isLarge) {
      sealResidualSlivers(cells, placedStrict, minCardRow, 5, 6, true)
    }
    const finalSlots = new Map<string, BentoRect>(placedStrict.map(p => [p.item.id, p.rect]))
    return buildResult(finalSlots)
  }

  // High-utilization Dense 2D Bin Packing + Zero-Sliver Lookahead + Bounded 2-Opt Polish (GALLERY-O):
  // - Flat-landing bestFit for multi-column cards eliminates 1-row cliff slivers proactively.
  // - Caps preserveVisualOrder's orderRowFloor by minColBottom so odd drawer switches (6 -> 5 cols)
  //   NEVER leave tall vertical chasms on the rightmost column.
  // - Exact-fit lookahead avoids stuffing a 1x2 card into a 1x3 pocket when a 1x3 card is right behind it.
  // - Zero-distortion 2-opt sliver sealer removes residual unfillable strips without stretching or cropping.
  // - Strictly O(N) on large libraries (10,000 cards < 40ms).
  const packCompact = (sourceItems: typeof items, preserveVisualOrder = false): Map<string, BentoRect> => {
    const cells = new Cells(grid.colCount)
    const placed: Array<{ item: typeof items[number]; rect: BentoRect; orderIndex: number }> = []
    const sizeCursors = new Map<number, number>()
    const columnBottoms = Array<number>(grid.colCount).fill(0)
    const minCardRow = computeMinOneColRow(sourceItems)
    const isLarge = sourceItems.length > 2500
    const lookahead = isLarge || grid.colCount <= 1 ? 0 : (preserveVisualOrder ? 10 : 18)
    let orderRowFloor = 0

    const sizeKeyOf = (colSpan: number, rowSpan: number) => (colSpan << 5) | rowSpan
    const minColBottom = () => {
      let m = columnBottoms[0]
      for (let c = 1; c < grid.colCount; c++) if (columnBottoms[c] < m) m = columnBottoms[c]
      return m
    }

    const commitPlacement = (idx: number, rect: BentoRect) => {
      const item = sourceItems[idx]
      cells.write(rect)
      for (let col = rect.col; col < rect.col + rect.colSpan; col++) {
        columnBottoms[col] = Math.max(columnBottoms[col], rect.row + rect.rowSpan)
      }
      if (preserveVisualOrder) {
        // Keep top-left reading order stable across drawer toggles, while never blocking empty columns
        // or recent interior pockets right above the active frontier.
        orderRowFloor = Math.min(minColBottom(), Math.max(orderRowFloor, Math.max(0, rect.row - 6)))
      }
      placed.push({ item, rect, orderIndex: idx })
    }

    const done = new Uint8Array(sourceItems.length)
    let head = 0
    let consecutiveBackfills = 0

    while (head < sourceItems.length) {
      while (head < sourceItems.length && done[head]) head++
      if (head >= sourceItems.length) break

      const primary = sourceItems[head]
      const key = sizeKeyOf(primary.size.colSpan, primary.size.rowSpan)
      const pairHeight = primary.asset.kind === 'video' && primary.size.colSpan === 2 ? columnBottoms : undefined
      const baseCursor = sizeCursors.get(key) ?? 0
      const startRow = preserveVisualOrder ? Math.max(baseCursor, orderRowFloor) : baseCursor
      const rect = primary.size.colSpan >= 2
        ? cells.bestFit(primary.size, startRow, 0, grid.colCount, minCardRow, isLarge ? 1 : 2, pairHeight)
        : cells.first(primary.size, startRow, 0, grid.colCount, pairHeight)

      // Dense lookahead before committing:
      if (lookahead > 0 && consecutiveBackfills < 6) {
        if (primary.size.colSpan >= 2) {
          // If landing this 2-col card creates ANY void beneath it, look ahead for a 1-col card that levels the floor
          // or cleanly fills an earlier pocket without leaving an unfillable sliver.
          const vp = cells.voidPenaltyUnder(rect.col, rect.colSpan, rect.row, minCardRow)
          if (vp.totalVoid > 0) {
            let bestIdx = -1
            let bestRect: BentoRect | null = null
            let bestScore = Infinity
            let inspected = 0
            for (let j = head + 1; j < sourceItems.length && inspected < lookahead; j++) {
              if (done[j]) continue
              inspected++
              const cand = sourceItems[j]
              if (cand.size.colSpan !== 1) continue
              const cKey = sizeKeyOf(1, cand.size.rowSpan)
              const cStart = preserveVisualOrder ? Math.max(sizeCursors.get(cKey) ?? 0, orderRowFloor) : (sizeCursors.get(cKey) ?? 0)
              const cRect = cells.first(cand.size, cStart, 0, grid.colCount)
              if (cRect.row + cRect.rowSpan > rect.row) continue

              // Strongly prefer leveling a column directly underneath `rect`, especially an exact match!
              const underWide = cRect.col >= rect.col && cRect.col < rect.col + rect.colSpan
              const remUnder = underWide ? rect.row - (cRect.row + cRect.rowSpan) : -1
              const enclosedH = cells.enclosedHeightAt(cRect.col, cRect.row, columnBottoms[cRect.col])
              const remEnclosed = enclosedH > 0 ? enclosedH - cRect.rowSpan : -1
              const createsSliver =
                (remUnder > 0 && remUnder < minCardRow) ||
                (remEnclosed > 0 && remEnclosed < minCardRow)
              const exactSeal = remUnder === 0 || remEnclosed === 0
              const score =
                (createsSliver ? 500 : 0) +
                (exactSeal ? 0 : 40) +
                (underWide ? 0 : 80) +
                cRect.row * 4 +
                inspected * 0.5
              if (score < bestScore) {
                bestScore = score
                bestIdx = j
                bestRect = cRect
              }
            }
            if (bestIdx >= 0 && bestRect && bestScore < 400) {
              done[bestIdx] = 1
              commitPlacement(bestIdx, bestRect)
              consecutiveBackfills++
              continue
            }
          }
        } else {
          // 1-col card landing inside an enclosed pocket: if it would leave an unfillable sliver (< minCardRow),
          // check lookahead for an exact-fit (or non-sliver) 1-col card first!
          const enclosedH = cells.enclosedHeightAt(rect.col, rect.row, columnBottoms[rect.col])
          const rem = enclosedH > 0 ? enclosedH - primary.size.rowSpan : 0
          if (enclosedH > 0 && rem > 0 && rem < minCardRow) {
            let bestIdx = -1
            let inspected = 0
            for (let j = head + 1; j < sourceItems.length && inspected < lookahead; j++) {
              if (done[j]) continue
              inspected++
              const cand = sourceItems[j]
              if (cand.size.colSpan !== 1) continue
              if (cand.size.rowSpan === enclosedH) {
                bestIdx = j
                break
              }
              if (bestIdx < 0 && cand.size.rowSpan <= enclosedH - minCardRow) {
                bestIdx = j
              }
            }
            if (bestIdx >= 0) {
              const cand = sourceItems[bestIdx]
              const exactRect: BentoRect = { col: rect.col, row: rect.row, colSpan: 1, rowSpan: cand.size.rowSpan }
              if (cells.free(exactRect)) {
                done[bestIdx] = 1
                commitPlacement(bestIdx, exactRect)
                consecutiveBackfills++
                continue
              }
            }
          }
        }
      }

      // Advance lossless monotonic cursor (for large 2-col cards with lookRows=1, stay 1 row behind rect.row to stay lossless & O(N))
      if (!pairHeight && startRow === baseCursor) {
        if (primary.size.colSpan === 1) {
          sizeCursors.set(key, rect.row)
        } else if (isLarge) {
          sizeCursors.set(key, Math.max(baseCursor, rect.row - 1))
        }
      }
      done[head] = 1
      consecutiveBackfills = 0
      commitPlacement(head, rect)
    }

    // Bounded O(N) upward pocket backfill (skips moves that would create a new unfillable sliver)
    if (grid.colCount > 1 && placed.length >= 4) {
      const passes = isLarge ? 1 : 3
      const maxJumpRows = preserveVisualOrder ? 20 : isLarge ? 12 : 36
      for (let pass = 0; pass < passes; pass++) {
        let moved = false
        placed.sort((a, b) => a.rect.row - b.rect.row || a.rect.col - b.rect.col)
        const passCursors = new Map<number, number>()
        for (let idx = 0; idx < placed.length; idx++) {
          const entry = placed[idx]
          const cur = entry.rect
          if (preserveVisualOrder && cur.row === 0 && cur.col === 0) continue
          const key = sizeKeyOf(cur.colSpan, cur.rowSpan)
          const knownEmptyUntil = passCursors.get(key) ?? 0
          const windowStart = Math.max(0, cur.row - maxJumpRows)
          const searchStart = Math.max(knownEmptyUntil, windowStart)
          if (searchStart >= cur.row) continue

          cells.write(cur, false)
          const next = cur.colSpan >= 2 && !isLarge
            ? cells.bestFit(cur, searchStart, 0, grid.colCount, minCardRow, 1)
            : cells.first(cur, searchStart)
          const betterPos = next.row < cur.row || (next.row === cur.row && next.col < cur.col && !preserveVisualOrder)
          // For 2-col cards avoid introducing worse unfillable slivers; for 1-col cards always fill open pockets
          // (any residual 1-row sliver is then cleanly sealed to 0 by sealResidualSlivers below).
          let createsNewSliver = false
          if (betterPos && !isLarge && cur.colSpan >= 2) {
            const vpNext = cells.voidPenaltyUnder(next.col, next.colSpan, next.row, minCardRow)
            const vpCur = cells.voidPenaltyUnder(cur.col, cur.colSpan, cur.row, minCardRow)
            if (vpNext.sliverCells > vpCur.sliverCells) createsNewSliver = true
          }
          if (betterPos && !createsNewSliver) {
            entry.rect = next
            cells.write(next, true)
            for (const [k, v] of passCursors) {
              if (v > cur.row) passCursors.set(k, cur.row)
            }
            moved = true
          } else {
            cells.write(cur, true)
            if (searchStart === knownEmptyUntil && cur.colSpan === 1) {
              passCursors.set(key, cur.row)
            }
          }
        }
        if (!moved) break
      }
    }

    // Zero-distortion local 2-opt sliver sealer removes residual unfillable strips (1x1, or 1x2 when minCardRow=3)
    if (!isLarge) {
      sealResidualSlivers(
        cells,
        placed,
        minCardRow,
        preserveVisualOrder ? 12 : 28,
        preserveVisualOrder ? 18 : Infinity,
        preserveVisualOrder
      )
    }

    return new Map(placed.map(p => [p.item.id, p.rect]))
  }

  // Detect genuinely corrupted/abnormally sparse legacy saved coordinates without destroying
  // intentional user-placed manual layouts (e.g. moving a wide card to bottom-left/right leaving a natural gap).
  const isSavedLayoutSparse = (rects: Map<string, BentoRect>, _cells: Cells, displacedCount: number): boolean => {
    if (items.length < 10 || grid.colCount <= 1) return false
    if (displacedCount > Math.max(3, Math.floor(items.length * 0.25))) return true
    let totalRows = 0
    const rowOccupied = new Map<number, number>()
    for (const rect of rects.values()) {
      const end = rect.row + rect.rowSpan
      totalRows = Math.max(totalRows, end)
      for (let r = rect.row; r < rect.row + rect.rowSpan; r++) {
        rowOccupied.set(r, (rowOccupied.get(r) ?? 0) + rect.colSpan)
      }
    }
    const coreRows = Math.max(0, totalRows - Math.min(totalRows, 6))
    if (coreRows <= 0) return false
    let emptyCells = 0
    let consecutiveEmptyRows = 0
    for (let r = 0; r < coreRows; r++) {
      const occ = rowOccupied.get(r) ?? 0
      if (occ === 0) {
        consecutiveEmptyRows++
        // Genuine corrupted/exploded layout has full empty horizontal bands across every column
        if (consecutiveEmptyRows >= 2 || items.length >= 16) return true
      } else {
        consecutiveEmptyRows = 0
      }
      emptyCells += Math.max(0, grid.colCount - occ)
    }
    if (items.length >= 16 && emptyCells / (coreRows * grid.colCount) > 0.42) return true
    return false
  }

  if (saved && typeof saved === 'object' && Object.keys(saved).length > 0) {
    const cells = new Cells(grid.colCount)
    const rects = new Map<string, BentoRect>()
    const pinned = items.filter(({ id }) => Number.isSafeInteger(saved[id]?.row) && Number.isSafeInteger(saved[id]?.col) &&
      saved[id].row >= 0 && saved[id].row <= Math.max(64, assets.length * 16))
      .sort((a, b) => saved[a.id].row - saved[b.id].row || saved[a.id].col - saved[b.id].col)
    const displaced: typeof items = []
    for (const item of pinned) {
      const pin = saved[item.id]
      const rect = { ...item.size, col: clamp(pin.col, 0, grid.colCount - item.size.colSpan), row: pin.row }
      if (cells.free(rect)) {
        cells.write(rect)
        rects.set(item.id, rect)
      } else {
        displaced.push(item)
      }
    }
    for (const item of displaced) {
      const col = clamp(saved[item.id].col, 0, grid.colCount - item.size.colSpan)
      const rect = cells.first(item.size, saved[item.id].row, col, col + item.size.colSpan)
      cells.write(rect)
      rects.set(item.id, rect)
    }
    const savedSizeCursors = new Map<number, number>()
    const columnBottoms = Array<number>(grid.colCount).fill(0)
    for (const r of rects.values()) {
      for (let col = r.col; col < r.col + r.colSpan; col++) {
        columnBottoms[col] = Math.max(columnBottoms[col], r.row + r.rowSpan)
      }
    }
    for (const item of items) {
      if (rects.has(item.id)) continue
      const key = (item.size.colSpan << 5) | item.size.rowSpan
      const pairHeight = item.asset.kind === 'video' && item.size.colSpan === 2 ? columnBottoms : undefined
      const cursor = savedSizeCursors.get(key) ?? 0
      const rect = cells.first(item.size, cursor, 0, grid.colCount, pairHeight)
      if (!pairHeight) savedSizeCursors.set(key, rect.row)
      cells.write(rect)
      for (let col = rect.col; col < rect.col + rect.colSpan; col++) {
        columnBottoms[col] = Math.max(columnBottoms[col], rect.row + rect.rowSpan)
      }
      rects.set(item.id, rect)
    }
    if (!compactAdapted && !isSavedLayoutSparse(rects, cells, displaced.length)) {
      // Heal internal gaps in established grids without repacking the saved manual order.
      // Only move a column's bottom card into a fully enclosed slot of the same width.
      if (items.length >= 10 && grid.colCount > 1) {
        const bottoms = new Array<number>(grid.colCount).fill(0)
        for (const box of rects.values()) {
          for (let col = box.col; col < box.col + box.colSpan; col++) {
            bottoms[col] = Math.max(bottoms[col], box.row + box.rowSpan)
          }
        }
        for (const box of rects.values()) {
          const end = box.col + box.colSpan
          if (bottoms[box.col] !== box.row + box.rowSpan) continue
          if (bottoms.slice(box.col, end).some(bottom => bottom !== box.row + box.rowSpan)) continue
          const slot = cells.first(box, 0, box.col, end)
          if (slot.row === 0 || slot.row + box.rowSpan >= box.row) continue
          const boundary = { ...slot, rowSpan: 1 }
          if (cells.free({ ...boundary, row: slot.row - 1 }) ||
              cells.free({ ...boundary, row: slot.row + slot.rowSpan })) continue
          cells.write(box, false)
          box.row = slot.row
          cells.write(box)
        }
      }
      return buildResult(rects)
    }
    // Width changes compact validated coordinates for display without rewriting the saved bucket.
    const healedOrder = [...items].sort((a, b) => {
      const ra = rects.get(a.id)
      const rb = rects.get(b.id)
      if (!ra || !rb) return a.index - b.index
      return ra.row - rb.row || ra.col - rb.col || a.index - b.index
    })
    return buildResult(packCompact(healedOrder))
  }

  // No saved coordinates for this column count (e.g. 6 cols -> 5 cols drawer toggle or Arrange):
  // Preserve visual reading order from nearest saved column-count bucket when available, then pack tightly.
  const {items:sourceOrder,adaptedFromBucket}=manualReadingOrder(items,grid,bentoScope,slotMap)
  return buildResult(packCompact(sourceOrder, adaptedFromBucket))
}

function manualReadingOrder<T extends {id:string;index:number;legacy?:SlotMap[string]}>(
  items:T[],grid:GridGeometry,bentoScope?:BentoScope,slotMap?:SlotMap
){
  let sourceOrder = items
  let adaptedFromBucket = false
  if (bentoScope && typeof bentoScope === 'object') {
    let bestBucket: BentoCoordinates | undefined
    let bestDist = Infinity
    for (const [colKey, bucket] of Object.entries(bentoScope)) {
      const cols = Number(colKey)
      if (!Number.isFinite(cols) || !bucket || typeof bucket !== 'object' || Object.keys(bucket).length === 0) continue
      const dist = Math.abs(cols - grid.colCount)
      if (dist > 0 && dist < bestDist) {
        bestDist = dist
        bestBucket = bucket
      }
    }
    if (bestBucket) {
      adaptedFromBucket = true
      sourceOrder = [...items].sort((a, b) => {
        const pa = bestBucket![a.id]
        const pb = bestBucket![b.id]
        if (!pa && !pb) return a.index - b.index
        if (!pa) return 1
        if (!pb) return -1
        return pa.row - pb.row || pa.col - pb.col || a.index - b.index
      })
    }
  } else if (slotMap && bentoScope === undefined) {
    sourceOrder = [...items].sort((a, b) => {
      if (!a.legacy || !b.legacy) return Number(!a.legacy) - Number(!b.legacy) || a.index - b.index
      return integer(a.legacy.y, integer(a.legacy.index, 0) * (grid.rowUnit + grid.gap)) -
        integer(b.legacy.y, integer(b.legacy.index, 0) * (grid.rowUnit + grid.gap)) ||
        integer(a.legacy.col, 0) - integer(b.legacy.col, 0) || a.index - b.index
    })
  }

  return {items:sourceOrder,adaptedFromBucket}
}

type GalleryLayoutInput=Parameters<typeof computeMasonryLayout>[0]

// All gallery sorts pack through the date layout engine. A manual layout that
// predates slot exchanges keeps its explicit anchors at its recorded width.
export function computeGalleryLayout(input: GalleryLayoutInput, manual?:ManualSlots):MasonryLayoutResult{
  const {assets,bentoScope,slotMap}=input
  const byId=manual?new Map(assets.map(a=>[a.id,a])):undefined
  const template:Asset[]=[],contents:Asset[]=[]
  if(manual&&byId){
    // Filtering may hide one side of a swap. Build a bijection on the
    // visible subset so no card can disappear, duplicate or leak in.
    for(const id of manual.slots){const asset=byId.get(id);if(asset)template.push(asset)}
    for(const id of manual.occupants){const asset=byId.get(id);if(asset)contents.push(asset)}
    const used=new Set(manual.slots)
    for(const item of assets)if(!used.has(item.id)){template.push(item);contents.push(item)}
  }
  const ordered=manual?template:assets
  const sizes=manual?.overrides ? {...input.bentoSizes} : input.bentoSizes
  if(sizes&&manual?.overrides){
    for(const [id,override] of Object.entries(manual.overrides)){
      if(override==='inherited')delete sizes[id]
      else sizes[id]=override
    }
  }
  const legacy=!!bentoScope&&Object.keys(bentoScope).length>0||!bentoScope&&!!slotMap
  const result=computeMasonryLayout({...input,assets:ordered,bentoSizes:sizes,preserveInputOrder:true,preferSaved:legacy})
  if(!manual){
    const slots=assets.map(a=>a.id)
    result.manualSlots={slots,occupants:slots}
    return result
  }
  const moved=manual.moves?.[result.colCount]
  if(moved){
    const cells=new Cells(result.colCount)
    const proposed=new Map<string,CardBox>()
    for(const tile of result.ordered) {
      const at=moved[tile.id]
      if(!at){cells.write(tile.box);continue}
      const {col,row}=at
      if(!Number.isSafeInteger(row)||!Number.isSafeInteger(col)||row<0||col<0||
         row>Math.max(64,assets.length*16)||col+tile.box.colSpan>result.colCount) {
        cells.write(tile.box);continue
      }
      proposed.set(tile.id,toCardBox({...tile.box,col,row},result))
    }
    // A changed filter or a resize may invalidate a former empty pocket.
    // Never displace unrelated items or allow overlapping rectangles.
    let valid=true
    for(const box of proposed.values()){
      if(!cells.free(box)){valid=false;break}
      cells.write(box)
    }
    if(valid&&proposed.size){
      let height=0
      for(const tile of result.ordered){
        tile.box=proposed.get(tile.id)??tile.box
        height=Math.max(height,tile.box.y+tile.box.h)
      }
      result.totalHeight=height
      result.ordered.sort(order)
    }
  }
  const occupant=new Map<number,Asset>()
  template.forEach((slot,i)=>occupant.set(slot.id,contents[i]))
  result.positions.clear();result.positionsById.clear()
  for(const tile of result.ordered){
    const item=occupant.get(tile.asset.id)!
    tile.asset=item;tile.id=String(item.id)
    result.positions.set(item.path,tile.box)
    result.positionsById.set(tile.id,tile.box)
  }
  result.manualSlots=manual
  return result
}

export function exchangeSlots(layout:MasonryLayoutResult,first:string,second:string,sizes:BentoLayouts['sizes']):ManualSlots{
  const prev=layout.manualSlots
  if(!prev)throw Error('缺少原始画廊布局')
  const slots=prev.slots.slice(),occupants=prev.occupants.slice()
  const known=new Set(slots)
  for(const tile of layout.ordered)if(!known.has(tile.asset.id)){
    known.add(tile.asset.id);slots.push(tile.asset.id);occupants.push(tile.asset.id)
  }
  const a=occupants.indexOf(+first),b=occupants.indexOf(+second)
  if(a<0||b<0||a===b)throw Error('卡片已变化，请重试')
  const overrides={...prev.overrides}
  for(const i of [a,b]){
    const key=String(slots[i])
    if(!Object.hasOwn(overrides,key))overrides[key]=Object.hasOwn(sizes,key)?sizes[key]:'inherited'
  }
  ;[occupants[a],occupants[b]]=[occupants[b],occupants[a]]
  return {...prev,slots,occupants,overrides}
}

export function moveToFreeSlot(layout:MasonryLayoutResult,id:string,at:CardBox):ManualSlots{
  const prev=layout.manualSlots!
  const idx=prev.occupants.indexOf(+id)
  const slot=idx<0?+id:prev.slots[idx]
  const cols=layout.colCount
  const moves={...prev.moves,[cols]:{...prev.moves?.[cols],[slot]:{col:at.col,row:at.row}}}
  return {...prev,moves}
}

export function snapshotSlotMapFromLayout(layout: Pick<MasonryLayoutResult, 'ordered'>): BentoCoordinates {
  return Object.fromEntries(layout.ordered.map(({ id, box }) => [id, { col: box.col, row: box.row }]))
}

export function startMasonryDrag(layout: MasonryLayoutResult, id: string) {
  const source = layout.positionsById.get(id)
  if (!source) return null
  // Pre-build static occupancy grid with the dragged card's original footprint released
  // so every pointermove can test open pockets in O(1) without rebuilding the grid.
  const freeCells = new Cells(layout.colCount)
  for (const item of layout.ordered) {
    if (item.id === id) continue
    freeCells.write(item.box)
  }
  return { layout, id, source, freeCells }
}

/**
 * Measure interior utilizable holes in a layout (GALLERY-N verification metric):
 * Counts enclosed pockets strictly above each column's bottom-most card that can fit at least a 1 x minRowSpan card.
 */
export function measureUtilizableHoles(layout: MasonryLayoutResult, minRowSpan = 2) {
  const cells = new Cells(layout.colCount)
  const colBottom = new Array<number>(layout.colCount).fill(0)
  for (const { box } of layout.ordered) {
    cells.write(box)
    for (let c = box.col; c < box.col + box.colSpan; c++) {
      colBottom[c] = Math.max(colBottom[c], box.row + box.rowSpan)
    }
  }
  let pocketCount = 0
  let totalHoleCells = 0
  const pockets: BentoRect[] = []
  for (let col = 0; col < layout.colCount; col++) {
    let r = 0
    while (r < colBottom[col]) {
      if (cells.free({ col, row: r, colSpan: 1, rowSpan: 1 })) {
        const start = r
        while (r < colBottom[col] && cells.free({ col, row: r, colSpan: 1, rowSpan: 1 })) r++
        const span = r - start
        if (span >= minRowSpan) {
          pocketCount++
          totalHoleCells += span
          pockets.push({ col, row: start, colSpan: 1, rowSpan: span })
        }
      } else {
        r++
      }
    }
  }
  return { pocketCount, totalHoleCells, pockets }
}

type DragGrid = NonNullable<ReturnType<typeof startMasonryDrag>>
export type MasonryDropTarget = { key: string; col: number; row: number; swapId?:string }
export const DRAG_CORE_INSET_RATIO = 0.04
export type MasonryCoreHit = { target: MasonryDropTarget; pointerRow: number; hitId: string }

export function pickMasonryDrop(grid: DragGrid, left: number, top: number): MasonryDropTarget {
  const { layout, source } = grid
  const col = clamp(Math.round(left / (layout.colWidth + layout.gap)), 0, Math.max(0, layout.colCount - source.colSpan))
  const row = Math.max(0, Math.round(top / (layout.rowUnit + layout.gap)))
  return { col, row, key: col + ':' + row }
}

/**
 * Open-Pocket-First WYSIWYG drag target resolver (GALLERY-N):
 * 1. Treats every interior/exterior open pocket (with dragged card's original space released) as a first-class drop target.
 * 2. Even for exact-fit pockets (e.g. a 1x3 card dropped into a 1x3 gap between A and C with 0 extra rows),
 *    magnetically finds the collision-free pocket slot containing or adjacent to the pointer so grazing A or C's border
 *    never kicks them out of place.
 * 3. Prioritizes the space pointed to by the cursor while respecting the dragged card's visual footprint.
 * 4. When the pointed gap is physically too small for the card, gracefully falls back to nearest predictable collision displacement.
 */
export function pickMasonryDragTarget(
  dragGrid: DragGrid,
  ghostLeft: number,
  ghostTop: number,
  pointerRelX: number,
  pointerRelY: number,
  exchangeOnCard = false
): MasonryCoreHit | null {
  const { layout, id, source, freeCells } = dragGrid
  const colPitch = layout.colWidth + layout.gap
  const rowPitch = layout.rowUnit + layout.gap
  if (colPitch <= 0 || rowPitch <= 0) return null

  const stageW = layout.colCount * colPitch - layout.gap
  if (pointerRelX < -layout.colWidth || pointerRelX > stageW + layout.colWidth) return null
  if (pointerRelY < -layout.rowUnit * 2) return null

  if(exchangeOnCard){
    // Test the actual pointer against the frozen grid, not the dragged
    // card's footprint, which can span several neighbours.
    for(const item of layout.ordered){
      const b=item.box
      if(b.y>pointerRelY)break
      if(pointerRelX<b.x||pointerRelX>=b.x+b.w||pointerRelY>=b.y+b.h)continue
      const origin=item.id===id
      return {hitId:origin?'origin':item.id,pointerRow:b.row,
        target:{col:b.col,row:b.row,key:origin?source.col+':'+source.row:'swap:'+item.id,swapId:origin?undefined:item.id}}
    }
  }
  const maxCol = Math.max(0, layout.colCount - source.colSpan)
  const ghostCol = clamp(Math.round(ghostLeft / colPitch), 0, maxCol)
  const ghostRow = Math.max(0, Math.round(ghostTop / rowPitch))
  const ghostCx = ghostLeft + source.w * 0.5
  const ghostCy = ghostTop + source.h * 0.5
  const ghostCenterRow = Math.max(0, ghostCy / rowPitch)

  const ptrCol = clamp(Math.floor(pointerRelX / colPitch), 0, Math.max(0, layout.colCount - 1))
  const ptrRow = Math.max(0, Math.floor(pointerRelY / rowPitch))
  const pointerOnEmptyCell = freeCells.free({ col: ptrCol, row: ptrRow, colSpan: 1, rowSpan: 1 })
  const ghostCenterOnEmpty = freeCells.free({
    col: clamp(Math.floor(ghostCx / colPitch), 0, Math.max(0, layout.colCount - 1)),
    row: Math.max(0, Math.floor(ghostCy / rowPitch)),
    colSpan: 1,
    rowSpan: 1
  })

  // Phase 1: Direct Open-Pocket Magnet Search (handles interior holes between A and C, side valleys, and column tails).
  // Active whenever the pointer or ghost center is in open space, or even when grazing the border of an exact-fit pocket.
  const searchColMin = clamp(Math.min(ghostCol, ptrCol - source.colSpan + 1), 0, maxCol)
  const searchColMax = clamp(Math.max(ghostCol, ptrCol), 0, maxCol)
  const searchRowMin = Math.max(0, Math.min(ghostRow, ptrRow) - source.rowSpan)
  const searchRowMax = Math.max(ghostRow, ptrRow) + 2

  let bestPocket: { col: number; row: number; score: number } | null = null
  const snapMargin = Math.min(layout.colWidth, layout.rowUnit) * 0.55

  for (let c = searchColMin; c <= searchColMax; c++) {
    for (let r = searchRowMin; r <= searchRowMax; r++) {
      const cand: BentoRect = { col: c, row: r, colSpan: source.colSpan, rowSpan: source.rowSpan }
      if (!freeCells.free(cand)) continue

      // Prefer resting cleanly against the top support floor of this connected open pocket (no accidental floating gap)
      let settledRow = r
      while (settledRow > 0 && freeCells.free({ col: c, row: settledRow - 1, colSpan: source.colSpan, rowSpan: source.rowSpan })) {
        settledRow--
      }

      const settledRect: BentoRect = { col: c, row: settledRow, colSpan: source.colSpan, rowSpan: source.rowSpan }
      // Evaluate pointer & ghost match against BOTH the hovered open region (cand) and the settled floor (settledRect),
      // so pointing into the lower half of a tall open pocket (e.g. 1x6 gap) still cleanly fills its top without kicking the card below.
      const candBox = toCardBox(cand, layout)
      const box = toCardBox(settledRect, layout)

      const isInsideBox = (b: CardBox) =>
        pointerRelX >= b.x - layout.gap * 0.5 &&
        pointerRelX <= b.x + b.w + layout.gap * 0.5 &&
        pointerRelY >= b.y - layout.gap * 0.5 &&
        pointerRelY <= b.y + b.h + layout.gap * 0.5

      const edgeDistTo = (b: CardBox) => {
        const dx = pointerRelX < b.x ? b.x - pointerRelX : pointerRelX > b.x + b.w ? pointerRelX - (b.x + b.w) : 0
        const dy = pointerRelY < b.y ? b.y - pointerRelY : pointerRelY > b.y + b.h ? pointerRelY - (b.y + b.h) : 0
        return Math.hypot(dx, dy)
      }

      const overlapWith = (b: CardBox) => {
        const iw = Math.max(0, Math.min(ghostLeft + source.w, b.x + b.w) - Math.max(ghostLeft, b.x))
        const ih = Math.max(0, Math.min(ghostTop + source.h, b.y + b.h) - Math.max(ghostTop, b.y))
        return source.w > 0 && source.h > 0 ? (iw * ih) / (source.w * source.h) : 0
      }

      const ptrInside = isInsideBox(box) || isInsideBox(candBox)
      const ptrEdgeDist = Math.min(edgeDistTo(box), edgeDistTo(candBox))
      const overlapRatio = Math.max(overlapWith(box), overlapWith(candBox))

      // Must actually correspond to the user's pointed/hovered pocket:
      // - When pointer is explicitly on an empty cell: accept if pointer is inside or right next to this pocket, or ghost overlaps >= 28%
      // - When pointer slightly grazes a neighbor border: accept ONLY if this pocket strongly matches the ghost (>= 55% overlap) or pointer is within tight edge tolerance
      const qualifies = pointerOnEmptyCell || ghostCenterOnEmpty
        ? (ptrInside || ptrEdgeDist <= snapMargin || overlapRatio >= 0.28)
        : (ptrInside && overlapRatio >= 0.35) || overlapRatio >= 0.62

      if (!qualifies) continue

      const candCx = candBox.x + candBox.w * 0.5
      const candCy = candBox.y + candBox.h * 0.5
      const ghostCenterDist = Math.min(
        Math.hypot(ghostCx - (box.x + box.w * 0.5), ghostCy - (box.y + box.h * 0.5)),
        Math.hypot(ghostCx - candCx, ghostCy - candCy)
      )
      const colBias = Math.abs(c - ghostCol) * colPitch * 0.35
      // Lower score wins: strongly prefer pockets containing the pointer and aligned with the ghost
      const score =
        (ptrInside ? 0 : 10_000 + ptrEdgeDist * 20) +
        ghostCenterDist +
        colBias

      if (!bestPocket || score < bestPocket.score) {
        bestPocket = { col: c, row: settledRow, score }
      }
    }
  }

  if (bestPocket) {
    const isOrigin = bestPocket.col === source.col && bestPocket.row === source.row
    return {
      target: { col: bestPocket.col, row: bestPocket.row, key: `${bestPocket.col}:${bestPocket.row}` },
      pointerRow: bestPocket.row,
      hitId: isOrigin ? 'origin' : 'pocket'
    }
  }

  // Phase 2: Pointed space is occupied (or pocket is physically too small for this card's colSpan x rowSpan).
  // Fall back to deterministic nearest collision displacement using ghostLeft/ghostTop and midpoint protection.
  const col = ghostCol
  const rawRow = ghostRow
  const colEnd = col + source.colSpan
  const laneItems: LayoutItem[] = []
  for (const item of layout.ordered) {
    if (item.id === id) continue
    if (item.box.col < colEnd && col < item.box.col + item.box.colSpan) {
      laneItems.push(item)
    }
  }

  const candidate: BentoRect = { col, row: rawRow, colSpan: source.colSpan, rowSpan: source.rowSpan }
  const colliding: LayoutItem[] = []
  let supportRow = 0

  for (const item of laneItems) {
    const b = item.box
    const bEnd = b.row + b.rowSpan
    if (overlaps(candidate, b)) {
      colliding.push(item)
    } else if (bEnd <= rawRow && bEnd > supportRow) {
      supportRow = bEnd
    }
  }

  if (colliding.length === 0) {
    let targetRow = rawRow
    const snappedCandidate: BentoRect = { col, row: supportRow, colSpan: source.colSpan, rowSpan: source.rowSpan }
    if (laneItems.every(item => !overlaps(snappedCandidate, item.box))) {
      targetRow = supportRow
    }
    const isOrigin = col === source.col && targetRow === source.row
    return {
      target: { col, row: targetRow, key: `${col}:${targetRow}` },
      pointerRow: targetRow,
      hitId: isOrigin ? 'origin' : 'gap'
    }
  }

  let minProtectedBottom = 0
  let minCrossedRow = Infinity
  let hitId = colliding[0].id

  for (const item of colliding) {
    const b = item.box
    const midpoint = b.row + b.rowSpan * 0.5
    if (ghostCenterRow > midpoint) {
      minProtectedBottom = Math.max(minProtectedBottom, b.row + b.rowSpan)
    } else if (b.row < minCrossedRow) {
      minCrossedRow = b.row
      hitId = item.id
    }
  }

  const targetRow = minCrossedRow !== Infinity ? Math.max(minProtectedBottom, minCrossedRow) : minProtectedBottom
  const effectivePointerRow = minCrossedRow !== Infinity ? Math.min(targetRow, Math.floor(ghostCenterRow)) : targetRow
  const isOrigin = col === source.col && targetRow === source.row
  return {
    target: { col, row: targetRow, key: `${col}:${targetRow}` },
    pointerRow: effectivePointerRow,
    hitId: isOrigin ? 'origin' : hitId
  }
}

/**
 * Responsive hit test for drag reordering:
 * Uses almost the full card bounds with only a thin edge anti-jitter guard (default 4%)
 * so dragging across neighbors triggers immediate, responsive slot feedback.
 */
export function pickMasonryCoreHitTarget(
  currentOrdered: readonly LayoutItem[],
  dragGrid: DragGrid,
  pointerRelX: number,
  pointerRelY: number,
  insetRatio = DRAG_CORE_INSET_RATIO,
  fullLayout: readonly LayoutItem[] = currentOrdered
): MasonryCoreHit | null {
  const { layout, id, source } = dragGrid
  if (pointerRelX < 0 || pointerRelY < 0) return null
  const stageW = layout.colCount * (layout.colWidth + layout.gap) - layout.gap
  if (pointerRelX > stageW + layout.gap) return null

  const ratio = clamp(insetRatio, 0, 0.45)

  for (const item of currentOrdered) {
    if (item.id === id) continue
    const { box } = item
    if (
      pointerRelX < box.x ||
      pointerRelX > box.x + box.w ||
      pointerRelY < box.y ||
      pointerRelY > box.y + box.h
    ) {
      continue
    }
    const padX = box.w * ratio
    const padY = box.h * ratio
    if (
      pointerRelX >= box.x + padX &&
      pointerRelX <= box.x + box.w - padX &&
      pointerRelY >= box.y + padY &&
      pointerRelY <= box.y + box.h - padY
    ) {
      const pointerCol = Math.floor(pointerRelX / (layout.colWidth + layout.gap))
      const maxColInsideBox = Math.max(box.col, box.col + box.colSpan - source.colSpan)
      const col = clamp(
        box.colSpan > source.colSpan ? clamp(pointerCol, box.col, maxColInsideBox) : box.col,
        0,
        Math.max(0, layout.colCount - source.colSpan)
      )
      const row = Math.max(0, box.row)
      const pointerRow = Math.max(0, Math.floor(pointerRelY / (layout.rowUnit + layout.gap)))
      return {
        target: { col, row, key: col + ':' + row },
        pointerRow: Math.min(pointerRow, row),
        hitId: item.id
      }
    }
    // Inside thin 4% outer edge guard -> ignore single-pixel edge jitter
    return null
  }

  // Pointer still inside the dragged card's current slot -> ignore
  const selfItem = currentOrdered.find(item => item.id === id)
  if (selfItem) {
    const sb = selfItem.box
    if (
      pointerRelX >= sb.x &&
      pointerRelX <= sb.x + sb.w &&
      pointerRelY >= sb.y &&
      pointerRelY <= sb.y + sb.h
    ) {
      return null
    }
  }

  // Allow returning cleanly to the vacated origin slot (e.g. after dragging downward in the same column)
  if (
    pointerRelX >= source.x &&
    pointerRelX <= source.x + source.w &&
    pointerRelY >= source.y &&
    pointerRelY <= source.y + source.h
  ) {
    return {
      target: { col: source.col, row: source.row, key: source.col + ':' + source.row },
      pointerRow: source.row,
      hitId: 'origin'
    }
  }

  // Allow dropping past the bottom-most card in the hovered column (tail append)
  const hoveredCol = clamp(
    Math.floor(pointerRelX / (layout.colWidth + layout.gap)),
    0,
    Math.max(0, layout.colCount - source.colSpan)
  )
  let colBottomY = 0
  let colBottomRow = 0
  // A gap inside the indexed row is not the end of a column.
  for (const item of fullLayout) {
    if (item.id === id) continue
    if (item.box.col < hoveredCol + source.colSpan && hoveredCol < item.box.col + item.box.colSpan) {
      colBottomY = Math.max(colBottomY, item.box.y + item.box.h)
      colBottomRow = Math.max(colBottomRow, item.box.row + item.box.rowSpan)
    }
  }
  if (pointerRelY >= colBottomY + layout.gap * 0.5) {
    return {
      target: { col: hoveredCol, row: colBottomRow, key: hoveredCol + ':' + colBottomRow },
      pointerRow: colBottomRow,
      hitId: 'tail'
    }
  }

  return null
}

function solve(grid: DragGrid, requested: BentoRect, resize = false, pointerRow = requested.row): MasonryDropPlan {
  const { layout, id, source } = grid
  let active = { ...requested }
  if (same(active, source)) return { ordered: layout.ordered, placeholder: source, totalHeight: layout.totalHeight }

  const protects = (box: CardBox) => {
    const midpoint = box.row + box.rowSpan / 2
    return (box.row + box.rowSpan <= source.row || midpoint < requested.row) &&
      (resize || !(pointerRow < source.row && pointerRow < midpoint))
  }
  const protectedItems = layout.ordered.filter(item => item.id !== id && protects(item.box) && overlapsX(item.box, active))
  for (const { box } of protectedItems) {
    if (overlaps(active, box)) active.row = box.row + box.rowSpan
  }

  const cells = new Cells(layout.colCount)
  cells.write(active)
  const pinned = new Map<string, BentoRect>()
  const shrinking = resize && (active.colSpan < source.colSpan || active.rowSpan < source.rowSpan)
  const shrinkAffected = (box: CardBox) => shrinking && overlapsX(box, source) && box.row >= source.row
  for (const item of protectedItems) {
    cells.write(item.box)
    pinned.set(item.id, item.box)
  }

  const horizontal = !resize && active.col !== source.col
  const left = active.col > source.col ? source.col : Math.max(source.col, active.col + active.colSpan)
  const right = active.col > source.col ? Math.min(active.col, source.col + source.colSpan) : source.col + source.colSpan
  if (horizontal && left < right) {
    const bumped = layout.ordered.filter(item => item.id !== id && !pinned.has(item.id) &&
      item.box.colSpan <= right - left && overlaps(item.box, active))
    const bumpedIds = new Set(bumped.map(item => item.id))
    const swapCells = new Cells(layout.colCount)
    const swapStart = Math.max(0, source.row - 3 * MAX_MANUAL_ROW_SPAN)
    const swapBand = { col: left, colSpan: right - left, row: swapStart,
      rowSpan: source.row + 4 * MAX_MANUAL_ROW_SPAN - swapStart }
    if (bumped.length) {
      for (const item of layout.ordered) {
        if (item.box.row >= swapBand.row + swapBand.rowSpan) break
        if (item.id !== id && !bumpedIds.has(item.id) && overlaps(item.box, swapBand)) swapCells.write(item.box)
      }
    }
    for (const { id: bumpedId, box } of bumped) {
      const col = clamp(left + (box.col - active.col), left, right - box.colSpan)
      // Use the actual vacated rectangle before searching the neighbouring height band.
      const home = swapCells.first(box, source.row, left, right)
      let swapped = home.row + home.rowSpan <= source.row + source.rowSpan ? home : undefined
      const preferred = Math.max(0, source.row + (box.row - active.row))
      for (let delta = 0; delta <= source.rowSpan + box.rowSpan && !swapped; delta++) {
        for (const row of delta ? [preferred - delta, preferred + delta] : [preferred]) {
          if (row < 0) continue
          for (let offset = 0; offset <= right - left - box.colSpan; offset++) {
            const candidate = { colSpan: box.colSpan, rowSpan: box.rowSpan,
              col: left + (col - left + offset) % (right - left - box.colSpan + 1), row }
            if (swapCells.free(candidate)) { swapped = candidate; break }
          }
          if (swapped) break
        }
      }
      if (swapped) {
        swapCells.write(swapped)
        cells.write(swapped)
        pinned.set(bumpedId, swapped)
      }
    }
  }

  // On shrink preserve unrelated columns first, so compacting a card into the
  // released cells cannot make an otherwise untouched card move.
  if (shrinking) for (const item of layout.ordered) {
    if (item.id === id || pinned.has(item.id) || shrinkAffected(item.box) || overlaps(item.box, active)) continue
    cells.write(item.box)
    pinned.set(item.id, item.box)
  }

  const placeholder = toCardBox(active, layout)
  let rows = active.row + active.rowSpan
  const ordered: LayoutItem[] = []
  for (const item of layout.ordered) {
    if (item.id === id) { ordered.push({ ...item, box: placeholder }); continue }
    const box = item.box
    let resolved = pinned.get(item.id)
    if (!resolved) {
      const from = shrinkAffected(box) ? source.row : box.row
      resolved = from === box.row && cells.free(box) ? box : cells.first(box, from, box.col, box.col + box.colSpan)
      cells.write(resolved)
    }
    rows = Math.max(rows, resolved.row + resolved.rowSpan)
    ordered.push(same(box, resolved) ? item : { ...item, box: toCardBox(resolved, layout) })
  }

  if (shrinking) {
    // Neighbouring one-column cards can fill cells exposed by a narrower card.
    // Only consider a small band below the freed rectangle, then recheck occupancy.
    for (const item of ordered) {
      if (item.id === id || item.box.colSpan !== 1 || item.box.row < source.row + source.rowSpan ||
          item.box.row > source.row + source.rowSpan * 2 || item.box.col < source.col - 1 ||
          item.box.col > source.col + source.colSpan) continue
      const old = item.box
      cells.write(old, false)
      const next = cells.first(old, source.row, source.col, source.col + source.colSpan)
      if (next.row + next.rowSpan <= source.row + source.rowSpan) itemReplace(item, next)
      else cells.write(old)
    }
    rows = ordered.reduce((end, { box }) => Math.max(end, box.row + box.rowSpan), 0)
  }
  return { ordered, placeholder, totalHeight: rows * (layout.rowUnit + layout.gap) - layout.gap }

  function itemReplace(item: LayoutItem, next: BentoRect) {
    cells.write(next)
    const index = ordered.indexOf(item)
    ordered[index] = { ...item, box: toCardBox(next, layout) }
  }
}

export function planMasonryDrop(grid: DragGrid, target: MasonryDropTarget, pointerRow = target.row): MasonryDropPlan {
  return solve(grid, { col: target.col, row: target.row, colSpan: grid.source.colSpan, rowSpan: grid.source.rowSpan }, false, pointerRow)
}

/**
 * Unified preview-and-commit planner for live drag gestures (GALLERY-M):
 * Produces the exact final compacted layout during drag preview so that what the user sees
 * in the placeholder and sibling positions is 100% identical to what is committed on pointerup.
 */
export function planLiveMasonryDrop(grid: DragGrid, target: MasonryDropTarget, pointerRow = target.row): MasonryDropPlan {
  if(target.swapId){
    const {layout,id,source}=grid
    const destination=layout.positionsById.get(target.swapId)
    if(!destination||id===target.swapId)return {ordered:layout.ordered,placeholder:source,totalHeight:layout.totalHeight}
    const ordered=layout.ordered.slice()
    const a=ordered.findIndex(item=>item.id===id),b=ordered.findIndex(item=>item.id===target.swapId)
    const first=ordered[a],second=ordered[b]
    ordered[a]={...second,box:source}
    ordered[b]={...first,box:destination}
    return {ordered,placeholder:destination,totalHeight:layout.totalHeight,swapId:target.swapId}
  }
  if(grid.layout.manualSlots){
    const {source,id,layout,freeCells}=grid
    const rect={col:target.col,row:target.row,colSpan:source.colSpan,rowSpan:source.rowSpan}
    if(same(source,rect)||rect.col<0||rect.row<0||rect.col+rect.colSpan>layout.colCount||!freeCells.free(rect))
      return {ordered:layout.ordered,placeholder:source,totalHeight:layout.totalHeight}
    const placeholder=toCardBox(rect,layout)
    const ordered=layout.ordered.map(tile=>tile.id===id?{...tile,box:placeholder}:tile).sort(order)
    return {ordered,placeholder,totalHeight:ordered.reduce((n,t)=>Math.max(n,t.box.y+t.box.h),0)}
  }
  const solved = solve(grid, { col: target.col, row: target.row, colSpan: grid.source.colSpan, rowSpan: grid.source.rowSpan }, false, pointerRow)
  if (solved.ordered === grid.layout.ordered) return solved
  const compacted = compactMasonryDrop(grid, solved)

  // If the dragged card moved downward into columns overlapping its own vacated origin,
  // compacting cards above it can open a gap right above the dragged card itself.
  // Gently close that gap so dragging Card A below Card B results in a clean A <-> B swap.
  const { id, source, layout } = grid
  const ph = compacted.placeholder
  if (ph.row > source.row && overlapsX(ph, source)) {
    let supportRow = 0
    for (const item of compacted.ordered) {
      if (item.id === id) continue
      if (overlapsX(item.box, ph) && item.box.row + item.box.rowSpan <= ph.row) {
        supportRow = Math.max(supportRow, item.box.row + item.box.rowSpan)
      }
    }
    if (supportRow < ph.row) {
      const liftedRect: BentoRect = { col: ph.col, row: supportRow, colSpan: ph.colSpan, rowSpan: ph.rowSpan }
      const collisionFree = compacted.ordered.every(item => item.id === id || !overlaps(liftedRect, item.box))
      if (collisionFree) {
        const liftedBox = toCardBox(liftedRect, layout)
        let rows = 0
        const ordered = compacted.ordered.map(item => {
          const nextItem = item.id === id ? { ...item, box: liftedBox } : item
          rows = Math.max(rows, nextItem.box.row + nextItem.box.rowSpan)
          return nextItem
        })
        ordered.sort(order)
        return {
          ordered,
          placeholder: liftedBox,
          totalHeight: Math.max(0, rows * (layout.rowUnit + layout.gap) - layout.gap)
        }
      }
    }
  }

  return compacted
}

/** Compact only the columns and rows opened by a completed drop. */
export function compactMasonryDrop(grid: DragGrid, plan: MasonryDropPlan): MasonryDropPlan {
  const { id, source, layout } = grid
  const dirtyFrom = new Array<number>(layout.colCount).fill(Infinity)
  const mark = (box: CardBox) => {
    for (let col = box.col; col < box.col + box.colSpan; col++) {
      dirtyFrom[col] = Math.min(dirtyFrom[col], box.row)
    }
  }
  mark(source)
  mark(plan.placeholder)
  const cells = new Cells(layout.colCount)
  for (const item of plan.ordered) {
    const old = layout.positionsById.get(item.id)!
    if (!same(old, item.box)) mark(old)
    cells.write(item.box)
  }

  let changed = false
  let rows = 0
  const cursors = new Map<string, number>()
  const ordered = [...plan.ordered].sort(order).map(item => {
    const box = item.box
    const old = layout.positionsById.get(item.id)!
    let start = 0
    for (let col = box.col; col < box.col + box.colSpan; col++) start = Math.max(start, dirtyFrom[col])
    let result = box
    // The dragged card and horizontally swapped cards keep their previewed slots.
    if (item.id !== id && old.col === box.col && old.row + old.rowSpan > source.row && start < box.row) {
      const key = box.col + ':' + box.colSpan + ':' + box.rowSpan
      start = Math.min(box.row, Math.max(start, cursors.get(key) ?? 0))
      cells.write(box, false)
      const next = cells.first(box, start, box.col, box.col + box.colSpan)
      cells.write(next)
      cursors.set(key, next.row)
      if (next.row < box.row) {
        changed = true
        result = toCardBox(next, layout)
      }
    }
    rows = Math.max(rows, result.row + result.rowSpan)
    return result === box ? item : { ...item, box: result }
  })
  return changed ? { ...plan, ordered, totalHeight: rows * (layout.rowUnit + layout.gap) - layout.gap } : plan
}

export function previewMasonryResize(layout: MasonryLayoutResult, id: string, target: BentoRect) {
  const grid = startMasonryDrag(layout, id)
  return grid ? solve(grid, target, true) : null
}

export type ResizeHandle = 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export const resizeHandles: ResizeHandle[] = ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right']
export type LiveResizeState = { assetId: number; liveW: number; liveH: number; liveX: number; liveY: number;
  target: BentoRect; hud?: { x: number; y: number; text: string } }

export function computeResizeMetrics(grid: GridGeometry, box: CardBox, mode: ResizeHandle, dx: number, dy: number, aspect?: number) {
  const left = mode.includes('left')
  const top = mode.includes('top')
  const horizontal = left || mode.includes('right')
  const vertical = top || mode.includes('bottom')
  const whole = toCardBox({ col: 0, row: 0, colSpan: grid.colCount, rowSpan: MAX_MANUAL_ROW_SPAN }, grid)
  const minimum = toCardBox({ col: 0, row: 0, colSpan: 1, rowSpan: 2 }, grid)
  const maxW = left ? box.x + box.w : whole.w - box.x
  const maxH = top ? Math.min(box.y + box.h, whole.h) : whole.h
  let w = horizontal ? clamp(box.w + (left ? -dx : dx), minimum.w, maxW) : box.w
  let h = vertical ? clamp(box.h + (top ? -dy : dy), minimum.h, maxH) : box.h
  if (horizontal && vertical && positive(aspect)) {
    const minRatioW = Math.max(minimum.w, minimum.h * aspect)
    const maxRatioW = Math.min(maxW, maxH * aspect)
    if (minRatioW <= maxRatioW) {
      w = clamp(Math.abs(dx) >= Math.abs(dy * aspect) ? w : h * aspect, minRatioW, maxRatioW)
      h = w / aspect
    }
  }
  const colSpan = horizontal ? clamp(Math.round((w + grid.gap) / (grid.colWidth + grid.gap)), 1, left ? box.col + box.colSpan : grid.colCount - box.col) : box.colSpan
  const rowSpan = vertical ? clamp(Math.round((h + grid.gap) / (grid.rowUnit + grid.gap)), 2, top ? Math.min(MAX_MANUAL_ROW_SPAN, box.row + box.rowSpan) : MAX_MANUAL_ROW_SPAN) : box.rowSpan
  return { liveW: w, liveH: h, liveX: left ? box.x + box.w - w : box.x,
    liveY: top ? box.y + box.h - h : box.y, target: {
      col: left ? box.col + box.colSpan - colSpan : box.col, row: top ? box.row + box.rowSpan - rowSpan : box.row,
      colSpan, rowSpan
    } }
}

const MAX_RESOLUTION_ARRANGE_ITEMS = 1200

export type ResolutionArrangeResult = {
  colCount: number
  sizes: Record<string, BentoSize>
  coordinates: BentoCoordinates
  rankedIds: string[]
}

/**
 * Combined resolution & visual quality score used by "Arrange by Resolution".
 * Favors higher pixel count with a bounded file-size weight; falls back to file size
 * when pixel dimensions have not been populated yet.
 */
export function computeResolutionScore(
  asset: Pick<Asset, 'width' | 'height' | 'sizeBytes'>,
  mediaDim?: { w: number; h: number }
): number {
  const w = asset.width || mediaDim?.w || 0
  const h = asset.height || mediaDim?.h || 0
  const sizeBytes = Math.max(0, asset.sizeBytes || 0)
  if (positive(w) && positive(h)) {
    const pixels = w * h
    const sizeBonus = 1 + Math.min(sizeBytes / (8 * 1024 * 1024), 0.35)
    return pixels * sizeBonus
  }
  return sizeBytes * 0.45
}

/**
 * Magazine-style resolution-first Bento v2 layout generator:
 * 1) Sorts assets descending by combined resolution/quality score.
 * 2) Assigns tiered large / medium / compact spans strictly respecting natural aspect ratio.
 * 3) Packs with local lookahead gap backfill so small cards neatly hug around featured hero cards.
 */
export function arrangeByResolution(
  assets: readonly Asset[],
  grid: GridGeometry,
  mediaDims: Record<string, { w: number; h: number }>,
  captionHeight = 0
): ResolutionArrangeResult {
  const colCount = Math.max(1, integer(grid.colCount, 1))
  const safeGrid: GridGeometry = { ...grid, colCount }
  const videoFloor = minVideoRowSpan(safeGrid, captionHeight)

  const scored = assets.map((asset, originalIndex) => {
    const id = String(asset.id)
    const dim = mediaDims[id]
    const w = asset.width || dim?.w || 0
    const h = asset.height || dim?.h || 0
    const pixels = positive(w) && positive(h) ? w * h : 0
    const score = computeResolutionScore(asset, dim)
    return { asset, id, w, h, pixels, score, originalIndex }
  })

  scored.sort((a, b) => {
    const diff = b.score - a.score
    if (Math.abs(diff) > 1e-6) return diff
    const sizeDiff = (b.asset.sizeBytes || 0) - (a.asset.sizeBytes || 0)
    if (sizeDiff !== 0) return sizeDiff
    return a.asset.id - b.asset.id || a.originalIndex - b.originalIndex
  })

  const total = scored.length
  const limit = Math.min(total, MAX_RESOLUTION_ARRANGE_ITEMS)
  const canSpanTwo = colCount >= 2
  // Keep 2-col cards <= 32% of arranged items so odd-column grids never trigger the 60% downgrade
  // and the layout retains generous editorial breathing room.
  const maxTwoCol = canSpanTwo ? Math.max(1, Math.floor(limit * 0.32)) : 0
  const heroCutoff = Math.min(360, Math.max(limit >= 3 ? 2 : 1, Math.ceil(limit * 0.22)))
  const midCutoff = Math.min(900, Math.max(heroCutoff + 1, Math.ceil(limit * 0.55)))

  let twoColUsed = 0
  let midWideCounter = 0

  type Entry = { id: string; size: BentoSize; tier: 1 | 2 | 3 }
  const entries: Entry[] = []
  const sizes: Record<string, BentoSize> = {}

  for (let i = 0; i < limit; i++) {
    const { asset, id, w, h, pixels } = scored[i]
    const sizeBytes = Math.max(0, asset.sizeBytes || 0)
    const aspect = positive(w) && positive(h) ? w / h : asset.kind === 'video' ? 16 / 9 : 1
    const minRow = asset.kind === 'video' ? videoFloor : 2
    const fitRow = (colSpan: number, lo: number, hi: number) => {
      const maxForSpan = colSpan >= 2 ? 4 : 6
      const ceil = Math.min(hi, maxForSpan)
      const floor = Math.min(Math.max(lo, minRow), ceil)
      const matched = matchRowSpanForColSpan(safeGrid, colSpan, w || undefined, h || undefined, captionHeight, ceil)
      if (matched != null) return clamp(matched, floor, ceil)
      return clamp(Math.round((floor + ceil) / 2), floor, ceil)
    }

    let tier: 1 | 2 | 3 = 3
    if (asset.kind !== 'audio') {
      const highQuality = pixels >= 2560 * 1440 || (pixels === 0 && sizeBytes >= 3 * 1024 * 1024)
      const mediumQuality = pixels >= 1280 * 720 || (pixels === 0 && sizeBytes >= 600 * 1024)
      if (i < heroCutoff && (highQuality || i < Math.max(2, Math.floor(limit * 0.18)))) {
        tier = 1
      } else if (i < midCutoff && (mediumQuality || i < Math.floor(limit * 0.48))) {
        tier = 2
      }
    }

    // Crisp editorial size caps:
    // - Max 2 columns wide; ANY 2-column card is capped strictly at <= 4 rows (2x4 max, 2x3 for wide banners).
    // - High-res portrait cards stay strictly 1-column tall (1x5 or 1x6 max).
    // - Medium & compact cards form 1x3 / 1x4 / 1x5 rhythmic tiers around hero cards.
    let size: BentoSize
    if (asset.kind === 'audio') {
      size = { colSpan: 1, rowSpan: 3 }
    } else if (tier === 1) {
      if (aspect < 0.82) {
        size = { colSpan: 1, rowSpan: fitRow(1, 5, 6) }
      } else if (canSpanTwo && twoColUsed < maxTwoCol) {
        if (aspect >= 1.75) {
          size = { colSpan: 2, rowSpan: fitRow(2, 3, 4) }
        } else {
          size = { colSpan: 2, rowSpan: fitRow(2, 4, 4) }
        }
        twoColUsed++
      } else {
        size = aspect >= 1.25
          ? { colSpan: 1, rowSpan: fitRow(1, 3, 4) }
          : { colSpan: 1, rowSpan: fitRow(1, 4, 4) }
      }
    } else if (tier === 2) {
      if (aspect >= 1.32 && canSpanTwo && twoColUsed < maxTwoCol && (midWideCounter++ % 3 === 0)) {
        size = { colSpan: 2, rowSpan: fitRow(2, aspect >= 1.75 ? 3 : 4, 4) }
        twoColUsed++
      } else if (aspect < 0.85) {
        size = { colSpan: 1, rowSpan: fitRow(1, 4, 5) }
      } else if (aspect >= 1.25) {
        size = { colSpan: 1, rowSpan: fitRow(1, 3, 4) }
      } else {
        size = { colSpan: 1, rowSpan: fitRow(1, 4, 4) }
      }
    } else {
      size = aspect < 0.85
        ? { colSpan: 1, rowSpan: fitRow(1, 3, 4) }
        : { colSpan: 1, rowSpan: fitRow(1, 3, 3) }
    }

    // Hard editorial invariant: colSpan <= 2, rowSpan <= 6, and 2-col cards strictly <= 4 rows
    const cappedColSpan = clamp(integer(size.colSpan, 1), 1, Math.min(2, colCount))
    const maxRowsAllowed = cappedColSpan >= 2 ? 4 : 6
    const cappedMinRow = Math.min(Math.max(2, minRow), maxRowsAllowed)
    size = {
      colSpan: cappedColSpan,
      rowSpan: clamp(integer(size.rowSpan, 3), cappedMinRow, maxRowsAllowed)
    }
    sizes[id] = size
    entries.push({ id, size, tier })
  }

  // Pack with flat-landing bestFit + exact-fit lookahead backfill so 1-col cards hug 2-col hero cards with near-zero voids
  const cells = new Cells(colCount)
  const placed: Array<{ entry: Entry; rect: BentoRect }> = []
  const done = new Uint8Array(limit)
  const LOOKAHEAD = 16
  let minArrangeOneColRow = Infinity
  for (let i = 0; i < limit; i++) {
    if (entries[i].size.colSpan === 1 && entries[i].size.rowSpan < minArrangeOneColRow) {
      minArrangeOneColRow = entries[i].size.rowSpan
    }
  }
  const minArrangeRow = Number.isFinite(minArrangeOneColRow) ? minArrangeOneColRow : 2
  let head = 0
  let consecutiveBackfills = 0

  while (head < limit) {
    while (head < limit && done[head]) head++
    if (head >= limit) break

    const primary = entries[head]
    const primaryRect = primary.size.colSpan > 1
      ? cells.bestFit(primary.size, 0, 0, colCount, minArrangeRow, 2)
      : cells.first(primary.size, 0)

    if (primary.size.colSpan > 1 && consecutiveBackfills < 5) {
      const vp = cells.voidPenaltyUnder(primaryRect.col, primaryRect.colSpan, primaryRect.row, minArrangeRow)
      if (vp.totalVoid > 0 || primaryRect.row > 0) {
        let chosenIdx = -1
        let chosenRect: BentoRect | null = null
        let chosenScore = Infinity
        let inspected = 0
        for (let j = head + 1; j < limit && inspected < LOOKAHEAD; j++) {
          if (done[j]) continue
          inspected++
          const candidate = entries[j]
          if (candidate.size.colSpan !== 1) continue
          const candRect = cells.first(candidate.size, 0)
          if (candRect.row + candRect.rowSpan > primaryRect.row) continue
          const underWide = candRect.col >= primaryRect.col && candRect.col < primaryRect.col + primaryRect.colSpan
          const rem = underWide ? primaryRect.row - (candRect.row + candRect.rowSpan) : -1
          const createsSliver = rem > 0 && rem < minArrangeRow
          const score = (createsSliver ? 500 : 0) + (rem === 0 ? 0 : 30) + (underWide ? 0 : 70) + candRect.row * 4 + inspected * 0.5
          if (score < chosenScore) {
            chosenScore = score
            chosenIdx = j
            chosenRect = candRect
          }
        }
        if (chosenIdx >= 0 && chosenRect && chosenScore < 400) {
          done[chosenIdx] = 1
          cells.write(chosenRect)
          placed.push({ entry: entries[chosenIdx], rect: chosenRect })
          consecutiveBackfills++
          continue
        }
      }
    }

    done[head] = 1
    consecutiveBackfills = 0
    cells.write(primaryRect)
    placed.push({ entry: primary, rect: primaryRect })
  }

  // Gentle upward gap compaction for non-hero 1-col cards (avoiding moves that create unfillable slivers)
  placed.sort((a, b) => a.rect.row - b.rect.row || a.rect.col - b.rect.col)
  for (const item of placed) {
    if (item.entry.tier === 1 || item.entry.size.colSpan > 1) continue
    const cur = item.rect
    cells.write(cur, false)
    const lifted = cells.first(cur, 0)
    if (lifted.row < cur.row || (lifted.row === cur.row && lifted.col < cur.col)) {
      item.rect = lifted
      cells.write(lifted)
    } else {
      cells.write(cur)
    }
  }

  const coordinates: BentoCoordinates = {}
  for (const { entry, rect } of placed) {
    coordinates[entry.id] = { col: rect.col, row: rect.row }
  }

  return {
    colCount,
    sizes,
    coordinates,
    rankedIds: scored.map(item => item.id)
  }
}
