import { tr as ui, useInterfaceLanguage as useUiLocale } from '../utils/uiLanguage.ts'
import { memo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Play, RotateCcw, Sliders, Sparkles } from 'lucide-react'
import { invoke } from '../bridge'
import { flushHostUiSettings } from '../utils/safeStorage'
import { PortalPopover } from '../components/canvas/PortalPopover'
import {
  applyMellowMasterOpacity,
  DEFAULT_MELLOW_CONFIG,
  DEFAULT_MELLOW_DARK_COLORS,
  DEFAULT_MELLOW_DARK_SURFACE,
  DEFAULT_MELLOW_LIGHT_COLORS,
  DEFAULT_MELLOW_LIGHT_SURFACE,
  DEFAULT_THEME_DECOR,
  GEMINI_SKINS,
  getGeminiSkinMeta,
  getMellowMasterOpacity,
  type GeminiSkinId,
  type MellowGradientConfig,
  type MellowMotionPreset,
  type MellowSurfaceSettings,
  type ThemeDecorIntensity
} from './geminiSkins'

type SkinPickerProps = {
  skin: GeminiSkinId
  theme?: 'dark' | 'light'
  onSelectSkin: (skin: GeminiSkinId) => void
  decorIntensity?: ThemeDecorIntensity
  onChangeDecorIntensity?: (next: ThemeDecorIntensity) => void
  mellowConfig?: MellowGradientConfig
  onUpdateMellowConfig?: (next: MellowGradientConfig) => void
}

const DECOR_OPTIONS: readonly [ThemeDecorIntensity, string, string][] = [
  ['off', '关闭动效', '关闭背景装饰'],
  ['gentle', '轻柔', '少量背景动效'],
  ['standard', '标准', '浏览素材时减少装饰'],
  ['rich', '丰富', '显示完整背景动效']
]

/** Full visual skin gallery + Mellow dynamic gradient & per-region translucency controls inside Settings -> Appearance */
export const GeminiSkinGalleryPanel = memo(function GeminiSkinGalleryPanel({
  skin,
  theme = 'light',
  onSelectSkin,
  decorIntensity = DEFAULT_THEME_DECOR,
  onChangeDecorIntensity,
  mellowConfig,
  onUpdateMellowConfig
}: SkinPickerProps) {
  useUiLocale()

  const [showRegionSliders, setShowRegionSliders] = useState(false)
  const cfg = mellowConfig ?? DEFAULT_MELLOW_CONFIG
  const isDark = theme === 'dark'
  const activeSurface = isDark ? cfg.darkSurface : cfg.lightSurface
  const defaultSurface = isDark ? DEFAULT_MELLOW_DARK_SURFACE : DEFAULT_MELLOW_LIGHT_SURFACE
  const activeColors = isDark ? cfg.darkColors : cfg.colors
  const masterOpacity = getMellowMasterOpacity(activeSurface)
  const currentMeta = getGeminiSkinMeta(skin)
  const [preview, setPreview] = useState<'idle' | 'busy' | 'failed'>('idle')
  const previewSplash = async () => {
    if (preview === 'busy') return
    setPreview('busy')
    try {
      await flushHostUiSettings()
      await invoke('previewSplash')
      setPreview('idle')
    } catch {
      setPreview('failed')
    }
  }

  const updateSurface = (patch: Partial<MellowSurfaceSettings>) => {
    if (!onUpdateMellowConfig) return
    const nextSurface = { ...activeSurface, ...patch }
    onUpdateMellowConfig(isDark ? { ...cfg, darkSurface: nextSurface } : { ...cfg, lightSurface: nextSurface })
  }

  const updateColors = (key: 'tl' | 'tr' | 'bl' | 'br', value: string) => {
    if (!onUpdateMellowConfig) return
    const nextColors = { ...activeColors, [key]: value.toUpperCase() }
    onUpdateMellowConfig(isDark ? { ...cfg, darkColors: nextColors } : { ...cfg, colors: nextColors })
  }

  return (
    <details className="ir-prefs-disclosure" data-gemini-skin-panel="true">
      <summary>
        <strong>{ui("界面皮肤")}</strong>
        <span className="ir-prefs-value">
          <span aria-hidden="true" className="ir-prefs-tint" style={{
            background: skin === 'mellow'
              ? `linear-gradient(115deg, ${activeColors.tl}, ${activeColors.tr}, ${activeColors.bl}, ${activeColors.br})`
              : `linear-gradient(115deg, ${currentMeta.previewColors.canvas} 25%, ${currentMeta.previewColors.accentA}, ${currentMeta.previewColors.accentB})`
          }} />
          {ui(currentMeta.name)}
          <ChevronDown size={15} />
        </span>
      </summary>
      <div className="gm-skin-section">
        <div className="gm-skin-grid" role="radiogroup" aria-label={ui("选择主题皮肤")}>
          {GEMINI_SKINS.map(item => {
            const active = skin === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={item.tagline}
                data-skin-option={item.id}
                className={`gm-skin-card ${active ? 'active' : ''}`}
                onClick={() => onSelectSkin(item.id)}
              >
                <div
                  className={`gm-skin-preview gm-skin-pv-${item.id}`}
                  style={{
                    background: item.previewColors.canvas,
                    borderColor: item.previewColors.trim
                  }}
                >
                  <span className="gm-pv-sidebar" style={{ background: item.previewColors.surface, borderColor: item.previewColors.trim }} />
                  <span className="gm-pv-main">
                    <span className="gm-pv-bar" style={{ background: item.previewColors.surface, borderColor: item.previewColors.trim }}>
                      <i style={{ background: `linear-gradient(135deg, ${item.previewColors.accentA}, ${item.previewColors.accentB})` }} />
                    </span>
                    <span className="gm-pv-cards">
                      <i style={{ borderColor: item.previewColors.accentA }} />
                      <i style={{ borderColor: item.previewColors.trim }} />
                      <i style={{ borderColor: item.previewColors.trim }} />
                    </span>
                  </span>
                  {active && (
                    <span className="gm-skin-check" aria-hidden="true">
                      <Check size={11} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <strong>{ui(item.name)}</strong>
              </button>
            )
          })}
        </div>

        <div className="gm-skin-section-head">
          <button type="button" className="cs-ghost-btn gm-splash-preview-btn"
            disabled={preview === 'busy'} aria-busy={preview === 'busy'}
            onClick={() => void previewSplash()} title={ui("预览当前皮肤的启动画面")}>
            <Play size={13} />{preview === 'busy' ? ui("正在打开预览…") : ui("预览启动画面")}
          </button>
          {preview === 'failed' && <span role="alert">{ui("未能打开预览，请重试。")}</span>}
        </div>

        {currentMeta.hasDecorScene && onChangeDecorIntensity && (
          <div className="gm-decor-controls" data-skin-decor-settings="true">
            <div className="gm-decor-ctrl-head">
              <strong>{ui("主题装饰强度")}</strong>
              <div className="cs-segmented" role="group" aria-label={ui("主题装饰强度")}>
                {DECOR_OPTIONS.map(([val, label, tip]) => (
                  <button
                    key={val}
                    type="button"
                    data-skin-decor-option={val}
                    aria-pressed={decorIntensity === val}
                    title={ui(tip)}
                    className={decorIntensity === val ? 'active' : ''}
                    onClick={() => onChangeDecorIntensity(val)}
                  >
                    {ui(label)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {skin === 'mellow' && onUpdateMellowConfig && (
          <div className="gm-mellow-controls" data-mellow-settings="true">
            <div className="gm-mellow-ctrl-head">
              <div>
                <strong>{isDark ? ui("深色渐变与透明度") : ui("浅色渐变与透明度")}</strong>
                <div className="gm-skin-section-sub">{ui("浅色与深色的设置会分别保存。")}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label className="gm-mellow-toggle">
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={e => onUpdateMellowConfig({ ...cfg, enabled: e.target.checked })}
                  />
                  <span>{cfg.enabled ? ui("动态开启") : ui("静态渐变")}</span>
                </label>
                <button
                  type="button"
                  className="cs-ghost-btn"
                  data-mellow-reset="true"
                  onClick={() => onUpdateMellowConfig({
                    ...DEFAULT_MELLOW_CONFIG,
                    colors: { ...DEFAULT_MELLOW_LIGHT_COLORS },
                    darkColors: { ...DEFAULT_MELLOW_DARK_COLORS },
                    lightSurface: { ...DEFAULT_MELLOW_LIGHT_SURFACE },
                    darkSurface: { ...DEFAULT_MELLOW_DARK_SURFACE }
                  })}
                  title={ui("重置柔光皮肤的颜色、动效和透明度")}
                >
                  <RotateCcw size={11.5} />{ui("恢复默认")}
                </button>
              </div>
            </div>

            <div className="gm-mellow-ctrl-grid">
              {/* Motion Preset: 静止 / 舒缓 / 呼吸 / 流动 */}
              <div className="gm-mellow-ctrl-item">
                <span>{ui("动态预设")}</span>
                <div className="cs-segmented" role="group" aria-label={ui("动态渐变预设")}>
                  {([
                    ['static', ui("静止")],
                    ['calm', ui("舒缓")],
                    ['breathe', ui("呼吸")],
                    ['flow', ui("流动")]
                  ] as [MellowMotionPreset, string][]).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      data-mellow-motion={val}
                      aria-pressed={cfg.motion === val}
                      className={cfg.motion === val ? 'active' : ''}
                      onClick={() => onUpdateMellowConfig({
                        ...cfg,
                        motion: val,
                        enabled: val === 'static' ? false : true
                      })}
                    >
                      {ui(label)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Gradient Color Intensity */}
              <div className="gm-mellow-ctrl-item">
                <span>{ui("渐变强度")} <b>{cfg.intensity}%</b></span>
                <input
                  type="range"
                  className="gm-mellow-range"
                  data-mellow-intensity="true"
                  min={30}
                  max={100}
                  step={2}
                  value={cfg.intensity}
                  onChange={e => onUpdateMellowConfig({ ...cfg, intensity: Number(e.target.value) })}
                  aria-label={ui("渐变强度")}
                />
              </div>

              {/* Unified Master Panel Opacity (0%..100%) */}
              <div className="gm-mellow-ctrl-item">
                <span>{ui("面板不透明度")} <b>{masterOpacity}%</b></span>
                <input
                  type="range"
                  className="gm-mellow-range"
                  data-mellow-master-opacity="true"
                  min={0}
                  max={100}
                  step={1}
                  value={masterOpacity}
                  onChange={e => {
                    const nextSurface = applyMellowMasterOpacity(activeSurface, Number(e.target.value), defaultSurface)
                    onUpdateMellowConfig(isDark ? { ...cfg, darkSurface: nextSurface } : { ...cfg, lightSurface: nextSurface })
                  }}
                  aria-label={ui("面板不透明度")}
                />
              </div>

              {/* Independent Frosted Glass Blur Strength */}
              <div className="gm-mellow-ctrl-item">
                <span>{ui("玻璃模糊")} <b>{activeSurface.blur} px</b></span>
                <input
                  type="range"
                  className="gm-mellow-range"
                  data-mellow-blur="true"
                  min={0}
                  max={32}
                  step={1}
                  value={activeSurface.blur}
                  onChange={e => updateSurface({ blur: Number(e.target.value) })}
                  aria-label={ui("玻璃模糊")}
                />
              </div>

              {/* Expandable Per-Region Opacity Controls */}
              <div className="gm-mellow-ctrl-item gm-mellow-colors-row" style={{ justifyContent: 'space-between' }}>
                <button
                  type="button"
                  className="cs-ghost-btn gm-region-expand-btn"
                  data-mellow-expand-regions="true"
                  aria-expanded={showRegionSliders}
                  onClick={() => setShowRegionSliders(v => !v)}
                >
                  <Sliders size={12} />
                  <span>{ui("各区域不透明度")}</span>
                  {showRegionSliders ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{ui("仅影响底色，不改变文字和图片。")}</span>
              </div>

              {showRegionSliders && (
                <div className="gm-mellow-region-panel gm-mellow-colors-row" data-mellow-region-panel="true">
                  {([
                    ['leftDrawer', ui("资源库")],
                    ['rightDrawer', ui("检查器")],
                    ['topIsland', ui("顶部悬浮工具栏")],
                    ['bottomIsland', ui("小播放器")],
                    ['topLeftPill', ui("左上角路径栏")],
                    ['topRightPill', ui("右上角窗口控制栏")],
                    ['menusModals', ui("菜单与弹窗")]
                  ] as const).map(([key, label]) => (
                    <div key={key} className="gm-mellow-region-row">
                      <span>{ui(label)} <b>{activeSurface[key]}%</b></span>
                      <input
                        type="range"
                        className="gm-mellow-range"
                        data-mellow-region={key}
                        min={key === 'menusModals' ? 20 : 0}
                        max={100}
                        step={1}
                        value={activeSurface[key]}
                        onChange={e => updateSurface({ [key]: Number(e.target.value) })}
                        aria-label={ui(label)}
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Four-Corner Color Pickers (automatically edits Light or Dark palette) */}
              <div className="gm-mellow-ctrl-item gm-mellow-colors-row">
                <span>{isDark ? ui("深色四角色彩") : ui("浅色四角色彩")}</span>
                <div className="gm-mellow-swatches">
                  {([
                    ['tl', isDark ? ui("左上·午夜紫灰") : ui("左上·奶油白")],
                    ['tr', isDark ? ui("右上·深暗青") : ui("右上·薄荷青")],
                    ['bl', isDark ? ui("左下·暮雾深紫") : ui("左下·淡樱粉")],
                    ['br', isDark ? ui("右下·深邃靛蓝") : ui("右下·柔靛蓝")]
                  ] as const).map(([key, label]) => (
                    <label key={key} className="gm-mellow-swatch" title={ui(label)}>
                      <input
                        type="color"
                        value={activeColors[key]}
                        onChange={e => updateColors(key, e.target.value)}
                        aria-label={ui(label)}
                      />
                      <i style={{ background: activeColors[key] }} />
                      <em>{label.split('·').at(-1)}</em>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </details>
  )
})

/** Quick 1-click skin switcher button for the top-right titlebar pill */
export const GeminiTitlebarSkinButton = memo(function GeminiTitlebarSkinButton({
  skin,
  onSelectSkin,
  decorIntensity = DEFAULT_THEME_DECOR,
  onChangeDecorIntensity
}: SkinPickerProps) {
  const locale = useUiLocale()

  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const current = getGeminiSkinMeta(skin)

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`cs-win-btn gm-titlebar-skin-btn ${open ? 'active' : ''}`}
        data-no-drag
        data-gemini-skin-trigger="true"
        aria-label={ui("切换皮肤：{}", ui(current.name))}
        aria-expanded={open}
        title={ui("当前皮肤：{} ({}) · 点击切换", ui(current.name), current.englishName)}
        onClick={e => {
          e.stopPropagation()
          setOpen(v => !v)
        }}
      >
        <Sparkles size={12.5} />
        <span className="gm-titlebar-skin-label">{ui(current.name)}</span>
      </button>
      <PortalPopover
        open={open}
        anchorEl={btnRef.current}
        align="end"
        onClose={() => setOpen(false)}
        className="gm-skin-popover"
      >
        <div className="gm-skin-pop-head">
          <span>{ui("IR Studio · 主题皮肤")}</span>
        </div>
        <div className="gm-skin-pop-list">
          {GEMINI_SKINS.map(item => {
            const active = skin === item.id
            return (
              <button
                key={item.id}
                type="button"
                data-skin-quick={item.id}
                title={item.tagline}
                className={`gm-skin-pop-item ${active ? 'active' : ''}`}
                onClick={() => {
                  onSelectSkin(item.id)
                  setOpen(false)
                }}
              >
                <span
                  className="gm-skin-pop-swatch"
                  style={{
                    background: item.id === 'mellow'
                      ? item.previewColors.canvas
                      : `linear-gradient(135deg, ${item.previewColors.canvas} 45%, ${item.previewColors.accentA} 100%)`,
                    borderColor: item.previewColors.accentA
                  }}
                />
                <span className="gm-skin-pop-meta">
                  <strong>{ui(item.name)} {locale === 'zh' && <em>{item.englishName}</em>}</strong>
                </span>
                {active && <Check size={13} className="gm-skin-pop-tick" />}
              </button>
            )
          })}
        </div>
        {current.hasDecorScene && onChangeDecorIntensity && (
          <div className="gm-skin-pop-decor" data-skin-pop-decor="true">
            <span>{ui("装饰强度")}</span>
            <div className="gm-skin-pop-decor-seg" role="group" aria-label={ui("主题装饰强度")}>
              {DECOR_OPTIONS.map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  data-skin-pop-decor-opt={val}
                  className={decorIntensity === val ? 'active' : ''}
                  onClick={() => onChangeDecorIntensity(val)}
                >
                  {ui(label)}
                </button>
              ))}
            </div>
          </div>
        )}
      </PortalPopover>
    </>
  )
})
