import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo, useState } from 'react'
import { AlertTriangle, ChevronRight, Eye, EyeOff, FolderOpen, RotateCcw, Shuffle } from 'lucide-react'
import {
  EFFECT_CATALOG,
  FILM_PROFILES,
  type AnyEffectNode,
  type BlurMode,
  type FilmProfileId,
  type GradientParams
} from '../../../utils/imageEffects'
import type { Grade, Histogram } from '../../../utils/imageGrade'
import type { LutRegistry } from '../../../utils/imageCpuPipeline'
import { GradePanel } from '../GradePanel'
import { ColorGradientSlider } from './ColorGradientSlider'
import { ColorWheelControl, TriColorWheelStage } from './ColorWheelControl'
import { HslWheelSection } from './HslWheelSection'
import { SharedColorControls } from './SharedColorControls'

export interface EffectInspectorProps {
  hist?: Histogram
  selectedEffect: AnyEffectNode | null
  lutRegistry: LutRegistry
  legacyGrade?: Grade
  guidesHidden?: boolean
  onToggleGuides?: () => void
  onDraftLegacyGrade: (grade: Grade) => void
  onReplaceLegacyGrade: (grade: Grade) => void
  onDraftStrength: (id: string, strength: number) => void
  onDraftParams: (id: string, patch: Record<string, unknown>) => void
  onReplaceParams: (id: string, patch: Record<string, unknown>) => void
  onToggleEffect: (id: string) => void
  onResetEffect: (id: string) => void
  onPickLut: (id: string) => void
  onCommit: () => void
  onCancel: () => void
  disabled?: boolean
}

const EMPTY_HIST: Histogram = [
  new Float64Array(256),
  new Float64Array(256),
  new Float64Array(256),
  new Float64Array(256)
]

function histPath(bins?: ArrayLike<number>): string {
  if (!bins || !bins.length) return ''
  let peak = 1
  for (let i = 1; i < 255; i++) peak = Math.max(peak, bins[i])
  const parts = ['M0 120']
  for (let i = 0; i < 256; i++) {
    parts.push(`L${i} ${(120 - Math.min(1, bins[i] / peak) * 116).toFixed(1)}`)
  }
  return parts.join(' ') + ' L255 120 Z'
}

const CompactHistogram = memo(function CompactHistogram({ hist }: { hist?: Histogram }) {
  useInterfaceLanguage()
  const [expanded, setExpanded] = useState(false)
  const [channel, setChannel] = useState<'luma' | 'rgb'>('luma')
  return (
    <div className={`iep-hist-block ${expanded ? 'is-expanded' : 'is-collapsed'}`} data-histogram-panel={expanded ? 'expanded' : 'collapsed'}>
      <div className="iep-hist-head">
        <button
          type="button"
          className="iep-hist-toggle"
          aria-expanded={expanded}
          data-histogram-toggle="true"
          onClick={() => setExpanded(v => !v)}
        >
          <ChevronRight size={13} className={`iep-hist-chevron ${expanded ? 'is-open' : ''}`} />
          <span>{tr('直方图')}</span>
        </button>
        {expanded && (
          <div className="iep-hist-tabs" role="tablist" aria-label={tr('直方图模式')}>
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'luma'}
              className={`iep-mini-tab ${channel === 'luma' ? 'is-active' : ''}`}
              onClick={() => setChannel('luma')}
            >
              {tr('亮度')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'rgb'}
              className={`iep-mini-tab ${channel === 'rgb' ? 'is-active' : ''}`}
              onClick={() => setChannel('rgb')}
            >
              RGB
            </button>
          </div>
        )}
      </div>
      <div className="iep-hist-collapse-wrap" aria-hidden={!expanded}>
        <div className="iep-hist-collapse-inner">
          <svg className="iep-hist-svg" viewBox="0 0 256 120" preserveAspectRatio="none" role="img" aria-label={tr('实时直方图')}>
            <line x1="64" y1="0" x2="64" y2="120" className="iep-hist-grid" />
            <line x1="128" y1="0" x2="128" y2="120" className="iep-hist-grid" />
            <line x1="192" y1="0" x2="192" y2="120" className="iep-hist-grid" />
            {channel === 'luma' ? (
              <path d={histPath(hist?.[0])} className="iep-hist-luma" />
            ) : (
              <>
                <path d={histPath(hist?.[1])} className="iep-hist-r" />
                <path d={histPath(hist?.[2])} className="iep-hist-g" />
                <path d={histPath(hist?.[3])} className="iep-hist-b" />
              </>
            )}
          </svg>
        </div>
      </div>
    </div>
  )
})

export const EffectInspector = memo(function EffectInspector({
  hist,
  selectedEffect,
  lutRegistry,
  legacyGrade,
  guidesHidden = false,
  onToggleGuides,
  onDraftLegacyGrade,
  onReplaceLegacyGrade,
  onDraftStrength,
  onDraftParams,
  onReplaceParams,
  onToggleEffect,
  onResetEffect,
  onPickLut,
  onCommit,
  onCancel,
  disabled
}: EffectInspectorProps) {
  useInterfaceLanguage()
  if (!selectedEffect) {
    return (
      <fieldset className="iep-inspector-panel" disabled={disabled} data-inspector-panel="true">
        <CompactHistogram hist={hist} />
        <div className="prism-global-grade">
            <GradePanel
              compact
              initialTab={2}
              hist={hist ?? EMPTY_HIST}
              grade={legacyGrade}
              draft={onDraftLegacyGrade}
              replace={onReplaceLegacyGrade}
              commit={onCommit}
              cancel={onCancel}
            />
        </div>
      </fieldset>
    )
  }

  const id = selectedEffect.id
  const setP = (patch: Record<string, unknown>) => onDraftParams(id, patch)
  const repP = (patch: Record<string, unknown>) => onReplaceParams(id, patch)

  return (
    <fieldset
      className="iep-inspector-panel"
      disabled={disabled}
      data-inspector-panel="true"
      data-inspecting-type={selectedEffect.type}
    >
      <CompactHistogram hist={hist} />

      <div className="iep-node-header">
        <div className="iep-node-header-top">
          <div className="iep-node-heading">
            <strong>{tr(selectedEffect.name)}</strong>
            {!selectedEffect.enabled && <span className="iep-bypass-tag">{tr('已旁路')}</span>}
          </div>
          <div className="iep-node-header-ops">
            <button
              type="button"
              className="sk-btn sk-icon-only"
              aria-pressed={selectedEffect.enabled}
              title={selectedEffect.enabled ? tr('关闭此效果（旁路）') : tr('开启此效果')}
              aria-label={selectedEffect.enabled ? tr('关闭此效果') : tr('开启此效果')}
              onClick={() => onToggleEffect(id)}
            >
              {selectedEffect.enabled ? <Eye size={14} /> : <EyeOff size={14} />}
            </button>
            <button
              type="button"
              className="sk-btn sk-icon-only"
              title={tr('重置此节点全部参数')}
              aria-label={tr('重置此节点全部参数')}
              onClick={() => onResetEffect(id)}
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>
        <ColorGradientSlider
          label={tr('效果强度')}
          value={selectedEffect.strength}
          min={0}
          max={100}
          step={1}
          unit="%"
          defaultValue={100}
          disabled={disabled}
          onChange={v => onDraftStrength(id, v)}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>

      <div className="iep-inspector-body">
        {/* === 1. COLOR BASIC (SHARED WITH SKETCHBOOK) === */}
        {selectedEffect.type === 'colorBasic' && (
          <SharedColorControls
            params={selectedEffect.params}
            mode="full"
            disabled={disabled}
            onChange={patch => setP(patch)}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        )}

        {/* === 2. TRIANGULAR THREE-WAY COLOR WHEELS WITH OUTER LUMA RING (07.JPG) === */}
        {selectedEffect.type === 'colorWheels' && (
          <TriColorWheelStage
            params={selectedEffect.params}
            disabled={disabled}
            onChange={patch => setP(patch)}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        )}

        {/* === 3. HSL DUAL INTERACTIVE COLOR DISCS + REAL LUMA/SAT EQUALIZERS (SHARED) === */}
        {selectedEffect.type === 'hsl' && (
          <HslWheelSection
            params={selectedEffect.params}
            showCurves
            disabled={disabled}
            onChange={patch => setP(patch)}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        )}

        {/* === 4. TONE CURVE & LEVELS (Compact direct-to-curve view matching 12.png, zero duplicate giant histogram) === */}
        {selectedEffect.type === 'toneCurve' && (
          <GradePanel
            compact
            initialTab={2}
            hist={hist ?? EMPTY_HIST}
            grade={selectedEffect.params.grade}
            draft={g => setP({ grade: g })}
            replace={g => repP({ grade: g })}
            commit={onCommit}
            cancel={onCancel}
          />
        )}

        {/* === 5. DETAIL / CLARITY / SHARPEN === */}
        {selectedEffect.type === 'detail' && (() => {
          const p = selectedEffect.params
          return (
            <div className="iep-group">
              <div className="irc-section-title">{tr('质感与清晰度')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('清晰度')} value={p.clarity} min={-100} max={100} track="contrast" onChange={v => setP({ clarity: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('纹理')} value={p.texture} min={-100} max={100} track="bipolar" onChange={v => setP({ texture: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <div className="irc-section-title">{tr('USM 锐化')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('锐化数量')} value={p.sharpenAmount} min={0} max={150} onChange={v => setP({ sharpenAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('锐化半径')} value={p.sharpenRadius} min={0.5} max={4} step={0.1} precision={1} unit=" px" defaultValue={1.2} onChange={v => setP({ sharpenRadius: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('边缘阈值')} value={p.sharpenThreshold} min={0} max={50} defaultValue={4} onChange={v => setP({ sharpenThreshold: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
            </div>
          )
        })()}

        {/* === 6. EXTERNAL .CUBE 1D / 3D LUT === */}
        {selectedEffect.type === 'lut' && (() => {
          const p = selectedEffect.params
          const loaded = p.lutId ? lutRegistry.get(p.lutId) : undefined
          const missing = Boolean(p.lutId && !loaded)
          return (
            <div className="iep-group">
              <div className="irc-section-title">{tr('外部 Adobe .cube 1D / 3D LUT')}</div>
              <div className="iep-lut-card">
                {loaded ? (
                  <>
                    <strong>{loaded.title || p.lutName}</strong>
                    <span>{loaded.kind === '3d' ? tr("3D LUT · {}×{}×{}（硬件三线性插值）", loaded.size, loaded.size, loaded.size) : tr("1D LUT · {} 级", loaded.size)}</span>
                  </>
                ) : missing ? (
                  <div className="iep-lut-missing">
                    <AlertTriangle size={16} />
                    <div>
                      <strong>{tr('LUT 文件缺失：')}{p.lutName || p.lutId.slice(0, 10)}</strong>
                      <small>{tr('已安全跳过此节点，请重新导入对应 .cube 文件恢复效果。')}</small>
                    </div>
                  </div>
                ) : (
                  <span className="iep-hint-note">{tr('尚未加载 .cube LUT，点击下方按钮选择本地 .cube 文件（上限 8 MiB）。')}</span>
                )}
              </div>
              <div className="iep-lut-actions">
                <button type="button" className="ie-primary" data-pick-lut="true" onClick={() => onPickLut(id)}>
                  <FolderOpen size={14} />{p.lutId ? tr('更换 / 重新定位 .cube') : tr('选择 .cube 文件')}
                </button>
                {p.lutId && (
                  <button type="button" className="sk-btn iep-soft-btn" onClick={() => repP({ lutId: '', lutName: '', lutKind: undefined, lutSize: undefined })}>
                    {tr('清除 LUT')}
                  </button>
                )}
              </div>
            </div>
          )
        })()}

        {/* === 7. BLUR (GAUSSIAN / TILT-SHIFT / RADIAL / DIRECTIONAL) === */}
        {selectedEffect.type === 'blur' && (() => {
          const p = selectedEffect.params
          const modes: [BlurMode, string][] = [
            ['gaussian', tr("高斯")],
            ['tiltShift', tr("移轴")],
            ['radial', tr("径向")],
            ['directional', tr("方向")]
          ]
          return (
            <div className="iep-group">
              <div className="irc-section-title">{tr('模糊模式')}</div>
              <div className="iep-seg-capsule" role="radiogroup" aria-label={tr('模糊模式')}>
                {modes.map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    className="sk-btn"
                    aria-pressed={p.mode === m}
                    onClick={() => repP({ mode: m })}
                  >
                    {tr(label)}
                  </button>
                ))}
              </div>
              {p.mode !== 'gaussian' && (
                <div className="iep-guide-tip-row">
                  <span className="iep-hint-note">{tr('直接在画布拖动控制线与节点手柄')}</span>
                  {onToggleGuides && (
                    <button
                      type="button"
                      className="sk-btn iep-mini-tab"
                      aria-pressed={guidesHidden}
                      onClick={onToggleGuides}
                    >
                      {guidesHidden ? tr('显示辅助线') : tr('隐藏辅助线')}
                    </button>
                  )}
                </div>
              )}
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('模糊尺寸')} value={p.radius} min={0} max={40} step={0.5} precision={1} unit=" px" defaultValue={10} onChange={v => setP({ radius: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('采样质量')} value={p.quality} min={1} max={5} step={1} defaultValue={3} onChange={v => setP({ quality: v })} onCommit={onCommit} onCancel={onCancel} />
                {(p.mode === 'tiltShift' || p.mode === 'radial') && (
                  <ColorGradientSlider label={tr('过渡羽化')} value={Math.round(p.feather * 100)} min={5} max={90} unit="%" defaultValue={28} onChange={v => setP({ feather: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                )}
                {p.mode === 'directional' && (
                  <ColorGradientSlider label={tr('运动方向')} value={p.angle} min={-180} max={180} unit="°" track="bipolar" onChange={v => setP({ angle: v })} onCommit={onCommit} onCancel={onCancel} />
                )}
              </div>
              {(p.mode === 'tiltShift' || p.mode === 'radial') && (
                <>
                  <label className="iep-check-row">
                    <input type="checkbox" checked={p.invert} onChange={e => repP({ invert: e.currentTarget.checked })} />
                    <span>{tr('反转模糊区域')}</span>
                  </label>
                  <details className="irc-fold-details">
                    <summary><ChevronRight size={12} />{tr('精确坐标（画布拖动手柄自动同步）')}</summary>
                    <div className="irc-slider-stack">
                      <ColorGradientSlider label={tr('起点 X1')} value={Math.round(p.x1 * 100)} min={0} max={100} unit="%" defaultValue={50} onChange={v => setP({ x1: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                      <ColorGradientSlider label={tr('起点 Y1')} value={Math.round(p.y1 * 100)} min={0} max={100} unit="%" defaultValue={25} onChange={v => setP({ y1: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                      <ColorGradientSlider label={tr('终点 X2')} value={Math.round(p.x2 * 100)} min={0} max={100} unit="%" defaultValue={50} onChange={v => setP({ x2: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                      <ColorGradientSlider label={tr('终点 Y2')} value={Math.round(p.y2 * 100)} min={0} max={100} unit="%" defaultValue={75} onChange={v => setP({ y2: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                    </div>
                  </details>
                </>
              )}
            </div>
          )
        })()}

        {/* === 8. LENS VIGNETTE & DISTORTION === */}
        {selectedEffect.type === 'lens' && (() => {
          const p = selectedEffect.params
          return (
            <div className="iep-group">
              <div className="irc-section-title">{tr('镜头暗角')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('暗角数量')} value={p.vignetteAmount} min={-100} max={100} defaultValue={-28} track="exposure" onChange={v => setP({ vignetteAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('中点范围')} value={p.vignetteMidpoint} min={0} max={100} unit="%" defaultValue={52} onChange={v => setP({ vignetteMidpoint: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('圆度')} value={p.vignetteRoundness} min={-100} max={100} track="bipolar" onChange={v => setP({ vignetteRoundness: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('羽化')} value={p.vignetteFeather} min={5} max={100} unit="%" defaultValue={55} onChange={v => setP({ vignetteFeather: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <div className="irc-section-title">{tr('镜头失真')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('桶形/枕形')} value={p.distortion} min={-100} max={100} track="bipolar" onChange={v => setP({ distortion: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <label className="iep-check-row">
                <input type="checkbox" checked={p.autoScale} onChange={e => repP({ autoScale: e.currentTarget.checked })} />
                <span>{tr('自动缩放消除畸变黑边')}</span>
              </label>
            </div>
          )
        })()}

        {/* === 9. OPTICS DIFFUSION & GLOW === */}
        {selectedEffect.type === 'optics' && (() => {
          const p = selectedEffect.params
          return (
            <div className="iep-group">
              <div className="irc-section-title">{tr('光学扩散（柔光镜）')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('扩散强度')} value={p.diffusionAmount} min={0} max={100} unit="%" defaultValue={24} onChange={v => setP({ diffusionAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('扩散半径')} value={p.diffusionRadius} min={1} max={32} unit=" px" defaultValue={10} onChange={v => setP({ diffusionRadius: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <div className="irc-section-title">{tr('高光辉光（Glow / Bloom）')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('辉光强度')} value={p.glowAmount} min={0} max={100} unit="%" defaultValue={22} onChange={v => setP({ glowAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('亮度阈值')} value={p.glowThreshold} min={20} max={98} unit="%" defaultValue={68} track="exposure" onChange={v => setP({ glowThreshold: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('辉光半径')} value={p.glowRadius} min={2} max={40} unit=" px" defaultValue={14} onChange={v => setP({ glowRadius: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('辉光色温')} value={p.glowWarmth} min={-50} max={50} defaultValue={12} track="warmth" onChange={v => setP({ glowWarmth: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
            </div>
          )
        })()}

        {/* === 10. GRADIENT FILTER (ON-CANVAS LINE + COLOR WHEEL) === */}
        {selectedEffect.type === 'gradient' && (() => {
          const p = selectedEffect.params
          const blends: [GradientParams['blendMode'], string][] = [
            ['softLight', tr("柔光")],
            ['normal', tr("正常")],
            ['screen', tr("滤色")],
            ['multiply', tr("正片叠底")]
          ]
          return (
            <div className="iep-group">
              <div className="iep-guide-tip-row">
                <span className="iep-hint-note">{tr('拖动画面起止控制线调整方向与衰减')}</span>
                {onToggleGuides && (
                  <button type="button" className="sk-btn iep-mini-tab" aria-pressed={guidesHidden} onClick={onToggleGuides}>
                    {guidesHidden ? tr('显示辅助线') : tr('隐藏辅助线')}
                  </button>
                )}
              </div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('曝光补偿')} value={p.exposure} min={-3} max={3} step={0.05} precision={2} unit=" EV" defaultValue={-0.45} track="exposure" onChange={v => setP({ exposure: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('染色数量')} value={p.colorAmount} min={0} max={100} unit="%" defaultValue={42} track="saturation" onChange={v => setP({ colorAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('衰减曲线')} value={p.falloff} min={0.1} max={1.0} step={0.05} precision={2} defaultValue={0.5} onChange={v => setP({ falloff: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <div className="iep-seg-capsule" role="radiogroup" aria-label={tr('渐变混合模式')}>
                {blends.map(([b, lbl]) => (
                  <button key={b} type="button" className="sk-btn" aria-pressed={p.blendMode === b} onClick={() => repP({ blendMode: b })}>
                    {tr(lbl)}
                  </button>
                ))}
              </div>
              <div className="iep-single-wheel">
                <ColorWheelControl
                  label={tr('渐变染色')}
                  value={{ x: p.colorX, y: p.colorY, luma: 0 }}
                  showLuma={false}
                  size={190}
                  disabled={disabled}
                  onChange={next => setP({ colorX: next.x, colorY: next.y })}
                  onCommit={onCommit}
                  onCancel={onCancel}
                />
              </div>
              <details className="irc-fold-details">
                <summary><ChevronRight size={12} />{tr('起止点精确坐标')}</summary>
                <div className="irc-slider-stack">
                  <ColorGradientSlider label={tr('起点 X1')} value={Math.round(p.x1 * 100)} min={0} max={100} unit="%" defaultValue={50} onChange={v => setP({ x1: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                  <ColorGradientSlider label={tr('起点 Y1')} value={Math.round(p.y1 * 100)} min={0} max={100} unit="%" defaultValue={8} onChange={v => setP({ y1: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                  <ColorGradientSlider label={tr('终点 X2')} value={Math.round(p.x2 * 100)} min={0} max={100} unit="%" defaultValue={50} onChange={v => setP({ x2: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                  <ColorGradientSlider label={tr('终点 Y2')} value={Math.round(p.y2 * 100)} min={0} max={100} unit="%" defaultValue={72} onChange={v => setP({ y2: v / 100 })} onCommit={onCommit} onCancel={onCancel} />
                </div>
              </details>
            </div>
          )
        })()}

        {/* === 11. FILM NEGATIVE & PRINT EMULATION + HALATION === */}
        {selectedEffect.type === 'film' && (() => {
          const p = selectedEffect.params
          const curProfile = FILM_PROFILES.find(f => f.id === p.profile)
          return (
            <div className="iep-group">
              <div className="irc-section-title">{tr('原创胶片影调模型')}</div>
              <select
                className="iep-select"
                aria-label={tr('胶片底片风格')}
                value={p.profile}
                onChange={e => repP({ profile: e.currentTarget.value as FilmProfileId })}
              >
                {FILM_PROFILES.map(f => (
                  <option key={f.id} value={f.id}>{tr(f.name)}</option>
                ))}
              </select>
              {curProfile && <p className="iep-hint-note">{tr(curProfile.note)}</p>}
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('曝光')} value={p.exposure} min={-2} max={2} step={0.05} precision={2} unit=" EV" track="exposure" onChange={v => setP({ exposure: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('色温')} value={p.temperature} min={-100} max={100} defaultValue={8} track="temp" onChange={v => setP({ temperature: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('色调')} value={p.tint} min={-100} max={100} track="tint" onChange={v => setP({ tint: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('对比度')} value={p.contrast} min={-100} max={100} defaultValue={8} track="contrast" onChange={v => setP({ contrast: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('饱和度')} value={p.saturation} min={-100} max={100} track="saturation" onChange={v => setP({ saturation: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('复古过渡')} value={p.vintage} min={0} max={100} unit="%" defaultValue={18} onChange={v => setP({ vintage: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <div className="irc-section-title">{tr('Halation 防晕光晕')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('光晕强度')} value={p.halationAmount} min={0} max={100} unit="%" defaultValue={22} track="custom" customGradient="linear-gradient(90deg, #3f3f46 0%, #ea580c 60%, #fb7185 100%)" onChange={v => setP({ halationAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('光晕半径')} value={p.halationRadius} min={2} max={28} unit=" px" defaultValue={12} onChange={v => setP({ halationRadius: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('高光阈值')} value={p.halationThreshold} min={55} max={96} unit="%" defaultValue={76} track="exposure" onChange={v => setP({ halationThreshold: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
            </div>
          )
        })()}

        {/* === 12. PRO FILM GRAIN (PER-CHANNEL + PER-TONALITY + STABLE SEED) === */}
        {selectedEffect.type === 'grain' && (() => {
          const p = selectedEffect.params
          return (
            <div className="iep-group">
              <div className="iep-seed-row">
                <span>{tr('稳定随机种子 #')}{p.seed}</span>
                <button type="button" className="sk-btn iep-soft-btn" onClick={() => repP({ seed: Math.floor(1 + Math.random() * 9998) })} title={tr('切换新随机种子')}>
                  <Shuffle size={12} />{tr('换种子')}
                </button>
              </div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('颗粒量')} value={p.amount} min={0} max={100} unit="%" defaultValue={34} onChange={v => setP({ amount: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('颗粒大小')} value={p.size} min={0.5} max={4} step={0.05} precision={2} defaultValue={1.35} onChange={v => setP({ size: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('粗糙纹理')} value={p.roughness} min={0} max={100} unit="%" defaultValue={45} onChange={v => setP({ roughness: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('边缘微锐化')} value={p.sharpen} min={0} max={100} unit="%" onChange={v => setP({ sharpen: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
              <label className="iep-check-row">
                <input type="checkbox" checked={p.monochrome} onChange={e => repP({ monochrome: e.currentTarget.checked })} />
                <span>{tr('单色颗粒（关闭则启用独立 RGB 通道颗粒）')}</span>
              </label>
              {!p.monochrome && (
                <>
                  <div className="irc-section-title">{tr('独立 RGB 通道控制')}</div>
                  <div className="irc-slider-stack">
                    <ColorGradientSlider label={tr('红通道量')} value={p.redAmount} min={0} max={100} unit="%" defaultValue={35} track="saturation" accentColor="#ef4444" onChange={v => setP({ redAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                    <ColorGradientSlider label={tr('绿通道量')} value={p.greenAmount} min={0} max={100} unit="%" defaultValue={55} track="saturation" accentColor="#22c55e" onChange={v => setP({ greenAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                    <ColorGradientSlider label={tr('蓝通道量')} value={p.blueAmount} min={0} max={100} unit="%" defaultValue={95} track="saturation" accentColor="#3b82f6" onChange={v => setP({ blueAmount: v })} onCommit={onCommit} onCancel={onCancel} />
                    <ColorGradientSlider label={tr('红颗粒尺寸')} value={p.redSize} min={50} max={150} unit="%" defaultValue={75} onChange={v => setP({ redSize: v })} onCommit={onCommit} onCancel={onCancel} />
                    <ColorGradientSlider label={tr('绿颗粒尺寸')} value={p.greenSize} min={50} max={150} unit="%" defaultValue={90} onChange={v => setP({ greenSize: v })} onCommit={onCommit} onCancel={onCancel} />
                    <ColorGradientSlider label={tr('蓝颗粒尺寸')} value={p.blueSize} min={50} max={150} unit="%" defaultValue={105} onChange={v => setP({ blueSize: v })} onCommit={onCommit} onCancel={onCancel} />
                  </div>
                </>
              )}
              <div className="irc-section-title">{tr('分亮度区域权重')}</div>
              <div className="irc-slider-stack">
                <ColorGradientSlider label={tr('高光颗粒')} value={p.highlightsWeight} min={0} max={100} unit="%" defaultValue={55} onChange={v => setP({ highlightsWeight: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('中间调颗粒')} value={p.midtonesWeight} min={0} max={100} unit="%" defaultValue={75} onChange={v => setP({ midtonesWeight: v })} onCommit={onCommit} onCancel={onCancel} />
                <ColorGradientSlider label={tr('阴影颗粒')} value={p.shadowsWeight} min={0} max={100} unit="%" defaultValue={45} onChange={v => setP({ shadowsWeight: v })} onCommit={onCommit} onCancel={onCancel} />
              </div>
            </div>
          )
        })()}
      </div>
    </fieldset>
  )
})
