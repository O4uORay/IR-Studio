import { resolveAssetTimeInfo } from './colorAndMedia'

export const WINDOW_EDGE_RESIZE_DIP = 5
export const RIGHT_EDGE_WAKE_CLEARANCE_PX = 18
export const INSET_RAIL_RIGHT_UNDOCKED_PX = 22
export const INSET_RAIL_RIGHT_DOCKED_PX = 8
export const INSET_RAIL_WIDTH_PX = 18
export const DATE_BUBBLE_HIDE_DELAY_MS = 1000
export const RAIL_IDLE_HIDE_DELAY_MS = 1150

export interface InsetScrollRailInput {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  trackHeight: number
  minThumbHeight?: number
  rightDrawerDocked?: boolean
}

export interface InsetScrollRailMetrics {
  scrollable: boolean
  maxScroll: number
  progress: number
  thumbHeight: number
  thumbTop: number
  thumbCenterY: number
  rightInsetPx: number
  clearsWindowResizeEdge: boolean
  clearsDrawerWakeHotzone: boolean
}

export interface RailPointerScrollInput {
  pointerY: number
  trackTop: number
  trackHeight: number
  thumbHeight: number
  grabOffsetY: number
  maxScroll: number
}

export interface ScrollDateBubbleInfo {
  key: string
  monthLabel: string
  dayLabel: string
  year: string
  month: string
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function computeInsetScrollRailMetrics({
  scrollTop,
  scrollHeight,
  clientHeight,
  trackHeight,
  minThumbHeight = 40,
  rightDrawerDocked = false
}: InsetScrollRailInput): InsetScrollRailMetrics {
  const safeClient = Math.max(0, Number.isFinite(clientHeight) ? clientHeight : 0)
  const safeScrollHeight = Math.max(safeClient, Number.isFinite(scrollHeight) ? scrollHeight : 0)
  const safeTrack = Math.max(0, Number.isFinite(trackHeight) ? trackHeight : 0)
  const maxScroll = Math.max(0, safeScrollHeight - safeClient)
  const scrollable = maxScroll > 2 && safeTrack > 16 && safeClient > 0
  const rightInsetPx = rightDrawerDocked ? INSET_RAIL_RIGHT_DOCKED_PX : INSET_RAIL_RIGHT_UNDOCKED_PX

  if (!scrollable) {
    return {
      scrollable: false,
      maxScroll: 0,
      progress: 0,
      thumbHeight: 0,
      thumbTop: 0,
      thumbCenterY: 0,
      rightInsetPx,
      clearsWindowResizeEdge: rightDrawerDocked || rightInsetPx > WINDOW_EDGE_RESIZE_DIP,
      clearsDrawerWakeHotzone: rightDrawerDocked || rightInsetPx >= RIGHT_EDGE_WAKE_CLEARANCE_PX
    }
  }

  const ratio = safeClient / safeScrollHeight
  const boundedMin = Math.min(minThumbHeight, Math.max(24, safeTrack * 0.45))
  const thumbHeight = clamp(Math.round(safeTrack * ratio), boundedMin, Math.max(boundedMin, safeTrack - 12))
  const progress = clamp((Number.isFinite(scrollTop) ? scrollTop : 0) / maxScroll, 0, 1)
  const travel = Math.max(0, safeTrack - thumbHeight)
  const thumbTop = progress * travel
  const thumbCenterY = thumbTop + thumbHeight / 2

  return {
    scrollable: true,
    maxScroll,
    progress,
    thumbHeight,
    thumbTop,
    thumbCenterY,
    rightInsetPx,
    clearsWindowResizeEdge: rightDrawerDocked || rightInsetPx > WINDOW_EDGE_RESIZE_DIP,
    clearsDrawerWakeHotzone: rightDrawerDocked || rightInsetPx >= RIGHT_EDGE_WAKE_CLEARANCE_PX
  }
}

export function scrollTopFromRailPointer({
  pointerY,
  trackTop,
  trackHeight,
  thumbHeight,
  grabOffsetY,
  maxScroll
}: RailPointerScrollInput): number {
  if (maxScroll <= 0) return 0
  const travel = Math.max(1, trackHeight - thumbHeight)
  const rawThumbTop = pointerY - trackTop - grabOffsetY
  const progress = clamp(rawThumbTop / travel, 0, 1)
  return progress * maxScroll
}

export function clampDateBubbleY(thumbCenterY: number, trackHeight: number, bubbleHeight = 42): number {
  const half = bubbleHeight / 2
  const min = Math.min(half + 4, trackHeight / 2)
  const max = Math.max(min, trackHeight - half - 4)
  return clamp(thumbCenterY, min, max)
}

export function formatScrollDateBubble(asset?: {
  exifTakenAt?: number
  takenAt?: number
  modifiedAt?: number
  indexedAt?: number
} | null): ScrollDateBubbleInfo | null {
  if (!asset) return null
  const info = resolveAssetTimeInfo(asset)
  if (!info) return null
  const [year = '', month = ''] = info.ym.split('-')
  const monthNum = Number.parseInt(month, 10)
  const monthLabel = year && Number.isFinite(monthNum) ? `${year}年${monthNum}月` : info.labelYm
  return {
    key: info.ymd,
    monthLabel,
    dayLabel: info.ymd,
    year,
    month
  }
}

type ViewportItem = { asset: { path: string }; box: { x: number; y: number; h: number } }

export function indexViewportItems<T extends ViewportItem>(source: readonly T[]) {
  // The normal masonry layout already has row/column order. Drag and resize
  // previews can move cards between rows, so sort those only when needed.
  const compare = (a: T, b: T) => a.box.y - b.box.y || a.box.x - b.box.x
  const items = source.slice()
  for (let i = 1; i < items.length; i++) {
    if (compare(items[i - 1], items[i]) > 0) {
      items.sort(compare)
      break
    }
  }
  const bottoms = new Array<number>(items.length)
  const byPath = new Map<string, T>()
  let bottom = 0
  for (let i = 0; i < items.length; i++) {
    const { asset, box } = items[i]
    bottom = Math.max(bottom, box.y + box.h)
    bottoms[i] = bottom
    byPath.set(asset.path, items[i])
  }
  return { items, bottoms, byPath }
}

type RubberItem = ViewportItem & { box: { w: number } }
type Point = { left: number; top: number }

// Bind to the committed layout for one gesture. The first selected path is
// the primary asset, so the layout map's insertion order must be retained.
export function createGalleryRubberSelection({ layout, index }: {
  layout: { positions: ReadonlyMap<string, RubberItem['box']> }
  index: { items: readonly RubberItem[]; bottoms: readonly number[] }
}) {
  let rank: Map<string, number> | undefined
  return (rect: Point & { width: number; height: number }, stage: Point) => {
    const right = rect.left + rect.width, bottom = rect.top + rect.height
    const paths: string[] = []
    // Include cards just touching the band. The scroll index normally skips
    // an exact edge, so start one pixel earlier and test precise bounds below.
    const start = firstViewportItem(index.bottoms, rect.top - stage.top - 1)
    for (let i = start; i < index.items.length; i++) {
      const { asset, box } = index.items[i]
      const y = stage.top + box.y
      if (y > bottom) break
      const x = stage.left + box.x
      if (x + box.w < rect.left || x > right || y + box.h < rect.top) continue
      if (layout.positions.get(asset.path) === box) paths.push(asset.path)
    }
    if (paths.length > 1) {
      if (!rank) {
        rank = new Map()
        for (const path of layout.positions.keys()) rank.set(path, rank.size)
      }
      const order = rank
      paths.sort((a, b) => order.get(a)! - order.get(b)!)
    }
    return new Set(paths)
  }
}

export function firstViewportItem(bottoms: readonly number[], threshold: number): number {
  let lo = 0
  let hi = bottoms.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (bottoms[mid] <= threshold) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function viewportTopAsset<T extends ViewportItem>(index: ReturnType<typeof indexViewportItems<T>>, top: number) {
  const threshold = Math.max(0, top) + 28
  const first = firstViewportItem(index.bottoms, threshold)
  let best = index.items[first]
  if (!best) return (index.items.at(-1)?.asset ?? null) as T['asset'] | null
  const topBand = best.box.y + 6
  for (let i = first + 1; i < index.items.length && index.items[i].box.y <= topBand; i++) {
    const entry = index.items[i]
    if (entry.box.y + entry.box.h > threshold && entry.box.x < best.box.x) best = entry
  }
  return best.asset as T['asset']
}

export function pickViewportTopAsset<T>(
  ordered: readonly { asset: T; box: { x: number; y: number; h: number } }[],
  scrollTop: number,
  topMarginPx = 28
): T | null {
  if (!ordered.length) return null
  const threshold = Math.max(0, scrollTop) + topMarginPx
  let best: { asset: T; box: { x: number; y: number; h: number } } | null = null
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]
    if (item.box.y + item.box.h <= threshold) continue
    if (
      !best ||
      item.box.y < best.box.y - 6 ||
      (Math.abs(item.box.y - best.box.y) <= 6 && item.box.x < best.box.x)
    ) {
      best = item
    }
  }
  return best ? best.asset : ordered[ordered.length - 1].asset
}

export function shouldShowDateBubble(state: {
  scrolling: boolean
  dragging: boolean
  bubble: ScrollDateBubbleInfo | null
  enabled?: boolean
}): boolean {
  if (state.enabled === false) return false
  return Boolean(state.bubble && (state.scrolling || state.dragging))
}
