import { clamp, point } from './bookArt.ts'
import { brushStroke, stabilizer, type Pen, type Prefs } from './brushEngine.ts'
import { DEFAULT_SKETCH_HEIGHT, DEFAULT_SKETCH_WIDTH, uid, type ArtPoint, type BookPageStroke } from './notebookBookshelfModel.ts'

/** Default simulated mouse pressure shared across TryPaper, BookJournal and Sketchbook. */
export const MOUSE_SIMULATED_PRESSURE = 0.54

/** Computes the isotropic SVG viewBox height (width = 1000) matching the actual surface aspect ratio. */
export function computeSurfaceViewBoxHeight(width: number, height: number, fallback = 1300): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 1 || height <= 1) return fallback
  const ratio = (1000 * height) / width
  return Number.isFinite(ratio) && ratio > 10 ? Math.round(ratio * 100) / 100 : fallback
}

export type InkSurfaceRect = { left: number; top: number; width: number; height: number }

export type LiveInkSession = {
  readonly stroke: BookPageStroke
  /** Feeds a PointerEvent (automatically expanding getCoalescedEvents) and returns live points. */
  pushEvent: (event: PointerEvent, rect: InkSurfaceRect) => {
    points: ArtPoint[]
    isPen: boolean
    lastPoint: ArtPoint | undefined
  }
  /** Finalizes the stroke with end-follow + arc-length refinement + simplification. */
  finish: () => BookPageStroke
}

/**
 * Unified ink stroke input session shared by TryPaper (InkSettings), BookJournal and Sketchbook.
 * Guarantees identical coalesced sampling, mouse pressure simulation (0.54), stabilizer damping,
 * corner protection, and pointer-up refinement across all drawing surfaces.
 */
export function createLiveInkSession(
  cfg: Prefs,
  tool: Pen,
  pageIndex: number,
  surfaceWidth: number,
  surfaceHeight: number
): LiveInkSession {
  const safeW = Math.max(1, surfaceWidth)
  const safeH = Math.max(1, surfaceHeight)
  const path = stabilizer(cfg, tool, safeW, safeH)
  const stroke = brushStroke(uid(), pageIndex, tool, cfg)

  let lastPoint: ArtPoint | undefined

  function pushEvent(event: PointerEvent, rect: InkSurfaceRect) {
    const rw = Math.max(1, rect.width)
    const rh = Math.max(1, rect.height)
    const coalesced = event.getCoalescedEvents?.()
    const samples = coalesced && coalesced.length > 0 ? coalesced : [event]
    let isPen = event.pointerType === 'pen'
    for (const sample of samples) {
      const pen = sample.pointerType === 'pen'
      if (pen) isPen = true
      const rawPressure = pen ? sample.pressure : MOUSE_SIMULATED_PRESSURE
      const pt = point((sample.clientX - rect.left) / rw, (sample.clientY - rect.top) / rh, rawPressure)
      path.push(pt, sample.timeStamp, pen)
      lastPoint = pt
    }
    return { points: path.points, isPen, lastPoint }
  }

  function finish(): BookPageStroke {
    return { ...stroke, points: path.finish() }
  }

  return { stroke, pushEvent, finish }
}

/**
 * Proportion-preserving lossless mapping from TryPaper normalized strokes (sourceW x sourceH)
 * into a sketchbook page (targetW x targetH), keeping strokes centered, unstretched and 100% editable.
 */
export function mapTryPaperStrokesToPage(
  strokes: BookPageStroke[],
  sourceWidth: number,
  sourceHeight: number,
  targetWidth = DEFAULT_SKETCH_WIDTH,
  targetHeight = DEFAULT_SKETCH_HEIGHT,
  paddingRatio = 0.06
): BookPageStroke[] {
  const sw = Math.max(1, sourceWidth)
  const sh = Math.max(1, sourceHeight)
  const tw = Math.max(1, targetWidth)
  const th = Math.max(1, targetHeight)
  const usableW = tw * (1 - paddingRatio * 2)
  const usableH = th * (1 - paddingRatio * 2)
  const scale = Math.min(usableW / sw, usableH / sh)
  const drawW = sw * scale
  const drawH = sh * scale
  const offX = (tw - drawW) / 2
  const offY = (th - drawH) / 2
  const sizeScale = drawW / tw

  return strokes.map(s => ({
    ...s,
    id: uid(),
    pageIndex: 0,
    size: Math.max(1, Math.round(s.size * sizeScale * 100) / 100),
    points: s.points.map(([x, y, p]): ArtPoint => [
      Math.round(clamp((offX + x * drawW) / tw) * 10000) / 10000,
      Math.round(clamp((offY + y * drawH) / th) * 10000) / 10000,
      p
    ])
  }))
}
