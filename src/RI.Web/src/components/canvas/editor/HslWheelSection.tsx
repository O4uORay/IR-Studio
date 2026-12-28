import { tr, useInterfaceLanguage, inEnglish } from '../../../utils/uiLanguage'
import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react'
import {
  applyNeutralZoneDamping,
  HSL_BANDS, HSL_HUE_RANGE, hslReference,
  hslValueToRadius,
  normalizeCurve7,
  type Curve7,
  type HslBandKey,
  type HslParams
} from '../../../utils/imageEffects'
export { applyNeutralZoneDamping, hslValueToRadius }
import { ColorGradientSlider } from './ColorGradientSlider'

interface HslWheelSectionProps {
  params: HslParams
  disabled?: boolean
  /** Show bottom 7-bar Luma vs Sat and Sat vs Sat controls (true in full editor, optional in sketchbook) */
  showCurves?: boolean
  onChange: (patch: Partial<HslParams>) => void
  onCommit: () => void
  onCancel?: () => void
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

interface NodeDragSession {
  bandKey: HslBandKey
  startX: number
  startY: number
  initHue: number
  initSat: number
  initLuma: number
  radUx: number
  radUy: number
  tanUx: number
  tanUy: number
  moved: boolean
}

/**
 * Interactive 8-node HSL color disc (left: Hue + Saturation; right: Luminance per hue band)
 * P0-03 Precision Feel Overhaul:
 * - Completely decoupled from visual radius (no more 15.68px full-range jump!).
 * - Relative delta drag projected onto each band's radial & tangential axes:
 *   Full 100-unit travel requires 115px drag (or 460px while holding Shift for 0.25x ultra-fine mode).
 * - Clicking a node selects the color band cleanly WITHOUT jumping values.
 * - Full pointer capture so dragging stays silky smooth even outside the disc.
 * - Keyboard arrow nudging + Double-click node reset.
 */
const HslInteractiveDisc = memo(function HslInteractiveDisc({
  mode,
  size = 128,
  params,
  activeBand,
  disabled,
  onSelectBand,
  onChange,
  onCommit,
  onCancel
}: {
  mode: 'sat' | 'luma'
  size?: number
  params: HslParams
  activeBand: HslBandKey
  disabled?: boolean
  onSelectBand: (key: HslBandKey) => void
  onChange: (patch: Partial<HslParams>) => void
  onCommit: () => void
  onCancel?: () => void
}) {
  useInterfaceLanguage()
  const dragRef = useRef<NodeDragSession | null>(null)
  const [draggingBand, setDraggingBand] = useState<HslBandKey | null>(null)
  const [fineMode, setFineMode] = useState(false)

  const center = size * 0.5
  const maxR = size * 0.5
  const neutralRingR = maxR * 0.78 // spacious 78% R neutral reference ring (value = 0)
  const innerLimitR = maxR * 0.10  // -100% inner boundary
  const outerLimitR = maxR * 0.96  // +100% outer boundary

  // Decoupled physical mouse travel scaled to spacious disc geometry; Shift or Alt enters 0.2x ultra-fine mode
  const FULL_TRAVEL_PX = Math.max(88, Math.round(maxR * 1.15))
  const HUE_TRAVEL_PX = Math.max(100, Math.round(maxR * 1.25))

  const applyNodeDelta = (clientX: number, clientY: number, fineKey: boolean) => {
    const sess = dragRef.current
    if (!sess) return
    const dx = clientX - sess.startX
    const dy = clientY - sess.startY
    if (!sess.moved && Math.hypot(dx, dy) < 2) return
    sess.moved = true
    setFineMode(fineKey)

    const gain = fineKey ? 0.2 : 1.0
    const radialPx = dx * sess.radUx + dy * sess.radUy
    const tangPx = dx * sess.tanUx + dy * sess.tanUy
    const cur = params[sess.bandKey]

    if (mode === 'sat') {
      const rawDeltaSat = (radialPx / FULL_TRAVEL_PX) * 100 * gain
      const nextSat = Math.round(clamp(
        fineKey ? sess.initSat + rawDeltaSat : applyNeutralZoneDamping(rawDeltaSat, sess.initSat),
        -100,
        100
      ))
      // Subtle 4px tangential deadzone so pure radial saturation drags stay clean
      const effTang = Math.abs(tangPx) > 4 ? tangPx - Math.sign(tangPx) * 4 : 0
      const rawDeltaHue = (effTang / HUE_TRAVEL_PX) * 100 * gain
      const nextHue = Math.round(clamp(
        fineKey ? sess.initHue + rawDeltaHue : applyNeutralZoneDamping(rawDeltaHue, sess.initHue),
        -100,
        100
      ))
      onChange({ [sess.bandKey]: { ...cur, saturation: nextSat, hue: nextHue } })
    } else {
      const rawDeltaLuma = (radialPx / FULL_TRAVEL_PX) * 100 * gain
      const nextLuma = Math.round(clamp(
        fineKey ? sess.initLuma + rawDeltaLuma : applyNeutralZoneDamping(rawDeltaLuma, sess.initLuma),
        -100,
        100
      ))
      onChange({ [sess.bandKey]: { ...cur, luminance: nextLuma } })
    }
  }

  const handleNodePointerDown = (bandKey: HslBandKey, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    onSelectBand(bandKey)
    e.currentTarget.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)

    const band = HSL_BANDS.find(b => b.key === bandKey)!
    const cur = params[bandKey]
    const rad = ((band.centerDeg + cur.hue * HSL_HUE_RANGE / 100) * Math.PI) / 180
    const radUx = Math.cos(rad)
    const radUy = Math.sin(rad)

    // Start relative drag session — ZERO jump on click!
    dragRef.current = {
      bandKey,
      startX: e.clientX,
      startY: e.clientY,
      initHue: cur.hue,
      initSat: cur.saturation,
      initLuma: cur.luminance,
      radUx,
      radUy,
      tanUx: -radUy,
      tanUy: radUx,
      moved: false
    }
    setDraggingBand(bandKey)
    setFineMode(e.shiftKey || e.altKey)
  }

  const handleNodePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return
    applyNodeDelta(e.clientX, e.clientY, e.shiftKey || e.altKey)
  }

  const handleNodePointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const sess = dragRef.current
    if (!sess) return
    dragRef.current = null
    setDraggingBand(null)
    setFineMode(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (sess.moved) onCommit()
  }

  const handleNodePointerCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const sess = dragRef.current
    if (!sess) return
    dragRef.current = null
    setDraggingBand(null)
    setFineMode(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (sess.moved) onCancel?.()
  }

  const handleNodeKeyDown = (bandKey: HslBandKey, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    const cur = params[bandKey]
    const step = e.shiftKey ? 1 : 4
    if (e.key === 'Delete' || e.key === 'Backspace' || e.key === '0') {
      e.preventDefault()
      if (mode === 'sat') onChange({ [bandKey]: { ...cur, hue: 0, saturation: 0 } })
      else onChange({ [bandKey]: { ...cur, luminance: 0 } })
      onCommit()
      return
    }
    if (mode === 'sat') {
      if (e.key === 'ArrowUp') { e.preventDefault(); onChange({ [bandKey]: { ...cur, saturation: clamp(cur.saturation + step, -100, 100) } }); onCommit() }
      else if (e.key === 'ArrowDown') { e.preventDefault(); onChange({ [bandKey]: { ...cur, saturation: clamp(cur.saturation - step, -100, 100) } }); onCommit() }
      else if (e.key === 'ArrowRight') { e.preventDefault(); onChange({ [bandKey]: { ...cur, hue: clamp(cur.hue + step, -100, 100) } }); onCommit() }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); onChange({ [bandKey]: { ...cur, hue: clamp(cur.hue - step, -100, 100) } }); onCommit() }
    } else {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); onChange({ [bandKey]: { ...cur, luminance: clamp(cur.luminance + step, -100, 100) } }); onCommit() }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); onChange({ [bandKey]: { ...cur, luminance: clamp(cur.luminance - step, -100, 100) } }); onCommit() }
    }
  }

  const pts = HSL_BANDS.map(band => {
    const adj = params[band.key]
    const radialVal = mode === 'sat' ? adj.saturation : adj.luminance
    const ref = hslReference(params, band.key)
    const angleDeg = band.centerDeg + adj.hue * HSL_HUE_RANGE / 100
    const rad = (angleDeg * Math.PI) / 180
    const r = hslValueToRadius(radialVal, size)
    return {
      key: band.key,
      label: band.label,
      color: ref.tint,
      hue: adj.hue,
      sat: adj.saturation,
      luma: adj.luminance,
      x: center + Math.cos(rad) * r,
      y: center + Math.sin(rad) * r,
      dirty: mode === 'sat' ? (adj.saturation !== 0 || adj.hue !== 0) : adj.luminance !== 0
    }
  })

  const polyPoints = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const draggingPt = draggingBand ? pts.find(p => p.key === draggingBand) ?? null : null
  const fmtSigned = (v: number) => (v > 0 ? `+${v}` : `${v}`)

  return (
    <div className="irc-hsl-disc-box" data-hsl-disc={mode}>
      <span className="irc-hsl-disc-title">
        {mode === 'sat' ? tr('色相 / 饱和度') : tr('分区明度')}
        {draggingBand && fineMode && <em className="irc-fine-badge">0.2×</em>}
      </span>
      <div
        className={`irc-hsl-disc is-${mode} ${draggingBand ? 'is-dragging' : ''}`}
        style={{ width: size, height: size }}
      >
        <svg className="irc-hsl-disc-svg" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          {/* Inner -100% bound & Outer +100% subtle guides */}
          <circle cx={center} cy={center} r={innerLimitR} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="0.8" />
          <circle cx={center} cy={center} r={outerLimitR} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="0.8" />
          {/* Clear 50% R neutral reference ring (value = 0) */}
          <circle
            cx={center}
            cy={center}
            r={neutralRingR}
            fill="none"
            stroke="rgba(255,255,255,0.42)"
            strokeDasharray="2.5 2.5"
            strokeWidth="1"
          />
          <polygon
            points={polyPoints}
            fill="rgba(255,255,255,0.08)"
            stroke="rgba(255,255,255,0.62)"
            strokeWidth="1.15"
          />
        </svg>

        {pts.map(pt => {
          const isActive = pt.key === activeBand
          const isDraggingThis = pt.key === draggingBand
          return (
            <button
              key={pt.key}
              type="button"
              disabled={disabled}
              data-hsl-node={pt.key}
              className={`irc-hsl-node ${isActive ? 'is-active' : ''} ${pt.dirty ? 'is-dirty' : ''} ${isDraggingThis ? 'is-dragging' : ''}`}
              style={{
                left: pt.x,
                top: pt.y,
                '--node-color': pt.color
              } as React.CSSProperties}
              title={
                mode === 'sat'
                  ? tr("{}色 · 78%R 中性环（向内 10%R / 向外 96%R）· Shift/Alt 0.2× 精细 · 双击归零", tr(pt.label))
                  : tr("{}色 · 78%R 中性环提亮/压暗（10%R～96%R）· Shift/Alt 0.2× 精细 · 双击归零", tr(pt.label))
              }
              aria-label={tr("{}色{}节点", tr(pt.label), mode === 'sat' ? tr('色相饱和度') : tr('明度'))}
              onPointerDown={e => handleNodePointerDown(pt.key, e)}
              onPointerMove={handleNodePointerMove}
              onPointerUp={handleNodePointerUp}
              onPointerCancel={handleNodePointerCancel}
              onKeyDown={e => handleNodeKeyDown(pt.key, e)}
              onDoubleClick={e => {
                e.stopPropagation()
                const cur = params[pt.key]
                if (mode === 'sat') onChange({ [pt.key]: { ...cur, hue: 0, saturation: 0 } })
                else onChange({ [pt.key]: { ...cur, luminance: 0 } })
                onCommit()
              }}
            >
              <span className="irc-hsl-node-dot" aria-hidden="true" />
            </button>
          )
        })}

        {/* Floating live numeric readout pill next to dragged node */}
        {draggingPt && (
          <div
            className="irc-hsl-live-tip"
            data-hsl-live-tip="true"
            style={{
              left: clamp(draggingPt.x, 34, size - 34),
              top: draggingPt.y < 28 ? draggingPt.y + 18 : draggingPt.y - 20
            }}
          >
            {mode === 'sat'
              ? `H:${fmtSigned(draggingPt.hue)} S:${fmtSigned(draggingPt.sat)}`
              : `L:${fmtSigned(draggingPt.luma)}`}
          </div>
        )}
      </div>
    </div>
  )
})

const LUMA_LABELS = ['极暗', '深影', '阴影', '中灰', '中亮', '高光', '极亮'] as const
const SAT_LABELS = ['极低', '低饱', '偏低', '中饱', '偏高', '高饱', '极高'] as const

const EqualizerBar7 = memo(function EqualizerBar7({
  title,
  values,
  labels,
  hue,
  kind,
  disabled,
  onChange,
  onCommit,
  onCancel
}: {
  title: string
  values: Curve7
  labels: readonly string[]
  hue: number
  kind: 'lumaSat' | 'satSat'
  disabled?: boolean
  onChange: (next: Curve7) => void
  onCommit: () => void
  onCancel?: () => void
}) {
  useInterfaceLanguage()
  const dragRef = useRef<{ idx: number; startY: number; initVal: number; travel: number; moved: boolean } | null>(null)
  const dirty = values.some(v => Math.abs(v) > 0.5)

  const applyBarDelta = (clientY: number, shiftKey: boolean) => {
    const sess = dragRef.current
    if (!sess) return
    const dy = sess.startY - clientY // Up is positive
    if (!sess.moved && Math.abs(dy) < 2) return
    sess.moved = true
    const gain = shiftKey ? 0.25 : 1.0
    const nextVal = Math.round(clamp(sess.initVal + (dy / sess.travel) * 100 * gain, -100, 100))
    const next = [...values] as Curve7
    next[sess.idx] = nextVal
    onChange(next)
  }

  return (
    <div className="irc-eq7-box" data-curve-eq={kind}>
      <div className="irc-eq7-head">
        <span>{title}</span>
        {dirty && (
          <button
            type="button"
            className="irc-wheel-reset"
            disabled={disabled}
            title={tr("复位{}", title)}
            aria-label={tr("复位{}", title)}
            onClick={() => {
              onChange([0, 0, 0, 0, 0, 0, 0])
              onCommit()
            }}
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>
      <div className="irc-eq7-bars" role="group" aria-label={title}>
        {values.map((val, idx) => {
          const pct = clamp(50 + val * 0.48, 2, 98)
          const gradColor = kind === 'lumaSat'
            ? `hsl(${hue} 88% ${14 + idx * 12}%)`
            : `hsl(${hue} ${8 + idx * 15}% 54%)`
          return (
            <div
              key={idx}
              tabIndex={disabled ? -1 : 0}
              data-curve-bar={idx}
              className={`irc-eq7-col ${val !== 0 ? 'is-dirty' : ''}`}
              title={tr("{}：{}% · 上下相对拖动（Shift 精细）· 双击归零", tr(labels[idx]), val > 0 ? `+${val}` : val)}
              role="slider"
              aria-orientation="vertical"
              aria-label={`${title} ${tr(labels[idx])}`}
              aria-valuemin={-100}
              aria-valuemax={100}
              aria-valuenow={val}
              onPointerDown={e => {
                if (disabled || e.button !== 0) return
                e.preventDefault()
                e.currentTarget.setPointerCapture(e.pointerId)
                dragRef.current = { idx, startY: e.clientY, initVal: val, travel: Math.max(30, e.currentTarget.clientHeight * .48), moved: false }
              }}
              onPointerMove={e => {
                if (dragRef.current?.idx === idx) applyBarDelta(e.clientY, e.shiftKey)
              }}
              onPointerUp={e => {
                const sess = dragRef.current
                if (!sess || sess.idx !== idx) return
                dragRef.current = null
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId)
                }
                if (sess.moved) onCommit()
              }}
              onPointerCancel={e => {
                const sess = dragRef.current
                if (!sess || sess.idx !== idx) return
                dragRef.current = null
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId)
                }
                if (sess.moved) onCancel?.()
              }}
              onKeyDown={e => {
                if (disabled) return
                const step = e.shiftKey ? 1 : 5
                if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  const next = [...values] as Curve7
                  next[idx] = clamp(val + step, -100, 100)
                  onChange(next); onCommit()
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                  e.preventDefault()
                  const next = [...values] as Curve7
                  next[idx] = clamp(val - step, -100, 100)
                  onChange(next); onCommit()
                } else if (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete') {
                  e.preventDefault()
                  const next = [...values] as Curve7
                  next[idx] = 0
                  onChange(next); onCommit()
                }
              }}
              onDoubleClick={() => {
                if (disabled) return
                const next = [...values] as Curve7
                next[idx] = 0
                onChange(next)
                onCommit()
              }}
            >
              <span className="irc-eq7-rail" style={{ '--bar-tone': gradColor } as React.CSSProperties} aria-hidden="true">
                <span className="irc-eq7-midline" />
                <span
                  className="irc-eq7-fill"
                  style={{
                    bottom: `${Math.min(50, pct)}%`,
                    height: `${Math.abs(pct - 50)}%`
                  }}
                />
                <span className="irc-eq7-handle" style={{ bottom: `${pct}%` }} />
              </span>
              <output aria-hidden>{val > 0 ? "+" : ""}{val}</output>
            </div>
          )
        })}
      </div>
    </div>
  )
})

export const HslWheelSection = memo(function HslWheelSection({
  params,
  disabled = false,
  showCurves = true,
  onChange,
  onCommit,
  onCancel
}: HslWheelSectionProps) {
  useInterfaceLanguage()
  const [activeBand, setActiveBand] = useState<HslBandKey>('red')
  const [expandedDisc, setExpandedDisc] = useState<'sat' | 'luma' | null>(null)
  const bandMeta = HSL_BANDS.find(b => b.key === activeBand) ?? HSL_BANDS[0]
  const cur = params[activeBand]
  const section = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(268)
  useLayoutEffect(() => {
    if (!section.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(section.current)
    return () => observer.disconnect()
  }, [])
  const dualSize = Math.max(94, Math.min(222, Math.floor((width - 24) / 2)))
  const { hue, tint, lum } = hslReference(params, activeBand)
  const hueTrack = [-1,-.5,0,.5,1].map(d => `hsl(${hue + (d - cur.hue / 100) * HSL_HUE_RANGE} 100% 50%)`).join(', ')
  const lumaSat = normalizeCurve7(params.lumaSat)
  const satSat = normalizeCurve7(params.satSat)

  const bandDirty = cur.hue !== 0 || cur.saturation !== 0 || cur.luminance !== 0
  const anyDirty = HSL_BANDS.some(b => {
    const a = params[b.key]
    return a.hue !== 0 || a.saturation !== 0 || a.luminance !== 0
  }) || lumaSat.some(v => v !== 0) || satSat.some(v => v !== 0)

  const resetAllBands = () => {
    const patch: Partial<HslParams> = {
      lumaSat: [0, 0, 0, 0, 0, 0, 0],
      satSat: [0, 0, 0, 0, 0, 0, 0]
    }
    for (const b of HSL_BANDS) {
      patch[b.key] = { hue: 0, saturation: 0, luminance: 0 }
    }
    onChange(patch)
    onCommit()
  }

  return (
    <div ref={section} className="irc-hsl-section" data-shared-hsl="true">
      {/* Precision toolbar: expand large disc + reset all */}
      <div className="irc-tri-bar">
        <span className="irc-tri-hint">{tr('相对拖动 · Shift 精细 · 方向键微调')}</span>
        <div className="irc-tri-bar-ops">
          {anyDirty && (
            <button
              type="button"
              className="sk-btn irc-tri-zoom-btn"
              title={tr('恢复全部 HSL 通道默认')}
              aria-label={tr('恢复全部 HSL 通道默认')}
              onClick={resetAllBands}
            >
              <RotateCcw size={11} />
            </button>
          )}
          <button
            type="button"
            className="sk-btn irc-tri-zoom-btn"
            data-hsl-expand-toggle="true"
            title={expandedDisc ? tr('返回双色盘全览') : tr('展开大尺寸色盘以便精细调色')}
            aria-label={expandedDisc ? tr('返回双色盘全览') : tr('展开大尺寸色盘')}
            onClick={() => setExpandedDisc(prev => (prev ? null : 'sat'))}
          >
            {expandedDisc ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            <span>{expandedDisc ? tr('双盘') : tr('大色盘')}</span>
          </button>
        </div>
      </div>

      {/* Expanded single large 212px disc OR dual 128px discs */}
      {expandedDisc ? (
        <div className="irc-hsl-expanded" data-hsl-expanded={expandedDisc}>
          <div className="irc-tri-tabs" role="tablist" aria-label={tr('大色盘模式切换')}>
            <button
              type="button"
              role="tab"
              className={`sk-btn irc-tri-tab ${expandedDisc === 'sat' ? 'is-active' : ''}`}
              aria-selected={expandedDisc === 'sat'}
              onClick={() => setExpandedDisc('sat')}
            >
              {tr('色相 / 饱和度盘')}
            </button>
            <button
              type="button"
              role="tab"
              className={`sk-btn irc-tri-tab ${expandedDisc === 'luma' ? 'is-active' : ''}`}
              aria-selected={expandedDisc === 'luma'}
              onClick={() => setExpandedDisc('luma')}
            >
              {tr('分区明度盘')}
            </button>
          </div>
          <HslInteractiveDisc
            mode={expandedDisc}
            size={Math.min(400, Math.max(180, width - 24))}
            params={params}
            activeBand={activeBand}
            disabled={disabled}
            onSelectBand={setActiveBand}
            onChange={onChange}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        </div>
      ) : (
        <div className="irc-hsl-dual-wheels">
          <HslInteractiveDisc
            mode="sat"
            size={dualSize}
            params={params}
            activeBand={activeBand}
            disabled={disabled}
            onSelectBand={setActiveBand}
            onChange={onChange}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <HslInteractiveDisc
            mode="luma"
            size={dualSize}
            params={params}
            activeBand={activeBand}
            disabled={disabled}
            onSelectBand={setActiveBand}
            onChange={onChange}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        </div>
      )}

      {/* Compact channel selector + synchronized spectrum sliders */}
      <div className="irc-hsl-channel-bar" role="radiogroup" aria-label={tr('HSL 色相通道')}>
        {HSL_BANDS.map(band => {
          const adj = params[band.key]
          const modified = adj.hue !== 0 || adj.saturation !== 0 || adj.luminance !== 0
          return (
            <button
              key={band.key}
              type="button"
              role="radio"
              aria-checked={activeBand === band.key}
              className={`irc-hsl-dot ${activeBand === band.key ? 'is-active' : ''} ${modified ? 'is-modified' : ''}`}
              title={tr(band.label)}
              aria-label={tr(band.label)}
              onClick={() => setActiveBand(band.key)}
            >
              <i style={{ background: band.color }} />
            </button>
          )
        })}
        <span className="irc-hsl-active-tag" style={{ '--band-color': tint } as React.CSSProperties}>
          <i />{tr(bandMeta.label)}{!inEnglish() && tr("色")}
        </span>
        {bandDirty && (
          <button
            type="button"
            className="irc-wheel-reset"
            title={tr("复位{}色通道", tr(bandMeta.label))}
            aria-label={tr("复位{}色通道", tr(bandMeta.label))}
            onClick={() => {
              onChange({ [activeBand]: { hue: 0, saturation: 0, luminance: 0 } })
              onCommit()
            }}
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>

      <div className="irc-slider-stack">
        <ColorGradientSlider
          label={inEnglish() ? tr('色相') : `${bandMeta.label}·色相`}
          value={cur.hue}
          min={-100}
          max={100}
          track="custom"
          customGradient={`linear-gradient(90deg, ${hueTrack})`}
          disabled={disabled}
          onChange={hue => onChange({ [activeBand]: { ...cur, hue } })}
          onCommit={onCommit}
          onCancel={onCancel}
        />
        <ColorGradientSlider
          label={inEnglish() ? tr('饱和') : `${bandMeta.label}·饱和`}
          value={cur.saturation}
          min={-100}
          max={100}
          track="custom"
          customGradient={`linear-gradient(90deg, hsl(0 0% ${lum}%), hsl(${hue} 100% ${lum}%))`}
          disabled={disabled}
          onChange={saturation => onChange({ [activeBand]: { ...cur, saturation } })}
          onCommit={onCommit}
          onCancel={onCancel}
        />
        <ColorGradientSlider
          label={inEnglish() ? tr('明度') : `${bandMeta.label}·明度`}
          value={cur.luminance}
          min={-100}
          max={100}
          track="custom"
          customGradient={`linear-gradient(90deg, #000 0%, ${tint} 50%, #ffffff 100%)`}
          disabled={disabled}
          onChange={luminance => onChange({ [activeBand]: { ...cur, luminance } })}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>

      {/* Real Luma-vs-Sat and Sat-vs-Sat 7-band vertical equalizers (real GPU + CPU shader math) */}
      {showCurves && (
        <div className="irc-eq7-grid">
          <EqualizerBar7
            title={tr('按明度调饱和')}
            values={lumaSat}
            hue={hue}
            labels={LUMA_LABELS}
            kind="lumaSat"
            disabled={disabled}
            onChange={next => onChange({ lumaSat: next })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <EqualizerBar7
            title={tr('按饱和调饱和')}
            values={satSat}
            hue={hue}
            labels={SAT_LABELS}
            kind="satSat"
            disabled={disabled}
            onChange={next => onChange({ satSat: next })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        </div>
      )}
    </div>
  )
})
