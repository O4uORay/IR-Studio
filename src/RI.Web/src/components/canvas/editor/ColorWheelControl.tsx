import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react'
import type { ColorWheelsParams, WheelTone } from '../../../utils/imageEffects'

export interface ColorWheelControlProps {
  label: string
  sublabel?: string
  value: WheelTone
  /** Whether to show outer rotatable luminance ring (true for 3-way wheels, false for gradient tint wheel) */
  showLuma?: boolean
  /** Render compact or zoomed-in wheel diameter in pixels */
  size?: number
  disabled?: boolean
  onChange: (next: WheelTone) => void
  onCommit: () => void
  onCancel?: () => void
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

interface WheelDragSession {
  mode: 'chroma' | 'luma'
  startClientX: number
  startClientY: number
  initX: number
  initY: number
  initLuma: number
  moved: boolean
}

/**
 * Professional circular color wheel with interactive Outer Luma Ring (inspired by Magic Bullet Colorista / DaVinci).
 * P0-03 Precision Feel:
 * - Relative delta drag decoupled from display radius: clicking NEVER jumps the value!
 * - Pointer capture keeps dragging smooth even when cursor leaves the disc.
 * - Hold Shift for 0.22x ultra-fine micro-grading.
 * - Full keyboard nudging (Arrow keys for chroma, PageUp/PageDown or [/] for luma, 0/Backspace to reset).
 * - Single onCommit() per continuous drag (1 undo entry).
 */
export const ColorWheelControl = memo(function ColorWheelControl({
  label,
  sublabel,
  value,
  showLuma = true,
  size = 124,
  disabled = false,
  onChange,
  onCommit,
  onCancel
}: ColorWheelControlProps) {
  useInterfaceLanguage()
  const wheelRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<WheelDragSession | null>(null)
  const [dragging, setDragging] = useState<'chroma' | 'luma' | null>(null)
  const [fineActive, setFineActive] = useState(false)

  const outerPad = showLuma ? Math.round(size * 0.14) : 0
  const innerSize = size - outerPad * 2
  const ringRadius = size * 0.5 - outerPad * 0.48

  // Neutral 0 at 180° (9 o'clock), +100 bright white at 270° (12 o'clock top), -100 deep black at 90° (6 o'clock bottom).
  const lumaAngleRad = ((180 + (value.luma / 100) * 90) * Math.PI) / 180
  const lumaKnobX = size * 0.5 + Math.cos(lumaAngleRad) * ringRadius
  const lumaKnobY = size * 0.5 + Math.sin(lumaAngleRad) * ringRadius

  // Decoupled full-scale pixel travel so small wheels feel just as controlled as large wheels
  const chromaTravelPx = Math.max(104, size * 0.88)
  const lumaTravelPx = 116

  const applyDelta = (clientX: number, clientY: number, shiftKey: boolean) => {
    const sess = dragRef.current
    if (!sess) return
    const dx = clientX - sess.startClientX
    const dy = clientY - sess.startClientY
    if (!sess.moved && Math.hypot(dx, dy) < 2) return
    sess.moved = true
    setFineActive(shiftKey)
    const gain = shiftKey ? 0.22 : 1.0

    if (sess.mode === 'chroma') {
      let nx = sess.initX + (dx / chromaTravelPx) * gain
      let ny = sess.initY + (dy / chromaTravelPx) * gain
      const len = Math.hypot(nx, ny)
      if (len > 1) {
        nx /= len
        ny /= len
      }
      onChange({
        ...value,
        x: Math.round(nx * 1000) / 1000,
        y: Math.round(ny * 1000) / 1000
      })
    } else {
      // Intuitive vertical + tangential drag on outer ring: dragging UP brightens (+), dragging DOWN darkens (-)
      const deltaUnits = ((-dy + dx * 0.35) / lumaTravelPx) * 100 * gain
      const nextLuma = Math.round(clamp(sess.initLuma + deltaUnits, -100, 100))
      onChange({
        ...value,
        luma: nextLuma
      })
    }
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return
    const el = wheelRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const cx = rect.left + rect.width * 0.5
    const cy = rect.top + rect.height * 0.5
    const dist = Math.hypot(e.clientX - cx, e.clientY - cy)
    const innerR = innerSize * 0.5

    e.preventDefault()
    el.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)

    const mode: 'chroma' | 'luma' = showLuma && dist > innerR + 1 ? 'luma' : 'chroma'
    // Record start anchor WITHOUT jumping value on initial click!
    dragRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initX: value.x,
      initY: value.y,
      initLuma: value.luma,
      moved: false
    }
    setDragging(mode)
    setFineActive(e.shiftKey)
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    applyDelta(e.clientX, e.clientY, e.shiftKey)
  }

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sess = dragRef.current
    if (!sess) return
    dragRef.current = null
    setDragging(null)
    setFineActive(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (sess.moved) onCommit()
  }

  const handlePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sess = dragRef.current
    if (!sess) return
    dragRef.current = null
    setDragging(null)
    setFineActive(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (sess.moved) onCancel?.()
  }

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return
    const el = wheelRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const dist = Math.hypot(e.clientX - (rect.left + rect.width * 0.5), e.clientY - (rect.top + rect.height * 0.5))
    if (showLuma && dist > innerSize * 0.5 + 1) {
      onChange({ ...value, luma: 0 })
    } else {
      onChange({ ...value, x: 0, y: 0 })
    }
    onCommit()
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const step = e.shiftKey ? 0.01 : 0.04
    const lumaStep = e.shiftKey ? 1 : 4
    let next: WheelTone | null = null
    if (e.key === 'ArrowLeft') next = { ...value, x: clamp(value.x - step, -1, 1) }
    else if (e.key === 'ArrowRight') next = { ...value, x: clamp(value.x + step, -1, 1) }
    else if (e.key === 'ArrowUp') next = { ...value, y: clamp(value.y - step, -1, 1) }
    else if (e.key === 'ArrowDown') next = { ...value, y: clamp(value.y + step, -1, 1) }
    else if (showLuma && (e.key === 'PageUp' || e.key === ']')) next = { ...value, luma: clamp(value.luma + lumaStep, -100, 100) }
    else if (showLuma && (e.key === 'PageDown' || e.key === '[')) next = { ...value, luma: clamp(value.luma - lumaStep, -100, 100) }
    else if (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete') next = { x: 0, y: 0, luma: 0 }

    if (next) {
      e.preventDefault()
      e.stopPropagation()
      const len = Math.hypot(next.x, next.y)
      if (len > 1) {
        next.x = Math.round((next.x / len) * 1000) / 1000
        next.y = Math.round((next.y / len) * 1000) / 1000
      } else {
        next.x = Math.round(next.x * 1000) / 1000
        next.y = Math.round(next.y * 1000) / 1000
      }
      onChange(next)
      onCommit()
    }
  }

  const dirty = Math.abs(value.x) > 0.002 || Math.abs(value.y) > 0.002 || value.luma !== 0
  const puckLeftPct = 50 + clamp(value.x, -1, 1) * 44
  const puckTopPct = 50 + clamp(value.y, -1, 1) * 44
  const hueDeg = ((Math.atan2(value.y, value.x) * 180) / Math.PI + 360) % 360
  const satMag = Math.min(1, Math.hypot(value.x, value.y))

  return (
    <div
      className={`irc-wheel-unit ${dirty ? 'is-dirty' : ''} ${dragging ? 'is-dragging' : ''}`}
      data-color-wheel={label}
      data-wheel-fine={fineActive ? 'true' : 'false'}
    >
      <div className="irc-wheel-caption">
        <span className="irc-wheel-name">{label}</span>
        {sublabel && <span className="irc-wheel-sub">{sublabel}</span>}
        {dirty && (
          <button
            type="button"
            className="irc-wheel-reset"
            disabled={disabled}
            title={tr("复位{}", label)}
            aria-label={tr("复位{}", label)}
            onClick={() => {
              onChange({ x: 0, y: 0, luma: 0 })
              onCommit()
            }}
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>

      <div
        ref={wheelRef}
        tabIndex={disabled ? -1 : 0}
        className={`irc-wheel-shell ${showLuma ? 'has-luma-ring' : ''} ${dragging === 'luma' ? 'is-dragging-luma' : ''} ${dragging === 'chroma' ? 'is-dragging-chroma' : ''}`}
        style={{ width: size, height: size }}
        role="group"
        aria-label={tr("{}色轮与外圈明暗", label)}
        title={showLuma ? tr("相对拖动调偏色 · 外环上下拖调明暗 · Shift 精细微调 · 方向键微调 · 双击归零") : tr("相对拖动调染色 · Shift 精细 · 双击归零")}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
      >
        {/* Outer Luma Ring (White top -> Neutral sides -> Deep Black bottom) */}
        {showLuma && (
          <>
            <div className="irc-wheel-luma-ring" aria-hidden="true" />
            <span
              className="irc-wheel-luma-zero"
              style={{ left: size * 0.5 - ringRadius, top: size * 0.5 }}
              aria-hidden="true"
            />
            <span
              className={`irc-wheel-luma-knob ${value.luma !== 0 ? 'is-active' : ''}`}
              style={{ left: lumaKnobX, top: lumaKnobY }}
              aria-hidden="true"
            />
          </>
        )}

        {/* Inner Color Spectrum Disc */}
        <div
          className="irc-wheel-disc iep-wheel-disc"
          style={{ width: innerSize, height: innerSize }}
          role="slider"
          aria-label={tr("{}色轮", label)}
          aria-valuetext={tr("偏色 {}%，明暗 {}{}", Math.round(satMag * 100), value.luma > 0 ? '+' : '', value.luma)}
        >
          <span className="irc-wheel-cross-h" aria-hidden="true" />
          <span className="irc-wheel-cross-v" aria-hidden="true" />
          {satMag > 0.02 && (
            <svg className="irc-wheel-vector" viewBox="0 0 100 100" aria-hidden="true">
              <line
                x1="50"
                y1="50"
                x2={puckLeftPct}
                y2={puckTopPct}
                stroke="rgba(255,255,255,0.72)"
                strokeWidth="1.4"
              />
            </svg>
          )}
          <span
            className="irc-wheel-puck"
            style={{
              left: `${puckLeftPct}%`,
              top: `${puckTopPct}%`,
              background: satMag > 0.04 ? `hsl(${Math.round(hueDeg)}, ${Math.round(satMag * 90)}%, 58%)` : '#ffffff'
            }}
            aria-hidden="true"
          />
        </div>
      </div>

      {/* Compact numeric readout below wheel */}
      <div className="irc-wheel-readout">
        <span className={satMag > 0.01 ? 'is-accent' : ''}>
          {Math.round(satMag * 100)}%
        </span>
        {showLuma && (
          <span className={value.luma !== 0 ? 'is-accent' : ''}>
            L {value.luma > 0 ? `+${value.luma}` : value.luma}
          </span>
        )}
        {fineActive && <span className="irc-fine-badge">{tr('精细')}</span>}
      </div>
    </div>
  )
})

interface TriColorWheelStageProps {
  params: ColorWheelsParams
  disabled?: boolean
  onChange: (patch: Partial<ColorWheelsParams>) => void
  onCommit: () => void
  onCancel?: () => void
}

type WheelRole = 'midtones' | 'shadows' | 'highlights'

const WHEEL_META: Record<WheelRole, { label: string; sub: string }> = {
  midtones: { label: '中间调', sub: 'Gamma' },
  shadows: { label: '阴影', sub: 'Lift' },
  highlights: { label: '高光', sub: 'Gain' }
}

/**
 * 07.jpg & 12.png inspired Triangular Three-Way Color Wheels stage:
 * - Midtones (Gamma) centered on top; Shadows (Lift) bottom-left, Highlights (Gain) bottom-right.
 * - One-click large Single-Wheel Zoom mode (220px) for ultra-precise grading.
 * - One-click whole-group Reset button.
 */
export const TriColorWheelStage = memo(function TriColorWheelStage({
  params,
  disabled = false,
  onChange,
  onCommit,
  onCancel
}: TriColorWheelStageProps) {
  useInterfaceLanguage()
  const [focused, setFocused] = useState<WheelRole | null>(null)

  const stage = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(312)
  useLayoutEffect(() => {
    if (!stage.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [Boolean(focused)])
  const wheelSize = Math.max(100, Math.min(208, Math.floor((width - 14) / 2)))
  const anyDirty = (['shadows', 'midtones', 'highlights'] as WheelRole[]).some(
    k => Math.abs(params[k].x) > 0.002 || Math.abs(params[k].y) > 0.002 || params[k].luma !== 0
  )

  const resetAll = () => {
    onChange({
      shadows: { x: 0, y: 0, luma: 0 },
      midtones: { x: 0, y: 0, luma: 0 },
      highlights: { x: 0, y: 0, luma: 0 }
    })
    onCommit()
  }

  if (focused) {
    const meta = WHEEL_META[focused]
    return (
      <div ref={stage} className="irc-tri-wheels is-single" data-tri-wheels="single">
        <div className="irc-tri-bar">
          <div className="irc-tri-tabs" role="tablist" aria-label={tr('色轮精调切换')}>
            {(['shadows', 'midtones', 'highlights'] as WheelRole[]).map(role => (
              <button
                key={role}
                type="button"
                role="tab"
                className={`sk-btn irc-tri-tab ${focused === role ? 'is-active' : ''}`}
                aria-selected={focused === role}
                onClick={() => setFocused(role)}
              >
                {WHEEL_META[role].label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="sk-btn sk-icon-only"
            title={tr('返回三向三角视图')}
            aria-label={tr('返回三向三角视图')}
            onClick={() => setFocused(null)}
          >
            <Minimize2 size={13} />
          </button>
        </div>
        <div className="irc-tri-single-stage">
          <ColorWheelControl
            label={meta.label}
            sublabel={meta.sub}
            value={params[focused]}
            size={Math.min(378, width - 14)}
            disabled={disabled}
            onChange={next => onChange({ [focused]: next })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <p className="irc-precision-tip">{tr("相对拖动防跳值 · 按住 Shift 0.22× 精细微调 · 方向键微调 · 双击归零")}</p>
        </div>
      </div>
    )
  }

  return (
    <div ref={stage} className="irc-tri-wheels" data-tri-wheels="triangle">
      <div className="irc-tri-bar">
        <span className="irc-tri-hint">{tr('相对拖动 · Shift 精细 · 外环明暗')}</span>
        <div className="irc-tri-bar-ops">
          {anyDirty && (
            <button
              type="button"
              className="sk-btn irc-tri-zoom-btn"
              title={tr('复位全部三向色轮')}
              aria-label={tr('复位全部三向色轮')}
              onClick={resetAll}
            >
              <RotateCcw size={11} />
            </button>
          )}
          <button
            type="button"
            className="sk-btn irc-tri-zoom-btn"
            title={tr('展开大尺寸色轮以便精细调色')}
            aria-label={tr('放大单个色轮')}
            onClick={() => setFocused('midtones')}
          >
            <Maximize2 size={12} />
            <span>{tr('大色轮')}</span>
          </button>
        </div>
      </div>

      {/* Classic Colorista triangle: Midtones centered top; Shadows bottom-left, Highlights bottom-right */}
      <div className="irc-tri-top">
        <ColorWheelControl
          label={tr('中间调')}
          sublabel="Gamma"
          value={params.midtones}
          size={wheelSize}
          disabled={disabled}
          onChange={midtones => onChange({ midtones })}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>
      <div className="irc-tri-bottom">
        <ColorWheelControl
          label={tr('阴影')}
          sublabel="Lift"
          value={params.shadows}
          size={wheelSize}
          disabled={disabled}
          onChange={shadows => onChange({ shadows })}
          onCommit={onCommit}
          onCancel={onCancel}
        />
        <ColorWheelControl
          label={tr('高光')}
          sublabel="Gain"
          value={params.highlights}
          size={wheelSize}
          disabled={disabled}
          onChange={highlights => onChange({ highlights })}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>
    </div>
  )
})
