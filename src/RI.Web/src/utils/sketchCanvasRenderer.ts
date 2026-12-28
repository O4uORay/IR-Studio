import { ribbons } from './bookArt'
import { hex } from './brushEngine'
import { computeSurfaceViewBoxHeight } from './inkSession'
import type { BookPageStroke } from './notebookBookshelfModel'

const LEGACY_COLORS: Record<string, string> = {
  '0': '#302b26',
  '1': '#ce4334',
  '2': '#28599e',
  '3': '#61853c',
  '4': '#efa51a',
  '5': '#ec8dab'
}

export function resolveStrokeFill(color: string): string {
  if (hex(color)) return color
  return LEGACY_COLORS[color] ?? '#252326'
}

/**
 * Draws a single stroke onto a 2D canvas using the exact same `ribbons()` geometry
 * as TryPaper and BookJournal so visual strokes are mathematically 1:1 identical.
 */
export function drawStrokeToCanvas(
  ctx: CanvasRenderingContext2D,
  stroke: BookPageStroke,
  canvasWidth: number,
  canvasHeight: number,
  vbHeight: number,
  darkPaper = false
) {
  if (!stroke.points.length || canvasWidth <= 0 || canvasHeight <= 0) return
  const parts = ribbons(stroke, vbHeight)
  if (!parts.length) return

  const scaleX = canvasWidth / 1000
  const scaleY = canvasHeight / vbHeight

  ctx.save()
  ctx.scale(scaleX, scaleY)
  ctx.fillStyle = resolveStrokeFill(stroke.color)
  if (stroke.tool === 'marker') {
    ctx.globalCompositeOperation = darkPaper ? 'screen' : 'multiply'
  } else {
    ctx.globalCompositeOperation = 'source-over'
  }

  for (const part of parts) {
    ctx.globalAlpha = part.opacity
    ctx.fill(new Path2D(part.d))
  }
  ctx.restore()
}

/** Rebuilds the entire committed layer from scratch (used on page load, undo, redo, erase, clear). */
export function renderAllStrokesToCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: readonly BookPageStroke[],
  canvasWidth: number,
  canvasHeight: number,
  vbHeight: number,
  hiddenIds?: ReadonlySet<string>,
  darkPaper = false
) {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight)
  for (const stroke of strokes) {
    if (hiddenIds?.has(stroke.id)) continue
    drawStrokeToCanvas(ctx, stroke, canvasWidth, canvasHeight, vbHeight, darkPaper)
  }
}

/** Renders a clean, document-resolution PNG export of the current sketchbook page. */
export function exportSketchPageToPngBase64(
  strokes: readonly BookPageStroke[],
  paperWidth: number,
  paperHeight: number,
  paperBg = '#FFFFFF',
  scale = 1
): string {
  const outW = Math.round(paperWidth * scale)
  const outH = Math.round(paperHeight * scale)
  const vbHeight = computeSurfaceViewBoxHeight(paperWidth, paperHeight, (1000 * paperHeight) / Math.max(1, paperWidth))
  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法初始化导出画布')
  renderAllStrokesToCanvas(ctx, strokes, outW, outH, vbHeight, undefined, false)
  ctx.globalCompositeOperation="destination-over"
  ctx.fillStyle=paperBg
  ctx.fillRect(0,0,outW,outH)
  const dataUrl = canvas.toDataURL('image/png')
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('导出 PNG 编码失败')
  return dataUrl.slice(comma + 1)
}
