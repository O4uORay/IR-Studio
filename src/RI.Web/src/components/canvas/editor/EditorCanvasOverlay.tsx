import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../../utils/uiLanguage.ts'
import { memo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { AnyEffectNode, BlurParams, GradientParams, PixelCropRect } from '../../../utils/imageEffects'

export type CropAspectPreset = 'free' | 'original' | '1:1' | '4:3' | '3:2' | '16:9' | '9:16' | '4:5'
export type CanvasGuideMode = 'auto' | 'pinned' | 'hidden'

interface EditorCanvasOverlayProps {
  /** Displayed image pixel box inside the stage container */
  displayWidth: number
  displayHeight: number
  /** Oriented image natural pixel dimensions (used for crop mode exact pixel math) */
  orientedWidth: number
  orientedHeight: number
  /** Crop mode active */
  cropMode: boolean
  cropRect: PixelCropRect
  cropAspect: CropAspectPreset
  straightenActive: boolean
  onChangeCrop: (next: PixelCropRect) => void
  /** Active selected effect node (for on-canvas direct control lines) */
  selectedEffect?: AnyEffectNode
  onDraftEffectParams: (id: string, patch: Record<string, unknown>) => void
  onCommitEffect: () => void
  /** Split compare mode */
  splitCompare: boolean
  splitRatio: number
  onChangeSplitRatio: (ratio: number) => void
  /** Split divider handle awake state (strictly click-to-wake, click-outside-to-hide, NO auto-hide timer!) */
  splitHandleAwake?: boolean
  onSplitHandleAwakeChange?: (awake: boolean) => void
  /** Disable interactions while space-panning */
  panning: boolean
  /** Legacy boolean hideGuides kept for compatibility */
  hideGuides?: boolean
  /** Unified P0-04 guide visibility mode: auto-fade (default), pinned, or hidden */
  guideMode?: CanvasGuideMode
  /** Whether pointer is actively hovering / interacting near the canvas stage */
  stagePointerActive?: boolean
  /** Callback to restore guides when hidden */
  onRestoreGuides?: () => void
}

type CropHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export function aspectRatioValue(preset: CropAspectPreset, ow: number, oh: number): number | null {
  switch (preset) {
    case 'free': return null
    case 'original': return ow / Math.max(1, oh)
    case '1:1': return 1
    case '4:3': return 4 / 3
    case '3:2': return 3 / 2
    case '16:9': return 16 / 9
    case '9:16': return 9 / 16
    case '4:5': return 4 / 5
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/**
 * Direct On-Canvas Interactive Manipulation Overlay:
 * 1) Visual Crop Box: 8 precision handles (NW/N/NE/E/SE/S/SW/W), interior pan, outer dark mask,
 *    rule-of-thirds grid, straighten alignment grid, aspect ratio lock, exact integer pixel coordinates.
 * 2) Direct Effect Control Lines:
 *    - Tilt-Shift Blur: draggable focus band axis + twin boundary handles (like Reference 03.png).
 *    - Radial Blur: draggable center + outer radius ring.
 *    - Directional Blur: draggable vector direction arrow.
 *    - Gradient Filter: draggable start/end control line (like Reference 06.png).
 * 3) Split-Screen Before/After divider handle.
 */
export const EditorCanvasOverlay = memo(function EditorCanvasOverlay({
  displayWidth,
  displayHeight,
  orientedWidth,
  orientedHeight,
  cropMode,
  cropRect,
  cropAspect,
  straightenActive,
  onChangeCrop,
  selectedEffect,
  onDraftEffectParams,
  onCommitEffect,
  splitCompare,
  splitRatio,
  onChangeSplitRatio,
  splitHandleAwake = false,
  onSplitHandleAwakeChange,
  panning,
  hideGuides = false,
  guideMode,
  stagePointerActive = true,
  onRestoreGuides
}: EditorCanvasOverlayProps) {
  useUiLocale()

  const overlayRef = useRef<HTMLDivElement>(null)
  const [draggingLine, setDraggingLine] = useState(false)
  const effectiveGuideMode: CanvasGuideMode = guideMode ?? (hideGuides ? 'hidden' : 'auto')
  const guidesFaded = effectiveGuideMode === 'auto' && !stagePointerActive && !draggingLine
  const guidesHidden = effectiveGuideMode === 'hidden'
  const cropDragRef = useRef<{
    handle: CropHandle
    startX: number
    startY: number
    startRect: PixelCropRect
  } | null>(null)

  const lineDragRef = useRef<{
    kind: 'p1' | 'p2' | 'mid' | 'dirEnd' | 'split'
    effectId: string
    startClientX: number
    startClientY: number
    init: { x1: number; y1: number; x2: number; y2: number; radius?: number }
  } | null>(null)

  if (displayWidth <= 0 || displayHeight <= 0) return null

  const minCropPx = Math.min(24, orientedWidth, orientedHeight)

  // === CROP HANDLERS ===
  const beginCropDrag = (handle: CropHandle) => (e: ReactPointerEvent) => {
    if (panning || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...cropRect }
    }
  }

  const moveCropDrag = (e: ReactPointerEvent) => {
    const drag = cropDragRef.current
    if (!drag || !overlayRef.current) return
    e.stopPropagation()
    const box = overlayRef.current.getBoundingClientRect()
    const scaleX = orientedWidth / Math.max(1, box.width)
    const scaleY = orientedHeight / Math.max(1, box.height)
    const dx = Math.round((e.clientX - drag.startX) * scaleX)
    const dy = Math.round((e.clientY - drag.startY) * scaleY)
    const sr = drag.startRect
    const ratio = aspectRatioValue(cropAspect, orientedWidth, orientedHeight)

    if (drag.handle === 'move') {
      const nx = clamp(sr.x + dx, 0, orientedWidth - sr.width)
      const ny = clamp(sr.y + dy, 0, orientedHeight - sr.height)
      onChangeCrop({ x: nx, y: ny, width: sr.width, height: sr.height })
      return
    }

    let left = sr.x
    let top = sr.y
    let right = sr.x + sr.width
    let bottom = sr.y + sr.height

    if (drag.handle.includes('w')) left = clamp(sr.x + dx, 0, right - minCropPx)
    if (drag.handle.includes('e')) right = clamp(sr.x + sr.width + dx, left + minCropPx, orientedWidth)
    if (drag.handle.includes('n')) top = clamp(sr.y + dy, 0, bottom - minCropPx)
    if (drag.handle.includes('s')) bottom = clamp(sr.y + sr.height + dy, top + minCropPx, orientedHeight)

    if (ratio !== null) {
      let w = right - left
      let h = bottom - top
      if (drag.handle === 'n' || drag.handle === 's') {
        w = Math.round(h * ratio)
        const cx = sr.x + sr.width * 0.5
        left = Math.round(cx - w * 0.5)
        right = left + w
        if (left < 0) { left = 0; right = Math.min(orientedWidth, w) }
        if (right > orientedWidth) { right = orientedWidth; left = Math.max(0, orientedWidth - w) }
        w = right - left
        h = Math.max(minCropPx, Math.round(w / ratio))
        if (drag.handle === 'n') top = bottom - h
        else bottom = top + h
      } else if (drag.handle === 'e' || drag.handle === 'w') {
        h = Math.round(w / ratio)
        const cy = sr.y + sr.height * 0.5
        top = Math.round(cy - h * 0.5)
        bottom = top + h
        if (top < 0) { top = 0; bottom = Math.min(orientedHeight, h) }
        if (bottom > orientedHeight) { bottom = orientedHeight; top = Math.max(0, orientedHeight - h) }
        h = bottom - top
        w = Math.max(minCropPx, Math.round(h * ratio))
        if (drag.handle === 'w') left = right - w
        else right = left + w
      } else {
        // Corner handle: project onto aspect ratio while keeping opposite corner anchored
        const targetH = Math.round(w / ratio)
        if (targetH <= (drag.handle.includes('n') ? bottom : orientedHeight - top) && targetH >= minCropPx) {
          h = targetH
        } else {
          h = clamp(h, minCropPx, drag.handle.includes('n') ? bottom : orientedHeight - top)
          w = Math.max(minCropPx, Math.round(h * ratio))
        }
        if (drag.handle.includes('w')) left = Math.max(0, right - w)
        else right = Math.min(orientedWidth, left + w)
        if (drag.handle.includes('n')) top = Math.max(0, bottom - h)
        else bottom = Math.min(orientedHeight, top + h)
        // Re-lock exact ratio after boundary clamp
        w = right - left
        h = bottom - top
        if (w / Math.max(1, h) > ratio) {
          w = Math.max(minCropPx, Math.round(h * ratio))
          if (drag.handle.includes('w')) left = right - w
          else right = left + w
        } else {
          h = Math.max(minCropPx, Math.round(w / ratio))
          if (drag.handle.includes('n')) top = bottom - h
          else bottom = top + h
        }
      }
    }

    onChangeCrop({
      x: Math.round(left),
      y: Math.round(top),
      width: Math.max(1, Math.round(right - left)),
      height: Math.max(1, Math.round(bottom - top))
    })
  }

  const endCropDrag = (e: ReactPointerEvent) => {
    if (!cropDragRef.current) return
    e.stopPropagation()
    cropDragRef.current = null
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    }
  }

  // === ON-CANVAS EFFECT CONTROL LINES ===
  const beginLineDrag = (
    kind: 'p1' | 'p2' | 'mid' | 'dirEnd' | 'split',
    effectId: string,
    init: { x1: number; y1: number; x2: number; y2: number; radius?: number }
  ) => (e: ReactPointerEvent) => {
    if (panning || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDraggingLine(true)
    lineDragRef.current = { kind, effectId, startClientX: e.clientX, startClientY: e.clientY, init }
  }

  const moveLineDrag = (e: ReactPointerEvent) => {
    const drag = lineDragRef.current
    if (!drag || !overlayRef.current) return
    e.stopPropagation()
    const box = overlayRef.current.getBoundingClientRect()
    const nx = clamp((e.clientX - box.left) / Math.max(1, box.width), 0, 1)
    const ny = clamp((e.clientY - box.top) / Math.max(1, box.height), 0, 1)

    if (drag.kind === 'split') {
      onSplitHandleAwakeChange?.(true)
      onChangeSplitRatio(clamp(nx, 0.04, 0.96))
      return
    }
    if (drag.kind === 'dirEnd') {
      const dx = nx - 0.5
      const dy = ny - 0.5
      const angle = Math.round((Math.atan2(dy, dx) * 180) / Math.PI)
      const radius = Math.round(clamp(Math.hypot(dx, dy) * 70, 1, 40) * 10) / 10
      onDraftEffectParams(drag.effectId, { angle, radius })
      return
    }
    if (drag.kind === 'p1') {
      onDraftEffectParams(drag.effectId, { x1: Math.round(nx * 1000) / 1000, y1: Math.round(ny * 1000) / 1000 })
      return
    }
    if (drag.kind === 'p2') {
      onDraftEffectParams(drag.effectId, { x2: Math.round(nx * 1000) / 1000, y2: Math.round(ny * 1000) / 1000 })
      return
    }
    if (drag.kind === 'mid') {
      const dx = (e.clientX - drag.startClientX) / Math.max(1, box.width)
      const dy = (e.clientY - drag.startClientY) / Math.max(1, box.height)
      onDraftEffectParams(drag.effectId, {
        x1: Math.round(clamp(drag.init.x1 + dx, 0, 1) * 1000) / 1000,
        y1: Math.round(clamp(drag.init.y1 + dy, 0, 1) * 1000) / 1000,
        x2: Math.round(clamp(drag.init.x2 + dx, 0, 1) * 1000) / 1000,
        y2: Math.round(clamp(drag.init.y2 + dy, 0, 1) * 1000) / 1000
      })
    }
  }

  const endLineDrag = (e: ReactPointerEvent) => {
    const drag = lineDragRef.current
    if (!drag) return
    e.stopPropagation()
    const wasEffect = drag.kind !== 'split'
    lineDragRef.current = null
    setDraggingLine(false)
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    }
    if (wasEffect) onCommitEffect()
  }

  // Compute crop visual box in %
  const leftPct = (cropRect.x / Math.max(1, orientedWidth)) * 100
  const topPct = (cropRect.y / Math.max(1, orientedHeight)) * 100
  const widthPct = (cropRect.width / Math.max(1, orientedWidth)) * 100
  const heightPct = (cropRect.height / Math.max(1, orientedHeight)) * 100

  // Determine active on-canvas effect control line
  const showBlurOverlay = !cropMode && !guidesHidden && selectedEffect?.enabled && selectedEffect.type === 'blur' && selectedEffect.params.mode !== 'gaussian'
  const showGradOverlay = !cropMode && !guidesHidden && selectedEffect?.enabled && selectedEffect.type === 'gradient'
  const hasAnyGuides = Boolean(
    (!cropMode && selectedEffect?.enabled && ((selectedEffect.type === 'blur' && selectedEffect.params.mode !== 'gaussian') || selectedEffect.type === 'gradient')) ||
    (!cropMode && splitCompare)
  )

  return (
    <div
      ref={overlayRef}
      className={`iep-canvas-overlay ${panning ? 'is-panning' : ''} ${guidesFaded ? 'is-guides-faded' : ''} ${draggingLine ? 'is-guides-dragging' : ''}`}
      data-guide-mode={effectiveGuideMode}
      data-guides-faded={guidesFaded ? 'true' : 'false'}
      style={{ width: displayWidth, height: displayHeight }}
    >
      {/* === 1. VISUAL CROP BOX WITH 8 HANDLES, OUTER MASK & RULE-OF-THIRDS === */}
      {cropMode && (
        <div className="iep-crop-layer" data-crop-overlay="true">
          {/* Outer dark veil built from 4 crisp panels around crop box */}
          <div className="iep-crop-mask" style={{ left: 0, top: 0, right: 0, height: `${topPct}%` }} />
          <div className="iep-crop-mask" style={{ left: 0, top: `${topPct + heightPct}%`, right: 0, bottom: 0 }} />
          <div className="iep-crop-mask" style={{ left: 0, top: `${topPct}%`, width: `${leftPct}%`, height: `${heightPct}%` }} />
          <div className="iep-crop-mask" style={{ left: `${leftPct + widthPct}%`, top: `${topPct}%`, right: 0, height: `${heightPct}%` }} />

          <div
            className={`iep-crop-box ${straightenActive ? 'is-straightening' : ''}`}
            data-crop-box="true"
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`
            }}
            onPointerDown={beginCropDrag('move')}
            onPointerMove={moveCropDrag}
            onPointerUp={endCropDrag}
            onPointerCancel={endCropDrag}
          >
            {/* Rule of thirds grid */}
            <span className="iep-crop-grid-v" style={{ left: '33.333%' }} />
            <span className="iep-crop-grid-v" style={{ left: '66.666%' }} />
            <span className="iep-crop-grid-h" style={{ top: '33.333%' }} />
            <span className="iep-crop-grid-h" style={{ top: '66.666%' }} />
            {/* Extra fine alignment grid while straightening */}
            {straightenActive && (
              <>
                <span className="iep-crop-grid-v is-fine" style={{ left: '16.66%' }} />
                <span className="iep-crop-grid-v is-fine" style={{ left: '50%' }} />
                <span className="iep-crop-grid-v is-fine" style={{ left: '83.33%' }} />
                <span className="iep-crop-grid-h is-fine" style={{ top: '16.66%' }} />
                <span className="iep-crop-grid-h is-fine" style={{ top: '50%' }} />
                <span className="iep-crop-grid-h is-fine" style={{ top: '83.33%' }} />
              </>
            )}

            {/* Live pixel badge */}
            <span className="iep-crop-dim-badge" aria-hidden="true">
              {cropRect.width} × {cropRect.height} px
            </span>

            {/* 8 draggable handles (4 corners + 4 edges) */}
            {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as CropHandle[]).map(h => (
              <span
                key={h}
                className={`iep-crop-handle iep-ch-${h}`}
                data-crop-handle={h}
                onPointerDown={beginCropDrag(h)}
                onPointerMove={moveCropDrag}
                onPointerUp={endCropDrag}
                onPointerCancel={endCropDrag}
              />
            ))}
          </div>
        </div>
      )}

      {/* === 2. TILT-SHIFT / RADIAL / DIRECTIONAL BLUR ON-CANVAS CONTROL LINES === */}
      {showBlurOverlay && selectedEffect?.type === 'blur' && (() => {
        const p = selectedEffect.params as BlurParams
        const w = displayWidth
        const h = displayHeight
        const x1 = p.x1 * w, y1 = p.y1 * h
        const x2 = p.x2 * w, y2 = p.y2 * h
        const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5

        if (p.mode === 'directional') {
          const rad = (p.angle * Math.PI) / 180
          const len = Math.min(w, h) * Math.max(0.08, p.radius / 70)
          const ex = w * 0.5 + Math.cos(rad) * len
          const ey = h * 0.5 + Math.sin(rad) * len
          return (
            <svg className="iep-control-svg" viewBox={`0 0 ${w} ${h}`} data-canvas-overlay="blur-directional">
              <line x1={w * 0.5} y1={h * 0.5} x2={ex} y2={ey} className="iep-ctrl-dashed" />
              <circle cx={w * 0.5} cy={h * 0.5} r="5" className="iep-ctrl-anchor" />
              <circle
                cx={ex} cy={ey} r="8"
                className="iep-ctrl-handle"
                data-overlay-handle="dirEnd"
                onPointerDown={beginLineDrag('dirEnd', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2, radius: p.radius })}
                onPointerMove={moveLineDrag}
                onPointerUp={endLineDrag}
                onPointerCancel={endLineDrag}
              />
            </svg>
          )
        }

        // Perpendicular unit vector for tilt-shift focus plane line (like Reference 03.png!)
        const vx = x2 - x1
        const vy = y2 - y1
        const segLen = Math.max(12, Math.hypot(vx, vy))
        const px = -vy / segLen
        const py = vx / segLen
        const span = Math.max(w, h) * 1.2

        return (
          <svg className="iep-control-svg" viewBox={`0 0 ${w} ${h}`} data-canvas-overlay={`blur-${p.mode}`}>
            {p.mode === 'tiltShift' ? (
              <>
                {/* Main center focus line (solid gold) */}
                <line x1={mx - px * span} y1={my - py * span} x2={mx + px * span} y2={my + py * span} className="iep-ctrl-solid" />
                {/* Axis dashed guide connecting P1 -> P2 */}
                <line x1={x1} y1={y1} x2={x2} y2={y2} className="iep-ctrl-dashed" />
                {/* Upper & lower blur start lines */}
                <line x1={x1 - px * 42} y1={y1 - py * 42} x2={x1 + px * 42} y2={y1 + py * 42} className="iep-ctrl-tick" />
                <line x1={x2 - px * 42} y1={y2 - py * 42} x2={x2 + px * 42} y2={y2 + py * 42} className="iep-ctrl-tick" />
              </>
            ) : (
              <>
                {/* Radial focus inner & outer feather rings */}
                <circle cx={mx} cy={my} r={segLen * 0.25} className="iep-ctrl-solid" fill="none" />
                <circle cx={mx} cy={my} r={segLen * 0.5} className="iep-ctrl-dashed" fill="none" />
                <line x1={x1} y1={y1} x2={x2} y2={y2} className="iep-ctrl-tick" opacity="0.55" />
              </>
            )}
            <circle
              cx={mx} cy={my} r="7"
              className="iep-ctrl-handle is-center"
              data-overlay-handle="mid"
              onPointerDown={beginLineDrag('mid', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 })}
              onPointerMove={moveLineDrag}
              onPointerUp={endLineDrag}
              onPointerCancel={endLineDrag}
            />
            <circle
              cx={x1} cy={y1} r="7.5"
              className="iep-ctrl-handle"
              data-overlay-handle="p1"
              onPointerDown={beginLineDrag('p1', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 })}
              onPointerMove={moveLineDrag}
              onPointerUp={endLineDrag}
              onPointerCancel={endLineDrag}
            />
            <circle
              cx={x2} cy={y2} r="7.5"
              className="iep-ctrl-handle"
              data-overlay-handle="p2"
              onPointerDown={beginLineDrag('p2', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 })}
              onPointerMove={moveLineDrag}
              onPointerUp={endLineDrag}
              onPointerCancel={endLineDrag}
            />
          </svg>
        )
      })()}

      {/* === 3. GRADIENT FILTER ON-CANVAS CONTROL LINE (Reference 06.png) === */}
      {showGradOverlay && selectedEffect?.type === 'gradient' && (() => {
        const p = selectedEffect.params as GradientParams
        const w = displayWidth
        const h = displayHeight
        const x1 = p.x1 * w, y1 = p.y1 * h
        const x2 = p.x2 * w, y2 = p.y2 * h
        const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5
        const vx = x2 - x1, vy = y2 - y1
        const len = Math.max(10, Math.hypot(vx, vy))
        const px = -vy / len, py = vx / len

        return (
          <svg className="iep-control-svg" viewBox={`0 0 ${w} ${h}`} data-canvas-overlay="gradient">
            <line x1={x1} y1={y1} x2={x2} y2={y2} className="iep-ctrl-dashed" />
            <line x1={x1 - px * 28} y1={y1 - py * 28} x2={x1 + px * 28} y2={y1 + py * 28} className="iep-ctrl-solid" />
            <line x1={x2 - px * 28} y1={y2 - py * 28} x2={x2 + px * 28} y2={y2 + py * 28} className="iep-ctrl-tick" />
            <circle
              cx={mx} cy={my} r="6"
              className="iep-ctrl-handle is-center"
              data-overlay-handle="mid"
              onPointerDown={beginLineDrag('mid', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 })}
              onPointerMove={moveLineDrag}
              onPointerUp={endLineDrag}
              onPointerCancel={endLineDrag}
            />
            <circle
              cx={x1} cy={y1} r="7.5"
              className="iep-ctrl-handle"
              data-overlay-handle="p1"
              onPointerDown={beginLineDrag('p1', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 })}
              onPointerMove={moveLineDrag}
              onPointerUp={endLineDrag}
              onPointerCancel={endLineDrag}
            />
            <circle
              cx={x2} cy={y2} r="7.5"
              className="iep-ctrl-handle"
              data-overlay-handle="p2"
              onPointerDown={beginLineDrag('p2', selectedEffect.id, { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 })}
              onPointerMove={moveLineDrag}
              onPointerUp={endLineDrag}
              onPointerCancel={endLineDrag}
            />
          </svg>
        )
      })()}

      {/* === 4. IR PRISM SPLIT COMPARE: 1px HAIRLINE + 16px HIT AREA + CLICK-TO-WAKE HANDLE (NO TIMER!) === */}
      {!cropMode && splitCompare && (
        <div
          className={`iep-split-hit ${splitHandleAwake ? 'is-handle-awake' : ''} ${draggingLine && lineDragRef.current?.kind === 'split' ? 'is-dragging' : ''}`}
          data-split-divider="true"
          data-split-handle-awake={splitHandleAwake ? 'true' : 'false'}
          style={{ left: `${splitRatio * 100}%` }}
          title={splitHandleAwake ? ui("拖动调整分屏位置 · 点击画面其他位置隐藏手柄") : ui("单击唤醒分屏手柄或直接左右拖动对比")}
          onPointerDown={e => {
            if (panning || e.button !== 0) return
            onSplitHandleAwakeChange?.(true)
            beginLineDrag('split', '', { x1: 0, y1: 0, x2: 0, y2: 0 })(e)
          }}
          onPointerMove={moveLineDrag}
          onPointerUp={endLineDrag}
          onPointerCancel={endLineDrag}
        >
          <span className="iep-split-hairline" aria-hidden="true" />
          <span
            className={`prism-split-knob ${splitHandleAwake ? 'is-visible' : ''}`}
            data-split-handle="true"
            aria-hidden={!splitHandleAwake}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M4.5 4.2L1.8 7L4.5 9.8M9.5 4.2L12.2 7L9.5 9.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </div>
      )}

      {/* === 5. HIDDEN GUIDES RE-ENTRY PILL (never traps the user without a restore handle) === */}
      {!cropMode && guidesHidden && hasAnyGuides && onRestoreGuides && (
        <button
          type="button"
          className="iep-guides-restore-pill"
          data-restore-guides="true"
          onClick={onRestoreGuides}
          title={ui("恢复显示画布辅助控制线与分屏标记 (H)")}
        >
          {ui("显示辅助线 (H)")}
        </button>
      )}
    </div>
  )
})
