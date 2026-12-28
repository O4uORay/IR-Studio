import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useState, type PointerEvent as PE } from 'react'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { clamp } from '../../utils/bookArt'
import { hex, hsv, toHex } from '../../utils/brushEngine'

export const CURATED_SWATCHES = [
  '#1F2329', '#4A4E57', '#8B909B', '#F4F1EA', '#FFFFFF', '#D94B43', '#E8834A', '#F2B84B',
  '#4A9E7D', '#3E7CB8', '#6B5BB5', '#C95A8A', '#8F6143', '#567D46', '#4CA6B8', '#E9A8C2'
]

export const FULL_PALETTE_SWATCHES = (
  '252326 47444A 6B6870 918E92 B9B7BB DDDCDA F9F4EA FFFFFF ' +
  '982D3A DC5145 EC7561 E78094 C6487B F5A9C0 EBD0D6 EAD8CF ' +
  'A5542F E08035 F6B946 FBE384 FFEEC5 C99D72 956749 613F30 ' +
  '275C50 408D79 62BA9B 9DDFCB 65834D 98B675 BAD489 E3EAB0 ' +
  '17375F 3463A3 618DDB 8CBDFA B1DFEA 4CA6B8 3B7180 8598BA ' +
  '563F74 7555AC 9A7AC4 BDA2DD D6C9FB FCF474 B6F97E FFABC9'
).split(' ').map(s => '#' + s)

type Props = {
  color: string
  recent: string[]
  disabled?: boolean
  compact?: boolean
  onChange: (hexColor: string) => void
  onCommit?: (hexColor: string) => void
}

export function InkColorPicker({ color, recent, disabled, compact = false, onChange, onCommit }: Props) {
  useUiLocale()

  const normalized = hex(color) ? color.toUpperCase() : '#1F2329'
  const toTuple = (c: string): [number, number, number] => {
    const [a = 0, b = 0, d = 0] = hsv(c)
    return [a, b, d]
  }
  const [tone, setTone] = useState<[number, number, number]>(() => toTuple(normalized))
  const [draft, setDraft] = useState(normalized)
  const [expandedPalette, setExpandedPalette] = useState(false)

  useEffect(() => {
    setDraft(normalized)
    setTone(prev => {
      const currentHex = toHex(prev[0], prev[1], prev[2]).toUpperCase()
      return currentHex === normalized ? prev : toTuple(normalized)
    })
  }, [normalized])

  const [h, s, v] = tone

  const applyHsv = (nh: number, ns: number, nv: number, commit = false) => {
    if (disabled) return
    const nextTone: [number, number, number] = [nh, ns, nv]
    setTone(nextTone)
    const nextHex = toHex(nh, ns, nv).toUpperCase()
    setDraft(nextHex)
    onChange(nextHex)
    if (commit) onCommit?.(nextHex)
  }

  const pickHex = (target: string) => {
    if (disabled) return
    const c = target.toUpperCase()
    setDraft(c)
    setTone(toTuple(c))
    onChange(c)
    onCommit?.(c)
  }

  const updateSvFromPointer = (e: PE<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    applyHsv(h, clamp((e.clientX - r.left) / r.width), 1 - clamp((e.clientY - r.top) / r.height), false)
  }

  const swatches = expandedPalette ? FULL_PALETTE_SWATCHES : CURATED_SWATCHES

  return (
    <div className={`art-color-picker ${compact ? 'is-compact' : ''} ${disabled ? 'is-disabled' : ''}`}>
      <div
        className="art-sv-plane"
        tabIndex={-1}
        role="slider"
        aria-label={ui("饱和度与明度")}
        aria-valuetext={normalized}
        style={{ backgroundColor: `hsl(${h} 100% 50%)` }}
        onPointerDown={e => {
          if (disabled || e.button !== 0) return
          e.preventDefault()
          e.currentTarget.focus({preventScroll:true})
          try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
          updateSvFromPointer(e)
        }}
        onPointerMove={e => {
          if (!disabled && e.currentTarget.hasPointerCapture(e.pointerId)) {
            updateSvFromPointer(e)
          }
        }}
        onPointerUp={() => { if (!disabled) onCommit?.(toHex(h, s, v).toUpperCase()) }}
        onLostPointerCapture={() => { if (!disabled) onCommit?.(toHex(h, s, v).toUpperCase()) }}
      >
        <i className="art-sv-cursor" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, backgroundColor: normalized }} />
      </div>

      <div className="art-hue-row">
        <input
          className="art-hue-slider"
          type="range"
          aria-label={ui("色相")}
          min={0}
          max={360}
          disabled={disabled}
          value={Math.round(h)}
          onChange={e => applyHsv(Number(e.target.value), s, v, false)}
          onPointerUp={() => { if (!disabled) onCommit?.(toHex(h, s, v).toUpperCase()) }}
        />
      </div>

      <div className="art-hex-row">
        <span className="art-color-chip" style={{ backgroundColor: normalized }} title={ui("当前颜色 {}", normalized)} />
        <label className="art-hex-field">
          <span>HEX</span>
          <input
            type="text"
            aria-label={ui("HEX 颜色值")}
            disabled={disabled}
            value={draft}
            maxLength={7}
            spellCheck={false}
            onChange={e => {
              const raw = e.target.value.toUpperCase()
              setDraft(raw)
              const candidate = raw.startsWith('#') ? raw : '#' + raw
              if (hex(candidate)) {
                setTone(toTuple(candidate))
                onChange(candidate)
              }
            }}
            onBlur={() => {
              const candidate = draft.startsWith('#') ? draft : '#' + draft
              if (hex(candidate)) {
                onCommit?.(candidate.toUpperCase())
              } else {
                setDraft(normalized)
              }
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.currentTarget.blur()
              }
            }}
          />
        </label>
        <button
          type="button"
          className="art-palette-more-btn"
          title={expandedPalette ? ui("收起色板") : ui("展开全部 48 色")}
          onClick={() => setExpandedPalette(v => !v)}
        >
          <span>{expandedPalette ? ui("精简") : ui("色板")}</span>
          {expandedPalette ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      <div className="art-swatch-grid" role="group" aria-label={ui("常用色板")}>
        {swatches.map(c => {
          const active = c.toUpperCase() === normalized
          return (
            <button
              key={c}
              type="button"
              disabled={disabled}
              style={{ backgroundColor: c }}
              aria-label={ui("选择颜色 {}", c)}
              aria-pressed={active}
              title={c}
              onClick={() => pickHex(c)}
            >
              {active && <Check size={11} strokeWidth={3} />}
            </button>
          )
        })}
      </div>

      {recent.length > 0 && (
        <div className="art-recent-colors">
          <small>{ui("最近使用")}</small>
          <div className="art-swatch-row">
            {recent.slice(0, 8).map(c => {
              const active = c.toUpperCase() === normalized
              return (
                <button
                  key={c}
                  type="button"
                  disabled={disabled}
                  style={{ backgroundColor: c }}
                  aria-label={ui("最近使用颜色 {}", c)}
                  aria-pressed={active}
                  title={c}
                  onClick={() => pickHex(c)}
                >
                  {active && <Check size={10} strokeWidth={3} />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
