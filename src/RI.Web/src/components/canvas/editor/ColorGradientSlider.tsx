import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

export type SliderTrackKind =
  | 'neutral'
  | 'bipolar'
  | 'temp'
  | 'tint'
  | 'exposure'
  | 'contrast'
  | 'saturation'
  | 'hue'
  | 'warmth'
  | 'custom'

export interface ColorGradientSliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  defaultValue?: number
  unit?: string
  precision?: number
  track?: SliderTrackKind
  /** Optional custom CSS linear-gradient when track === 'custom' */
  customGradient?: string
  /** Optional target color for 'saturation' track (default warm vibrant orange-red) */
  accentColor?: string
  disabled?: boolean
  onChange: (value: number) => void
  onCommit: () => void
  onCancel?: () => void
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

function formatVal(v: number, precision: number, unit: string): string {
  const rounded = precision > 0 ? v.toFixed(precision) : String(Math.round(v))
  const normalized = rounded === '-0' || rounded === '-0.00' || rounded === '-0.0' ? rounded.slice(1) : rounded
  return unit ? `${normalized}${unit}` : normalized
}

export const ColorGradientSlider = memo(function ColorGradientSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  unit = '',
  precision = 0,
  track = 'neutral',
  customGradient,
  accentColor = '#ff8a3d',
  disabled = false,
  onChange,
  onCommit,
  onCancel
}: ColorGradientSliderProps) {
  useInterfaceLanguage()
  const [editing, setEditing] = useState(false)
  const [textVal, setTextVal] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const draggingRef = useRef(false)
  const scrub = useRef<{ x: number; value: number; moved: boolean } | null>(null)
  const skipClick = useRef(false)

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [editing])

  const span = Math.max(1e-6, max - min)
  const pct = clamp(((value - min) / span) * 100, 0, 100)
  const zeroPct = clamp(((defaultValue - min) / span) * 100, 0, 100)
  const isBipolar = min < defaultValue && max > defaultValue
  const isModified = Math.abs(value - defaultValue) > Math.max(1e-4, step * 0.1)

  let trackBg: string | undefined
  switch (track) {
    case 'temp':
      trackBg = 'linear-gradient(90deg, #3b82f6 0%, #6ea8fe 32%, #8e96a3 50%, #f7b267 68%, #f97316 100%)'
      break
    case 'tint':
      trackBg = 'linear-gradient(90deg, #22c55e 0%, #6ee7b7 32%, #8e96a3 50%, #f472b6 68%, #d946ef 100%)'
      break
    case 'exposure':
      trackBg = 'linear-gradient(90deg, #12141a 0%, #4b5263 32%, #8f96a6 50%, #d4d8e2 74%, #ffffff 100%)'
      break
    case 'contrast':
      trackBg = 'linear-gradient(90deg, #646a77 0%, #868c9a 50%, #1c1f28 78%, #ffffff 100%)'
      break
    case 'saturation':
      trackBg = `linear-gradient(90deg, #7c818d 0%, #969ba8 35%, ${accentColor} 100%)`
      break
    case 'hue':
      trackBg = 'linear-gradient(90deg, #ef4444 0%, #f59e0b 17%, #22c55e 33%, #06b6d4 50%, #3b82f6 67%, #a855f7 83%, #ef4444 100%)'
      break
    case 'warmth':
      trackBg = 'linear-gradient(90deg, #38bdf8 0%, #9ca3af 50%, #fb923c 100%)'
      break
    case 'custom':
      trackBg = customGradient
      break
    default:
      trackBg = undefined
  }

  const displayText = formatVal(value, precision, unit)

  const openInlineEdit = () => {
    if (disabled) return
    setTextVal(precision > 0 ? value.toFixed(precision) : String(Math.round(value)))
    setEditing(true)
  }

  const commitInlineEdit = () => {
    setEditing(false)
    const parsed = Number(textVal.trim())
    if (textVal.trim() && Number.isFinite(parsed)) {
      const clamped = clamp(parsed, min, max)
      if (Math.abs(clamped - value) > 1e-5) {
        onChange(clamped)
        onCommit()
      }
    }
  }

  const handleEditKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      commitInlineEdit()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setEditing(false)
    }
  }

  const resetValue = () => {
    if (disabled || !isModified) return
    onChange(defaultValue)
    onCommit()
  }

  return (
    <div
      className={`irc-slider-row ${isModified ? 'is-modified' : ''} ${trackBg ? 'has-spectrum' : ''}`}
      data-color-slider={track}
    >
      <span
        className="irc-slider-label"
        title={tr("双击重置「{}」为默认值", label)}
        onDoubleClick={resetValue}
      >
        {label}
      </span>

      <div
        className="irc-slider-track-wrap"
        onDoubleClick={resetValue}
      >
        <div
          className="irc-slider-rail"
          style={trackBg ? { background: trackBg } : undefined}
          aria-hidden="true"
        >
          {!trackBg && (
            <span
              className="irc-slider-fill"
              style={
                isBipolar
                  ? {
                      left: `${Math.min(zeroPct, pct)}%`,
                      width: `${Math.abs(pct - zeroPct)}%`
                    }
                  : { left: 0, width: `${pct}%` }
              }
            />
          )}
          {isBipolar && (
            <span
              className="irc-slider-zero-tick"
              style={{ left: `${zeroPct}%` }}
            />
          )}
        </div>

        <input
          type="range"
          className="irc-slider-input"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={label}
          aria-valuetext={displayText}
          onPointerDown={() => { draggingRef.current = true }}
          onChange={e => onChange(Number(e.currentTarget.value))}
          onPointerUp={() => {
            if (draggingRef.current) {
              draggingRef.current = false
              onCommit()
            }
          }}
          onPointerCancel={() => {
            if (draggingRef.current) {
              draggingRef.current = false
              onCancel?.()
            }
          }}
          onKeyUp={e => {
            if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
              onCommit()
            }
          }}
        />

        <span
          className="irc-slider-thumb"
          style={{ left: `${pct}%` }}
          aria-hidden="true"
        />
      </div>

      {editing ? (
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          className="irc-slider-num-input"
          aria-label={tr("{}精确数值", label)}
          value={textVal}
          onChange={e => setTextVal(e.currentTarget.value)}
          onBlur={commitInlineEdit}
          onKeyDown={handleEditKeyDown}
        />
      ) : (
        <button
          type="button"
          className="irc-slider-value"
          disabled={disabled}
          title={tr('点击输入 · 左右拖动 · Shift 精调 · 双击标签复位')}
          aria-label={tr("{}当前值 {}，点击编辑", label, displayText)}
          onPointerDown={e => {
            if (disabled || e.button !== 0) return
            skipClick.current = false
            scrub.current = { x: e.clientX, value, moved: false }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => {
            const drag = scrub.current
            if (!drag) return
            const dx = e.clientX - drag.x
            if (!drag.moved && Math.abs(dx) < 3) return
            drag.moved = true
            drag.x = e.clientX
            drag.value = clamp(drag.value + dx * span / (e.shiftKey ? 1200 : 240), min, max)
            const next = min + Math.round((drag.value - min) / step) * step
            onChange(clamp(Number(next.toFixed(precision)), min, max))
          }}
          onPointerUp={() => {
            skipClick.current = !!scrub.current?.moved
            if (skipClick.current) onCommit()
            scrub.current = null
          }}
          onPointerCancel={() => {
            if (scrub.current?.moved) onCancel?.()
            scrub.current = null
          }}
          onKeyDown={e => {
            if (e.key === 'Home') { e.preventDefault(); resetValue(); return }
            const direction = ['ArrowRight','ArrowUp'].includes(e.key) ? 1 : ['ArrowLeft','ArrowDown'].includes(e.key) ? -1 : 0
            if (!direction) return
            e.stopPropagation()
            e.preventDefault()
            onChange(clamp(Number((value + step * direction * (e.shiftKey ? 1 : 5)).toFixed(precision)), min, max))
            onCommit()
          }}
          onClick={e => {
            if (!skipClick.current || !e.detail) openInlineEdit()
            skipClick.current = false
          }}
          onDoubleClick={resetValue}
        >
          {displayText}
        </button>
      )}
    </div>
  )
})
