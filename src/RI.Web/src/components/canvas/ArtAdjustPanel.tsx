import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { memo, useMemo, useState } from 'react'
import { Check, Eye, RotateCcw, Sparkles, X } from 'lucide-react'
import {
  BUILTIN_PRESETS,
  cloneEffectNode,
  createDefaultParams,
  createEffectNode,
  isPresetCompatibleWithSketchbook,
  type AnyEffectNode,
  type ColorBasicParams,
  type EditorPreset,
  type HslParams
} from '../../utils/imageEffects'
import { SharedColorControls } from './editor/SharedColorControls'
import { HslWheelSection } from './editor/HslWheelSection'

export interface ArtAdjustPanelProps {
  /** Current live draft adjustments being previewed non-destructively over the composite sketchbook canvas */
  draftEffects: AnyEffectNode[]
  /** Whether draft differs from the last committed page adjustments */
  dirty: boolean
  /** Whether comparing original unadjusted artwork */
  compareOriginal: boolean
  /** User-saved presets from shared ImageEdits store (filtered strictly for sketchbook compatibility) */
  userPresets?: EditorPreset[]
  disabled?: boolean
  onChangeDraft: (next: AnyEffectNode[]) => void
  onToggleCompare: () => void
  onApply: () => void
  onCancel: () => void
  onReset: () => void
}

function getOrDefaultColorBasic(effects: AnyEffectNode[]): ColorBasicParams {
  const node = effects.find(n => n.type === 'colorBasic')
  return node && node.type === 'colorBasic' ? node.params : createDefaultParams('colorBasic')
}

function getOrDefaultHsl(effects: AnyEffectNode[]): HslParams {
  const node = effects.find(n => n.type === 'hsl')
  return node && node.type === 'hsl' ? node.params : createDefaultParams('hsl')
}

function upsertColorBasic(effects: AnyEffectNode[], patch: Partial<ColorBasicParams>): AnyEffectNode[] {
  const idx = effects.findIndex(n => n.type === 'colorBasic')
  if (idx >= 0 && effects[idx].type === 'colorBasic') {
    const next = effects.slice()
    next[idx] = { ...effects[idx], enabled: true, params: { ...effects[idx].params, ...patch } }
    return next
  }
  return [createEffectNode('colorBasic', patch), ...effects]
}

function upsertHsl(effects: AnyEffectNode[], patch: Partial<HslParams>): AnyEffectNode[] {
  const idx = effects.findIndex(n => n.type === 'hsl')
  if (idx >= 0 && effects[idx].type === 'hsl') {
    const next = effects.slice()
    next[idx] = { ...effects[idx], enabled: true, params: { ...effects[idx].params, ...patch } }
    return next
  }
  return [...effects, createEffectNode('hsl', patch)]
}

/**
 * Shared non-destructive color adjustment panel for Sketchbook (Art Workspace).
 * Reuses the exact same SharedColorControls, HslWheelSection, imageEffects presets, and GPU/CPU algorithms
 * as Pro Image Editor, while keeping Sketchbook document, layers, brush color, and undo history 100% separate.
 */
export const ArtAdjustPanel = memo(function ArtAdjustPanel({
  draftEffects,
  dirty,
  compareOriginal,
  userPresets = [],
  disabled = false,
  onChangeDraft,
  onToggleCompare,
  onApply,
  onCancel,
  onReset
}: ArtAdjustPanelProps) {
  useUiLocale()

  const [tab, setTab] = useState<'basic' | 'hsl' | 'presets'>('basic')
  const [activePresetId, setActivePresetId] = useState<string | null>(null)

  const colorBasic = useMemo(() => getOrDefaultColorBasic(draftEffects), [draftEffects])
  const hsl = useMemo(() => getOrDefaultHsl(draftEffects), [draftEffects])

  // Strictly display ONLY presets whose enabled effects are 100% supported by Sketchbook (zero silent dropping)
  const compatiblePresets = useMemo(
    () => [...userPresets, ...BUILTIN_PRESETS].filter(isPresetCompatibleWithSketchbook),
    [userPresets]
  )

  const hasAnyAdjustment = draftEffects.length > 0

  return (
    <div className="art-adjust-panel" data-art-adjust-panel="true">
      <div className="art-adjust-scope-banner" role="note">
        <strong>{ui("整幅作品非破坏调色")}</strong>
        <span>{ui("实时作用于合成画面 · 不压平图层 · 不影响画笔取色")}</span>
      </div>

      <div className="art-adjust-subtabs" role="tablist" aria-label={ui("画册调色分区")}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'basic'}
          className={`sk-btn ${tab === 'basic' ? 'is-active' : ''}`}
          onClick={() => setTab('basic')}
        >
          {ui("基础调色")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'hsl'}
          className={`sk-btn ${tab === 'hsl' ? 'is-active' : ''}`}
          onClick={() => setTab('hsl')}
        >
          {ui("HSL 色盘")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'presets'}
          className={`sk-btn ${tab === 'presets' ? 'is-active' : ''}`}
          onClick={() => setTab('presets')}
        >
          <Sparkles size={12} />{ui("预设 (")}{compatiblePresets.length})
        </button>
      </div>

      <div className="art-adjust-body">
        {tab === 'basic' && (
          <SharedColorControls
            params={colorBasic}
            mode="sketchbook"
            disabled={disabled}
            onChange={patch => {
              setActivePresetId(null)
              onChangeDraft(upsertColorBasic(draftEffects, patch))
            }}
            onCommit={() => {}}
          />
        )}

        {tab === 'hsl' && (
          <HslWheelSection
            params={hsl}
            showCurves={false}
            disabled={disabled}
            onChange={patch => {
              setActivePresetId(null)
              onChangeDraft(upsertHsl(draftEffects, patch))
            }}
            onCommit={() => {}}
          />
        )}

        {tab === 'presets' && (
          <div className="art-adjust-presets">
            <p className="iep-hint-note">{ui("仅展示画册可完整执行的共享调色预设，绝不静默丢弃不支持的效果。")}</p>
            <div className="art-adjust-preset-list">
              {compatiblePresets.map(preset => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  className={`art-adjust-preset-item ${activePresetId === preset.id ? 'is-active' : ''}`}
                  data-art-preset={preset.id}
                  onClick={() => {
                    setActivePresetId(preset.id)
                    onChangeDraft(preset.effects.map(cloneEffectNode))
                  }}
                >
                  <strong>{preset.name}</strong>
                  <small>{preset.description}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <footer className="art-adjust-footer">
        <div className="art-adjust-footer-row">
          <button
            type="button"
            className="sk-btn iep-soft-btn"
            disabled={disabled || !hasAnyAdjustment}
            aria-pressed={compareOriginal}
            data-art-adjust-compare="true"
            onClick={onToggleCompare}
          >
            <Eye size={13} />{compareOriginal ? ui("返回效果") : ui("原图对比")}
          </button>
          <button
            type="button"
            className="sk-btn iep-soft-btn"
            disabled={disabled || !hasAnyAdjustment}
            onClick={() => {
              setActivePresetId(null)
              onReset()
            }}
          >
            <RotateCcw size={13} />{ui("重置")}
          </button>
        </div>
        <div className="art-adjust-footer-row">
          <button
            type="button"
            className="sk-btn iep-soft-btn"
            disabled={disabled}
            data-art-adjust-cancel="true"
            onClick={onCancel}
          >
            <X size={13} />{ui("取消")}
          </button>
          <button
            type="button"
            className="ie-primary"
            disabled={disabled || !dirty}
            data-art-adjust-apply="true"
            onClick={onApply}
          >
            <Check size={13} />{ui("应用调色")}
          </button>
        </div>
      </footer>
    </div>
  )
})
