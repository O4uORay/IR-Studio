import {DropPreferences} from './DropPreferences'
import { BackgroundColor } from './BackgroundColor'
import type { Framing } from '../../utils/backgroundSettings.ts'
import {AssistantSettings} from '../../assistant/Settings'
import {AssistantHost,openAssistant} from '../../assistant/Island'
import {Sparkles as AssistantIcon} from 'lucide-react'
import { tr as ui } from '../../utils/uiLanguage.ts'
import { useInterfaceLanguage, acceptHostLanguage, type UiLanguage } from '../../utils/uiLanguage'
import '../../styles/prismPreferences.css'
import { PreferenceFonts } from './PreferenceFonts'
import { SettingSlider } from '../SettingSlider'
import { CloseButton } from '../CloseButton'
import { MusicSettings } from '../../music/MusicDesktop'
import {InkSettings} from './InkSettings'
import {PenTool as InkIcon} from 'lucide-react'
import { ManualRecovery } from './ManualRecovery'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowLeftRight, Camera, Check, CircleHelp, Folder, FolderOpen, Image as ImageIcon, ImagePlus, Keyboard,
  ChevronDown, Moon, Music2, Palette, Pin, Play, Plus, RotateCcw, Settings, ShieldCheck, Sun, Trash2, Upload
} from 'lucide-react'
import {
  getExportDefaults,
  getSystemFonts,
  invoke,
  pickGifOutputDirectory,
  pickScreenshotOutputDirectory
} from '../../bridge'
import type { AssetDetail, FolderNode, MotionConfig, MotionStyle, PromptRecord, Snapshot } from '../../types'
import { iconFor } from '../../utils/iconFor'
import {
  DEFAULT_ACCENT_THEME,
  GRADIENT_ACCENT_PRESETS,
  SOLID_ACCENT_PRESETS,
  isDefaultAccentTheme,
  pickContrastInk,
  swapAccentGradient,
  type AccentThemeConfig
} from '../../utils/accentTheme'
import { compressImageFileToDataUrl, type AdaptiveAccentTokens } from '../../utils/colorAndMedia'
import {
  DEFAULT_CARD_DISPLAY_SETTINGS,
  type PersistedCardDisplaySettings
} from '../../utils/cardDisplaySettings'
import {
  flushHostUiSettings,
  loadHostUiSettings,
  safeGetJson,
  safeSetJson,
  saveHostUiSettings
} from '../../utils/safeStorage'
import {
  DEFAULT_VIDEO_PLAYBACK_SETTINGS,
  normalizeVideoPlaybackSettings,
  VIDEO_PLAYBACK_STORAGE_KEY,
  type PersistedVideoPlaybackSettings
} from '../../utils/videoPlaybackMemory'
import { AnchoredModal, type AnchorPoint } from './AnchoredModal'

import { HotkeySettingsPanel } from './HotkeySettingsPanel'
import EditorShortcutPanel from './EditorShortcutPanel'
import { SnapSettingsPanel } from './SnapSettingsPanel'
import type { GlobalHotkeyStatus, HotkeySettings } from '../../utils/hotkeyRegistry'
import { CachePreferences } from './CachePreferences'
import { ReleaseAbout } from './ReleaseAbout'
import { LocalDiagnostics } from './LocalDiagnostics'
import { GeminiSkinGalleryPanel } from '../../themes/GeminiSkinSwitcher'
import { DEFAULT_GEMINI_SKIN, DEFAULT_MELLOW_CONFIG, DEFAULT_THEME_DECOR, type GeminiSkinId, type MellowGradientConfig, type ThemeDecorIntensity } from '../../themes/geminiSkins'

export type AppModal = 'none' | 'resource' | 'collection' | 'promptGroup' | 'tag' | 'prompt' | 'settings' | 'about'

export type TypographyConfig = {
  preset: 'default' | 'sans' | 'serif' | 'jp' | 'system'
  systemFont?: string
  fontSize: number
}

export const FONT_PRESETS: Record<Exclude<TypographyConfig['preset'], 'system'>, { label: string; family: string }> = {
  default: { get label() { return ui("系统默认") }, family: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif' },
  sans: { get label() { return ui("现代无衬线") }, family: '"Inter", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei UI", sans-serif' },
  serif: { get label() { return ui("人文衬线") }, family: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", Georgia, serif' },
  jp: { get label() { return ui("日系清雅") }, family: '"Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", "Microsoft YaHei UI", sans-serif' }
}

export type BackgroundConfig = {
  mode: 'default' | 'preset' | 'custom' | 'solid'
  localFrame?: Framing
  presetFrame?: Framing
  solidLight?: string
  solidDark?: string
  presetId: 'warm-linen' | 'amber-dusk' | 'slate-mist' | 'darkroom-grain'
  customUrl?: string
  customPath?: string
  customMediaType?: 'image' | 'video'
  customName?: string
  blur: number
  overlay: number
  panelBlur: number
  panelOpacity: number
  posX: number
  posY: number
  zoom: number
  scrollParallax: boolean
  adaptiveAccent: boolean
  cachedAccent?: { url: string; theme: 'dark' | 'light'; tokens: AdaptiveAccentTokens }
}

const colorPattern = /^#[0-9A-Fa-f]{6}$/
export function solidBackground(bg: BackgroundConfig, theme: 'light'|'dark') {
  const dark = theme === 'dark'
  const value = dark ? bg.solidDark : bg.solidLight
  return value && colorPattern.test(value) ? value : dark ? '#20232B' : '#F5F6F8'
}

function makePresetUri(svgBody: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">${svgBody}</svg>`
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`
}

export const BG_PRESETS: Record<BackgroundConfig['presetId'], { label: string; bgImage: string }> = {
  'warm-linen': {
    get label() { return ui("暖调亚麻") },
    bgImage: makePresetUri(`
      <defs><radialGradient id="a" cx="25%" cy="20%" r="75%"><stop offset="0%" stop-color="#4e4033"/><stop offset="100%" stop-color="#191614"/></radialGradient></defs>
      <rect width="800" height="500" fill="url(#a)"/>
      <circle cx="640" cy="400" r="240" fill="#8b6b49" fill-opacity="0.22"/>
    `)
  },
  'amber-dusk': {
    get label() { return ui("暮光琥珀") },
    bgImage: makePresetUri(`
      <defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#211914"/><stop offset="55%" stop-color="#4c331e"/><stop offset="100%" stop-color="#181513"/></linearGradient></defs>
      <rect width="800" height="500" fill="url(#b)"/>
      <ellipse cx="420" cy="140" rx="340" ry="180" fill="#d99b43" fill-opacity="0.24"/>
    `)
  },
  'slate-mist': {
    get label() { return ui("静谧岩雾") },
    bgImage: makePresetUri(`
      <defs><linearGradient id="c" x1="0" y1="0" x2="0.8" y2="1"><stop offset="0%" stop-color="#1e242a"/><stop offset="60%" stop-color="#2e3840"/><stop offset="100%" stop-color="#15181b"/></linearGradient></defs>
      <rect width="800" height="500" fill="url(#c)"/>
      <circle cx="200" cy="380" r="260" fill="#6f8798" fill-opacity="0.2"/>
    `)
  },
  'darkroom-grain': {
    get label() { return ui("暗房微光") },
    bgImage: makePresetUri(`
      <defs><radialGradient id="d" cx="50%" cy="35%" r="68%"><stop offset="0%" stop-color="#36322f"/><stop offset="100%" stop-color="#121110"/></radialGradient></defs>
      <rect width="800" height="500" fill="url(#d)"/>
      <rect x="0" y="340" width="800" height="160" fill="#0d0c0b" fill-opacity="0.45"/>
    `)
  }
}

export function CanvasModals({
  type,
  anchor,
  data,
  selected,
  editingPrompt,
  theme,
  mode = theme,
  geminiSkin = DEFAULT_GEMINI_SKIN,
  themeDecor = DEFAULT_THEME_DECOR,
  mellowConfig = DEFAULT_MELLOW_CONFIG,
  accentTheme = DEFAULT_ACCENT_THEME,
  bgConfig,
  typography,
  motionConfig,
  openTarget, onOpenTarget,
  cardDisplay = DEFAULT_CARD_DISPLAY_SETTINGS,
  onClose,
  onAddFiles,
  onAddFolder,
  onDone,
  onSetTheme,
  onSelectGeminiSkin,
  onChangeThemeDecor,
  onUpdateMellowConfig,
  onUpdateAccentTheme,
  onUpdateBgConfig,
  onUpdateTypography,
  onUpdateMotionConfig,
  onUpdateCardDisplay,
  hotkeys,
  globalHotkeyStatus,
  onChangeHotkeys,
  addFlowMode = 'dialog',
  onChangeAddFlowMode,
  onError
}: {
  type: AppModal
  anchor?: AnchorPoint | null
  data: Snapshot
  selected?: AssetDetail
  editingPrompt?: PromptRecord
  theme: 'dark' | 'light'
  geminiSkin?: GeminiSkinId
  themeDecor?: ThemeDecorIntensity
  mellowConfig?: MellowGradientConfig
  accentTheme?: AccentThemeConfig
  bgConfig: BackgroundConfig
  typography: TypographyConfig
  motionConfig: MotionConfig
  openTarget: 'standalone' | 'embedded'
  onOpenTarget: (target: 'standalone' | 'embedded') => void
  cardDisplay?: PersistedCardDisplaySettings
  onClose: () => void
  onAddFiles: () => void
  onAddFolder: () => void
  onDone: (message: string) => void | Promise<void>
  mode?: 'dark' | 'light' | 'system'
  onSetTheme: (theme: 'dark' | 'light' | 'system') => void
  onSelectGeminiSkin?: (skinId: GeminiSkinId) => void
  onChangeThemeDecor?: (decor: ThemeDecorIntensity) => void
  onUpdateMellowConfig?: (next: MellowGradientConfig) => void
  onUpdateAccentTheme?: (next: AccentThemeConfig) => void
  onUpdateBgConfig: (patch: Partial<BackgroundConfig>) => void
  onUpdateTypography: (patch: Partial<TypographyConfig>) => void
  onUpdateMotionConfig: (patch: Partial<MotionConfig>) => void
  onUpdateCardDisplay?: (patch: Partial<PersistedCardDisplaySettings>) => void
  hotkeys?: HotkeySettings
  globalHotkeyStatus?: GlobalHotkeyStatus
  onChangeHotkeys?: (settings: HotkeySettings) => void
  addFlowMode?: 'dialog' | 'direct' | 'files'
  onChangeAddFlowMode?: (mode: 'dialog' | 'direct' | 'files') => void
  onError: (msg: string) => void
}) {
  const [cachedType, setCachedType] = useState<AppModal>('none')
  const [systemFonts, setSystemFonts] = useState<string[]>([])
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState<number | undefined>()
  const [icon, setIcon] = useState('folder')
  const [color, setColor] = useState('#d99b43')
  const [tagText, setTagText] = useState('')
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [negative, setNegative] = useState('')
  const [groupId, setGroupId] = useState<number | undefined>()
  const [imagePath, setImagePath] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [isPublic, setPublic] = useState(false)
  const language = useInterfaceLanguage()
  const [savingLanguage, setSavingLanguage] = useState(false)
  const [languageError, setLanguageError] = useState(false)
  const changeLanguage = async (next: UiLanguage) => {
    if (next === language || savingLanguage) return
    setSavingLanguage(true)
    setLanguageError(false)
    try {
      const saved = await invoke<UiLanguage>('setInterfaceLanguage', { language: next })
      if (saved !== next) throw new Error('Unexpected language')
      acceptHostLanguage(saved)
    } catch { setLanguageError(true) }
    finally { setSavingLanguage(false) }
  }
  const [shortcutGroup,setShortcutGroup]=useState<'editors'|'general'>('editors')
  const [settingsTab, setSettingsTab] = useState<'appearance' | 'library' | 'snap' | 'advanced' | 'status' | 'hotkeys' | 'ink' | 'music' | 'assistant'>('appearance')
  const [dropActive, setDropActive] = useState(false)
  useEffect(() => {
    const assistant = () => setSettingsTab('assistant')
    window.addEventListener('ir-assistant-settings',assistant)
    const lyrics = () => setSettingsTab('music')
    const snap = () => setSettingsTab('snap')
    window.addEventListener('ir-lyrics-settings', lyrics)
    window.addEventListener('ir-snap-settings', snap)
    return () => {
      window.removeEventListener('ir-assistant-settings',assistant)
      window.removeEventListener('ir-lyrics-settings', lyrics)
      window.removeEventListener('ir-snap-settings', snap)
    }
  }, [])
  const [exportDirs, setExportDirs] = useState<{ screenshotExportDir?: string; gifExportDir?: string }>({})
  const [defaultExportDirs, setDefaultExportDirs] = useState<{ screenshotDir: string; gifDir: string } | null>(null)

  useEffect(() => {
    if (type !== 'settings') return
    let alive = true
    const cached = normalizeVideoPlaybackSettings(
      safeGetJson<PersistedVideoPlaybackSettings>(VIDEO_PLAYBACK_STORAGE_KEY, DEFAULT_VIDEO_PLAYBACK_SETTINGS)
    )
    setExportDirs({
      screenshotExportDir: cached.screenshotExportDir,
      gifExportDir: cached.gifExportDir
    })
    void loadHostUiSettings().then(saved => {
      if (!alive || !saved?.videoPlayback) return
      const normalized = normalizeVideoPlaybackSettings(saved.videoPlayback)
      safeSetJson(VIDEO_PLAYBACK_STORAGE_KEY, normalized)
      setExportDirs({
        screenshotExportDir: normalized.screenshotExportDir,
        gifExportDir: normalized.gifExportDir
      })
    }).catch(() => {})
    void getExportDefaults().then(defs => {
      if (alive && defs) setDefaultExportDirs(defs)
    }).catch(() => {})
    return () => { alive = false }
  }, [type])

  const updateExportDirPreference = async (field: 'screenshotExportDir' | 'gifExportDir', nextDir?: string) => {
    const saved = await loadHostUiSettings().catch(() => null)
    const base = normalizeVideoPlaybackSettings(
      saved?.videoPlayback ?? safeGetJson<PersistedVideoPlaybackSettings>(VIDEO_PLAYBACK_STORAGE_KEY, DEFAULT_VIDEO_PLAYBACK_SETTINGS)
    )
    const next: PersistedVideoPlaybackSettings = { ...base }
    if (nextDir && nextDir.trim()) next[field] = nextDir.trim()
    else delete next[field]
    safeSetJson(VIDEO_PLAYBACK_STORAGE_KEY, next)
    saveHostUiSettings({ videoPlayback: next as unknown as Record<string, unknown> })
    await flushHostUiSettings().catch(() => {})
    setExportDirs({
      screenshotExportDir: next.screenshotExportDir,
      gifExportDir: next.gifExportDir
    })
  }

  useEffect(() => {
    if (type !== 'settings' || systemFonts.length > 0) return
    void getSystemFonts()
      .then(list => { if (Array.isArray(list)) setSystemFonts(list) })
      .catch(() => {})
  }, [type, systemFonts.length])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const focalDraggingRef = useRef(false)

  const isOpen = type !== 'none'

  useEffect(() => {
    if (type !== 'none') {
      setCachedType(type)
      if (type === 'collection' || type === 'promptGroup') {
        setName('')
        setParentId(undefined)
        setIcon('folder')
        setColor('#d99b43')
      }
      if (type === 'tag') setTagText(selected?.tags.join(', ') ?? '')
      if (type === 'prompt') {
        setTitle(editingPrompt?.title ?? '')
        setPrompt(editingPrompt?.prompt ?? '')
        setNegative(editingPrompt?.negativePrompt ?? '')
        setGroupId(editingPrompt?.groupId)
        setImagePath(editingPrompt?.imagePath ?? '')
        setImageUrl(editingPrompt?.imageUrl ?? '')
        setPublic(editingPrompt?.visibility === 'public')
      }
    }
  }, [type, selected, editingPrompt])

  const updateFocalFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.round(Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)))
    const y = Math.round(Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)))
    onUpdateBgConfig({ posX: x, posY: y })
  }

  const previewBgImage = bgConfig.mode === 'preset'
    ? BG_PRESETS[bgConfig.presetId].bgImage
    : bgConfig.mode === 'custom' && bgConfig.customUrl
      ? `url("${bgConfig.customUrl}")`
      : undefined

  const active = isOpen ? type : cachedType
  const sizeClass =
    active === 'promptGroup' || active === 'tag'
      ? 'compact'
      : active === 'resource' || active === 'collection' || active === 'about'
        ? 'medium'
        : active === 'settings' || active === 'prompt'
          ? 'wide'
          : ''

  return (
    <>
    <AssistantHost blocked={isOpen}/>
    <AnchoredModal
      open={isOpen}
      anchor={anchor}
      sizeClass={sizeClass}
      modalClassName={active === 'settings' ? 'ir-preferences' : ''}
      draggable={active === 'settings'}
      softBackdrop={active === 'settings'}
      onClose={onClose}
    >
      {active !== 'none' && (
        <>
          {active === 'resource' && (
            <>
              <div className="cs-modal-head">
                <span>{ui("添加素材")}</span>
                <CloseButton label={ui("关闭添加素材窗口")} size={16} onClick={onClose} />
              </div>
              <div className="d04-add-modal">
                <div className="d04-add-mode-bar">
                  <span>{ui("添加素材时")}</span>
                  <div className="d04-seg" role="tablist" aria-label={ui("添加素材入口方式")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={addFlowMode === 'dialog'}
                      className={addFlowMode === 'dialog' ? 'active' : ''}
                      onClick={() => onChangeAddFlowMode?.('dialog')}
                    >
                      {ui("打开拖放窗口")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={addFlowMode==='files'} className={addFlowMode==='files'?'active':''} onClick={()=>onChangeAddFlowMode?.('files')}>{ui("选择文件")}</button>
                    <button type="button" role="tab" aria-selected={addFlowMode === 'direct'}
                      className={addFlowMode === 'direct' ? 'active' : ''}
                      onClick={() => onChangeAddFlowMode?.('direct')}
                    >
                      {ui("直接选择文件夹")}
                    </button>
                  </div>
                </div>

                {addFlowMode === 'dialog' ? (
                  <>
                    <div
                      className={`d04-dropzone ${dropActive ? 'dragging' : ''}`}
                      onDragOver={e => { e.preventDefault(); setDropActive(true) }}
                      onDragLeave={() => setDropActive(false)}
                      onDrop={e => {
                        e.preventDefault()
                        setDropActive(false)
                        // FolderImport handles native files in the capture phase.
                      }}
                    >
                      <div className="d04-drop-icon">
                        {dropActive ? <Upload size={22} /> : <FolderOpen size={22} />}
                      </div>
                      <strong>
                        {dropActive ? ui("松开鼠标预览素材") : ui("拖入素材，或选择文件和文件夹")}
                      </strong>
                      <p>
                        {ui("可添加图片、视频、音频和动图。")}
                      </p>
                      <div style={{display:'flex',gap:8,flexWrap:'wrap',justifyContent:'center'}}>
                      <button type="button" className="d04-btn-primary d04-drop-cta" onClick={onAddFiles}><Upload size={15}/>{ui("选择素材文件")}</button>
                      <button
                        type="button"
                        className="d04-btn-secondary d04-drop-cta"
                        onClick={onAddFolder}
                      >
                        <FolderOpen size={15} />{ui("选择文件夹")}
                      </button></div>
                    </div>

                    <div className="d04-trust-strip">
                      <span><ShieldCheck size={14} />{ui("仅在本机建立索引，原文件的名称、位置和内容保持不变。")}</span>
                    </div>

                    <div className="d04-quick-strip">
                      <button
                        type="button"
                        className="d04-quick-card"
                        onClick={async () => {
                          onClose()
                          try {
                            await invoke('snapRun', { action: 'capture' })
                          } catch (e) {
                            onError(e instanceof Error ? e.message : ui("启动截图失败"))
                          }
                        }}
                      >
                        <div className="d04-quick-card-icon"><Camera size={16} /></div>
                        <div>
                          <strong>{ui("立即截图")}</strong>
                          <small>{ui("自动识窗、框选复制或贴图")}</small>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="d04-quick-card"
                        onClick={async () => {
                          onClose()
                          try {
                            await invoke('snapRun', { action: 'paste' })
                          } catch (e) {
                            onError(e instanceof Error ? e.message : ui("剪贴板贴图失败"))
                          }
                        }}
                      >
                        <div className="d04-quick-card-icon"><Pin size={16} /></div>
                        <div>
                          <strong>{ui("剪贴板贴图")}</strong>
                          <small>{ui("把当前剪贴板图片钉在桌面")}</small>
                        </div>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="d04-dropzone">
                    <div className="d04-drop-icon"><FolderOpen size={22} /></div>
                    <strong>{addFlowMode==='files'?ui('选择素材文件'):ui('直接选择文件夹')}</strong>
                    <p>
                      {ui("下次点击「添加」将直接打开所选窗口。")}
                    </p>
                    <button
                      type="button"
                      className="d04-btn-primary d04-drop-cta"
                      onClick={addFlowMode==='files'?onAddFiles:onAddFolder}
                    >
                      <FolderOpen size={15} />{addFlowMode==='files'?ui('选择素材文件'):ui("选择文件夹")}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {active === 'collection' && (
            <>
              <div className="cs-modal-head"><span>{ui("新建素材集合")}</span><CloseButton label={ui("关闭新建素材集合窗口")} size={16} onClick={onClose} /></div>
              <label className="cs-field">{ui("名称")}<input autoFocus={isOpen} value={name} onChange={e => setName(e.target.value)} placeholder={ui("例如：角色设定")} /></label>
              <label className="cs-field">{ui("上级目录")}
                <select value={parentId ?? ''} onChange={e => setParentId(e.target.value ? Number(e.target.value) : undefined)}>
                  <option value="">{ui("根目录")}</option>
                  {data.folders.map((f: FolderNode) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </label>
              <div className="cs-field">
                <span>{ui("图标")}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {['folder', 'bulb', 'palette', 'film', 'image', 'workflow'].map(i => (
                    <button key={i} type="button" className={`cs-icon-btn ${icon === i ? 'active' : ''}`} onClick={() => setIcon(i)}>
                      {iconFor(i, 16)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="cs-field">
                <span>{ui("颜色")}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  {['#d99b43', '#5d9df6', '#39bfa6', '#a984d8', '#ed708f', '#92a1b5'].map(c => (
                    <button key={c} type="button" className={`cs-color-dot ${color === c ? 'selected' : ''}`} style={{ backgroundColor: c }} onClick={() => setColor(c)} />
                  ))}
                </div>
              </div>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={onClose}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  disabled={!name.trim()}
                  onClick={async () => {
                    try {
                      await invoke('createCollection', { name: name.trim(), parentId, icon, color })
                      await onDone(ui("素材集合已创建"))
                    } catch (e) { onError(e instanceof Error ? e.message : ui("创建集合失败")) }
                  }}
                >
                  {ui("创建")}
                </button>
              </div>
            </>
          )}

          {active === 'promptGroup' && (
            <>
              <div className="cs-modal-head"><span>{ui("新建提示词分组")}</span><CloseButton label={ui("关闭新建提示词分组窗口")} size={16} onClick={onClose} /></div>
              <label className="cs-field">{ui("分组名称")}<input autoFocus={isOpen} value={name} onChange={e => setName(e.target.value)} placeholder={ui("例如：镜头与构图")} /></label>
              <label className="cs-field">{ui("上级分组")}
                <select value={parentId ?? ''} onChange={e => setParentId(e.target.value ? Number(e.target.value) : undefined)}>
                  <option value="">{ui("根级分组")}</option>
                  {data.promptGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </label>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={onClose}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  disabled={!name.trim()}
                  onClick={async () => {
                    try {
                      await invoke('createPromptGroup', { name: name.trim(), parentId })
                      await onDone(ui("提示词分组已创建"))
                    } catch (e) { onError(e instanceof Error ? e.message : ui("创建分组失败")) }
                  }}
                >
                  {ui("创建分组")}
                </button>
              </div>
            </>
          )}

          {active === 'tag' && (
            <>
              <div className="cs-modal-head"><span>{ui("编辑素材标签")}</span><CloseButton label={ui("关闭标签编辑窗口")} size={16} onClick={onClose} /></div>
              <label className="cs-field">{ui("标签（逗号分隔）")}<input autoFocus={isOpen} value={tagText} onChange={e => setTagText(e.target.value)} placeholder={ui("例如：角色, 分镜, 已完成")} /></label>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', margin: 0 }}>{ui("标签保存在素材库中，不会修改原文件。")}</p>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={onClose}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  disabled={!selected}
                  onClick={async () => {
                    if (!selected) return
                    try {
                      const tags = tagText.split(/[,，]/).map(t => t.trim()).filter(Boolean)
                      await invoke('setTags', { path: selected.path, tags })
                      await onDone(ui("标签已保存"))
                    } catch (e) { onError(e instanceof Error ? e.message : ui("保存标签失败")) }
                  }}
                >
                  {ui("保存标签")}
                </button>
              </div>
            </>
          )}

          {active === 'prompt' && (
            <>
              <div className="cs-modal-head"><span>{editingPrompt ? ui("编辑提示词") : ui("新建提示词")}</span><CloseButton label={ui("关闭提示词窗口")} size={16} onClick={onClose} /></div>
              <div style={{ display: 'grid', gridTemplateColumns: '210px 1fr', gap: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ height: 220, borderRadius: 'var(--radius-md)', border: '1px dashed var(--border-strong)', background: 'var(--surface-input)', overflow: 'hidden', display: 'grid', placeItems: 'center', position: 'relative' }}>
                    {imageUrl ? <img src={imageUrl} alt={ui("参考图")} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <ImageIcon size={28} style={{ color: 'var(--text-muted)' }} />}
                  </div>
                  <button
                    className="cs-ghost-btn"
                    style={{ justifyContent: 'center' }}
                    onClick={async () => {
                      try {
                        const result = await invoke<{ path: string; url: string } | null>('pickPromptImage')
                        if (result) { setImagePath(result.path); setImageUrl(result.url) }
                      } catch (e) { onError(e instanceof Error ? e.message : ui("选择图片失败")) }
                    }}
                  >
                    {imageUrl ? ui("更换参考图片") : ui("选择参考图片")}
                  </button>
                </div>
                <div>
                  <label className="cs-field">{ui("标题")}<input autoFocus={isOpen} value={title} onChange={e => setTitle(e.target.value)} placeholder={ui("为提示词起一个容易搜索的名字")} /></label>
                  <label className="cs-field">{ui("分组")}
                    <select value={groupId ?? ''} onChange={e => setGroupId(e.target.value ? Number(e.target.value) : undefined)}>
                      <option value="">{ui("未分组")}</option>
                      {data.promptGroups.map(g => <option value={g.id} key={g.id}>{g.name}</option>)}
                    </select>
                  </label>
                  <label className="cs-field">{ui("正向提示词")}<textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={5} placeholder={ui("输入可复用的提示词模板")} /></label>
                  <label className="cs-field">{ui("反向提示词")}<textarea value={negative} onChange={e => setNegative(e.target.value)} rows={3} /></label>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{ui("允许通过分享页面公开访问")}</span>
                    <button type="button" role="switch" aria-checked={isPublic} className={`cs-switch ${isPublic ? 'on' : ''}`} onClick={() => setPublic(v => !v)} />
                  </div>
                </div>
              </div>
              <div className="cs-modal-actions">
                <button className="cs-ghost-btn" onClick={onClose}>{ui("取消")}</button>
                <button
                  className="cs-primary-btn"
                  disabled={!title.trim()}
                  onClick={async () => {
                    try {
                      await invoke('savePrompt', {
                        id: editingPrompt?.id ?? 0,
                        title: title.trim(),
                        prompt,
                        negativePrompt: negative,
                        ...(groupId == null ? {} : { groupId }),
                        imagePath,
                        visibility: isPublic ? 'public' : 'private'
                      })
                      await onDone(ui("提示词已保存"))
                    } catch (e) { onError(e instanceof Error ? e.message : ui("保存提示词失败")) }
                  }}
                >
                  {ui("保存提示词")}
                </button>
              </div>
            </>
          )}

          {active === 'settings' && (
            <>
              <div className="cs-modal-head" data-tip={ui("拖动标题栏可移动设置窗口")}>
                <span>{ui("偏好设置")}</span>
                <CloseButton label={ui("关闭设置")} size={16} onClick={onClose} />
              </div>
              <div className="cs-settings-layout">
                <nav className="cs-settings-nav" aria-label={ui("偏好设置")}>
                  <button aria-current={settingsTab === 'appearance' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'appearance' ? 'active' : ''}`} onClick={() => setSettingsTab('appearance')}><Palette size={15} />{ui("外观与字体")}</button>
                  <button aria-current={settingsTab === 'library' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'library' ? 'active' : ''}`} onClick={() => setSettingsTab('library')}><Folder size={15} />{ui("素材库")}</button>
                  <button aria-current={settingsTab === 'snap' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'snap' ? 'active' : ''}`} onClick={() => setSettingsTab('snap')}><Camera size={15} />{ui("截图与贴图")}</button>
                  {hotkeys && onChangeHotkeys && <button aria-current={settingsTab === 'hotkeys' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'hotkeys' ? 'active' : ''}`}
                    onClick={() => setSettingsTab('hotkeys')}><Keyboard size={15} />{ui("快捷键")}</button>}
                  <button aria-current={settingsTab === 'music' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'music' ? 'active' : ''}`} onClick={()=>setSettingsTab('music')}><Music2 size={15} />{ui("音乐与托盘")}</button>
                  <button data-ai-tab aria-current={settingsTab==='assistant'?'page':undefined} className={'cs-side-item '+(settingsTab==='assistant'?'active':'')} onClick={()=>setSettingsTab('assistant')}><AssistantIcon size={15}/>{ui("AI 与 MCP")}</button>
                  <button aria-current={settingsTab === 'ink' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'ink' ? 'active' : ''}`} onClick={()=>setSettingsTab('ink')}><InkIcon size={15}/>{ui("画笔与手写")}</button>
                  <button aria-current={settingsTab === 'advanced' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'advanced' ? 'active' : ''}`} onClick={() => setSettingsTab('advanced')}><Settings size={15} />{ui("备份")}</button>
                  <button aria-current={settingsTab === 'status' ? 'page' : undefined} className={`cs-side-item ${settingsTab === 'status' ? 'active' : ''}`} onClick={() => setSettingsTab('status')}><CircleHelp size={15} />{ui("状态与关于")}</button>
                </nav>
                <div key={settingsTab} className="cs-tab-enter ir-prefs-body" data-tab={settingsTab}>
                  {settingsTab === 'snap' && <SnapSettingsPanel />}
                  {settingsTab === 'hotkeys' && hotkeys && onChangeHotkeys && (
                    <div className="es-settings" data-shortcut-group={shortcutGroup}>
                      <div className="es-category" role="group" aria-label={ui('快捷键')}>
                        <button type="button" aria-pressed={shortcutGroup==='editors'} onClick={()=>setShortcutGroup('editors')}>{ui('编辑器')}</button>
                        <button type="button" aria-pressed={shortcutGroup==='general'} onClick={()=>setShortcutGroup('general')}>{ui('图库、播放与全局')}</button>
                      </div>
                      {shortcutGroup==='editors'?<EditorShortcutPanel/>:
                        <HotkeySettingsPanel settings={hotkeys} status={globalHotkeyStatus ?? {}} onChange={onChangeHotkeys}/>}
                    </div>
                  )}
                  {settingsTab === 'music' && <MusicSettings/>}
                  {settingsTab === 'assistant' && <AssistantSettings onOpen={()=>{onClose();openAssistant()}}/>}
                  {settingsTab === 'ink' && <InkSettings/>}
                  {settingsTab === 'appearance' && (
                    <>
                      <div className="cs-setting-row ir-language-setting">
                        <label htmlFor="ir-language">{language === 'en' ? 'Interface language' : '界面语言 · Language'}</label>
                        <select id="ir-language" value={language} disabled={savingLanguage}
                          onChange={e => void changeLanguage(e.currentTarget.value as UiLanguage)}>
                          <option value="zh">简体中文</option><option value="en">English</option>
                        </select>
                        {languageError && <span role="alert">{language === 'en' ? 'Could not save language' : '无法保存语言设置'}</span>}
                      </div>
                      {onSelectGeminiSkin && (
                        <div className="cs-setting-row ir-prefs-skin">
                          <GeminiSkinGalleryPanel
                            skin={geminiSkin}
                            theme={theme}
                            onSelectSkin={onSelectGeminiSkin}
                            decorIntensity={themeDecor}
                            onChangeDecorIntensity={onChangeThemeDecor}
                            mellowConfig={mellowConfig}
                            onUpdateMellowConfig={onUpdateMellowConfig}
                          />
                        </div>
                      )}
                      <div className="cs-setting-row ir-prefs-mode">
                        <div>
                          <strong>{ui("明暗模式")}</strong>
                          {(geminiSkin === 'hearth' || geminiSkin === 'obsidian') && (
                            <div className="ir-prefs-hint">{ui("当前皮肤固定为深色。切换到其他皮肤后生效。")}</div>
                          )}
                        </div>
                        <div className="cs-segmented" role="group" aria-label={ui("明暗模式")}>
                          <button type="button" className={mode === 'light' ? 'active' : ''} aria-pressed={mode === 'light'} onClick={() => onSetTheme('light')}><Sun size={13} />{ui("浅色")}</button>
                          <button type="button" className={mode === 'dark' ? 'active' : ''} aria-pressed={mode === 'dark'} onClick={() => onSetTheme('dark')}><Moon size={13} />{ui("深色")}</button>
                          <button type="button" className={mode === 'system' ? 'active' : ''} aria-pressed={mode === 'system'} onClick={() => onSetTheme('system')}>{ui("跟随系统")}</button>
                        </div>
                      </div>

                      {onUpdateAccentTheme && (
                        <details className="cs-setting-row ir-prefs-disclosure" data-accent-settings="true">
                          <summary>
                            <strong>{ui("强调色")}</strong>
                            <span className="ir-prefs-value">
                              <span className="ir-prefs-tint" aria-hidden="true" style={{
                                background: accentTheme.mode === 'solid' ? accentTheme.primary
                                  : `linear-gradient(105deg, ${accentTheme.primary}, ${accentTheme.secondary})`
                              }} />
                              {accentTheme.mode === 'solid' ? ui("纯色") : ui("双色渐变")}
                              <ChevronDown size={15} />
                            </span>
                          </summary>
                          <div className="ir-prefs-palette">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <div className="cs-segmented" role="group" aria-label={ui("强调色模式")}>
                                <button type="button" className={accentTheme.mode === 'solid' ? 'active' : ''} onClick={() => onUpdateAccentTheme({ ...accentTheme, mode: 'solid' })}>{ui("纯色")}</button>
                                <button type="button" className={accentTheme.mode === 'gradient' ? 'active' : ''} onClick={() => onUpdateAccentTheme({ ...accentTheme, mode: 'gradient' })}>{ui("双色渐变")}</button>
                              </div>
                              <button
                                type="button"
                                className="cs-ghost-btn"
                                disabled={isDefaultAccentTheme(accentTheme)}
                                onClick={() => onUpdateAccentTheme({ ...DEFAULT_ACCENT_THEME })}
                                title={ui("恢复默认强调色")}
                              >
                                <RotateCcw size={12} />{ui("恢复默认")}
                              </button>
                            </div>

                            <div className="cs-accent-preview" aria-label={ui("强调色实时预览")}>
                              <span className="cs-accent-pv-add"><Plus size={11} />{ui("添加")}</span>
                              <span className="cs-accent-pv-play"><Play size={10} style={{ marginLeft: 1 }} /></span>
                              <span className="cs-accent-pv-rail"><i /></span>
                            </div>

                            <div className="cs-accent-presets" role="group" aria-label={ui("精选配色预设")}>
                              {(accentTheme.mode === 'solid' ? SOLID_ACCENT_PRESETS : GRADIENT_ACCENT_PRESETS).map(preset => {
                                const active = accentTheme.mode === 'solid'
                                  ? accentTheme.primary === preset.primary
                                  : accentTheme.primary === preset.primary && accentTheme.secondary === preset.secondary
                                const bg = preset.secondary
                                  ? `linear-gradient(135deg, ${preset.primary}, ${preset.secondary})`
                                  : preset.primary
                                const checkColor = pickContrastInk(preset.primary, preset.secondary ?? preset.primary)
                                return (
                                  <button
                                    key={preset.id}
                                    type="button"
                                    className={`cs-accent-orb ${active ? 'active' : ''}`}
                                    style={{ background: bg, color: checkColor }}
                                    title={preset.label}
                                    aria-label={preset.label}
                                    aria-pressed={active}
                                    onClick={() => onUpdateAccentTheme({
                                      mode: preset.secondary ? 'gradient' : 'solid',
                                      primary: preset.primary,
                                      secondary: preset.secondary ?? accentTheme.secondary
                                    })}
                                  >
                                    {active && <Check size={13} strokeWidth={2.6} />}
                                  </button>
                                )
                              })}
                            </div>

                            <div className="cs-accent-custom">
                              <label className="cs-accent-pick">
                                <input
                                  type="color"
                                  aria-label={accentTheme.mode === 'gradient' ? ui("渐变起始色") : ui("主强调色")}
                                  value={accentTheme.primary}
                                  onChange={e => onUpdateAccentTheme({ ...accentTheme, primary: e.target.value })}
                                />
                                <span>{accentTheme.mode === 'gradient' ? ui("起始") : ui("主色")}</span>
                                <code>{accentTheme.primary}</code>
                              </label>
                              {accentTheme.mode === 'gradient' && (
                                <>
                                  <label className="cs-accent-pick">
                                    <input
                                      type="color"
                                      aria-label={ui("渐变终点色")}
                                      value={accentTheme.secondary}
                                      onChange={e => onUpdateAccentTheme({ ...accentTheme, secondary: e.target.value })}
                                    />
                                    <span>{ui("终点")}</span>
                                    <code>{accentTheme.secondary}</code>
                                  </label>
                                  <button
                                    type="button"
                                    className="cs-ghost-btn"
                                    onClick={() => onUpdateAccentTheme(swapAccentGradient(accentTheme))}
                                    title={ui("互换渐变起止方向")}
                                  >
                                    <ArrowLeftRight size={12} />{ui("互换方向")}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </details>
                      )}

                      <PreferenceFonts
                        typography={typography}
                        presets={FONT_PRESETS}
                        installed={systemFonts}
                        onChange={onUpdateTypography}
                      />

                      <div className="cs-setting-row">
                        <label htmlFor="ir-font-size">{ui("字体大小")}</label>
                        <div className="cs-slider-row">
                          <input
                            id="ir-font-size"
                            type="range"
                            aria-valuetext={`${typography.fontSize} px`}
                            min={12}
                            max={18}
                            step={1}
                            value={typography.fontSize}
                            onChange={e => onUpdateTypography({ fontSize: Number(e.target.value) })}
                          />
                          <span>{typography.fontSize} px</span>
                        </div>
                      </div>

                      <div className="cs-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                        <div className="ir-prefs-split">
                          <div>
                            <strong>{ui("界面背景")}</strong>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("也可右键图库中的图片设为背景。")}</div>
                          </div>
                          <div className="cs-segmented" role="group" aria-label={ui("背景模式")}>
                            <button className={bgConfig.mode === 'default' ? 'active' : ''} onClick={() => onUpdateBgConfig({ mode: 'default' })}>{ui("跟随皮肤")}</button>
                            <button type="button" data-bg-solid aria-pressed={bgConfig.mode==='solid'} className={bgConfig.mode==='solid'?'active':''} onClick={()=>onUpdateBgConfig({mode:'solid'})}>{ui("纯色背景")}</button>
                            <button className={bgConfig.mode === 'preset' ? 'active' : ''} onClick={() => onUpdateBgConfig({ mode: 'preset' })}>{ui("预设")}</button>
                            <button className={bgConfig.mode === 'custom' ? 'active' : ''} onClick={() => onUpdateBgConfig({ mode: 'custom' })}>{ui("本地文件")}</button>
                          </div>
                        </div>

                        {bgConfig.mode === 'solid' && <BackgroundColor key={theme} color={solidBackground(bgConfig,theme)} dark={theme==='dark'}
                          change={hex=>onUpdateBgConfig(theme==='dark'?{solidDark:hex}:{solidLight:hex})}/>}
                        {bgConfig.mode === 'preset' && (
                          <div className="cs-bg-presets cs-tab-enter">
                            {(Object.keys(BG_PRESETS) as BackgroundConfig['presetId'][]).map(pid => (
                              <button
                                key={pid}
                                type="button"
                                className={`cs-bg-swatch ${bgConfig.presetId === pid ? 'active' : ''}`}
                                style={{ backgroundImage: BG_PRESETS[pid].bgImage }}
                                onClick={() => onUpdateBgConfig({ presetId: pid })}
                              >
                                <span>{BG_PRESETS[pid].label}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        {bgConfig.mode === 'custom' && (
                          <div className="cs-tab-enter" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <input
                              ref={fileInputRef}
                              type="file"
                              accept="image/*,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                              style={{ display: 'none' }}
                              onChange={async e => {
                                const file = e.target.files?.[0]
                                if (!file) return
                                try {
                                  const isVideo =
                                    file.type.startsWith('video/') ||
                                    /\.(mp4|webm|mov)$/i.test(file.name)
                                  if (isVideo) {
                                    const blobUrl = URL.createObjectURL(file)
                                    onUpdateBgConfig({
                                      mode: 'custom',
                                      customPath: undefined,
                                      customUrl: blobUrl,
                                      customMediaType: 'video',
                                      customName: file.name,
                                      posX: 50,
                                      posY: 50,
                                      zoom: 100
                                    })
                                  } else {
                                    const dataUrl = await compressImageFileToDataUrl(file)
                                    onUpdateBgConfig({
                                      mode: 'custom',
                                      customPath: undefined,
                                      customUrl: dataUrl,
                                      customMediaType: 'image',
                                      customName: file.name,
                                      posX: 50,
                                      posY: 50,
                                      zoom: 100
                                    })
                                  }
                                } catch {
                                  onError(ui("读取本地背景图片/视频失败"))
                                }
                                e.target.value = ''
                              }}
                            />
                            <button className="cs-ghost-btn" onClick={async () => {
                              if (!window.chrome?.webview) { fileInputRef.current?.click(); return }
                              try {
                                const picked = await invoke<{ path: string; url: string; name: string; mediaType: 'image' | 'video' } | null>('pickBackgroundMedia')
                                if (!picked) return
                                onUpdateBgConfig({ mode: 'custom', customUrl: picked.url, customPath: picked.path, customMediaType: picked.mediaType, customName: picked.name, posX: 50, posY: 50, zoom: 100 })
                              } catch (error) {
                                onError(error instanceof Error ? error.message : ui("选择背景媒体失败"))
                              }
                            }}>
                              <ImagePlus size={14} />{bgConfig.customUrl ? ui("更换本地图片/视频") : ui("选择本地图片/视频")}
                            </button>
                            {bgConfig.customName && (
                              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {bgConfig.customName}
                              </span>
                            )}
                            {bgConfig.customUrl && (
                              <button
                                className="cs-icon-btn"
                                title={ui("清除自定义背景")}
                                onClick={() => {
                                  onUpdateBgConfig({ mode: 'default', customUrl: undefined, customPath: undefined, customMediaType: undefined, customName: undefined })
                                }}
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {(bgConfig.mode === 'preset' || bgConfig.mode === 'custom') && (
                        <>
                          <div className="cs-setting-row cs-tab-enter" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <div>
                                <strong>{ui("构图位置与缩放")}</strong>
                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("拖动预览图中的焦点，调整缩放中心。")}</div>
                              </div>
                              <button
                                className="cs-mini-action"
                                disabled={bgConfig.posX === 50 && bgConfig.posY === 50 && bgConfig.zoom === 100}
                                onClick={() => onUpdateBgConfig({ posX: 50, posY: 50, zoom: 100 })}
                              >
                                <RotateCcw size={12} />{ui("重置位置")}
                              </button>
                            </div>
                            <div className="cs-bg-focal-wrap">
                              <div
                                className="cs-bg-focal-box"
                                style={{
                                  backgroundImage: bgConfig.mode === 'custom' && bgConfig.customMediaType === 'video' ? undefined : previewBgImage,
                                  backgroundPosition: `${bgConfig.posX}% ${bgConfig.posY}%`,
                                  backgroundSize: `${bgConfig.zoom}%`,
                                  overflow: 'hidden'
                                }}
                                onPointerDown={e => {
                                  focalDraggingRef.current = true
                                  e.currentTarget.setPointerCapture(e.pointerId)
                                  updateFocalFromEvent(e)
                                }}
                                onPointerMove={e => { if (focalDraggingRef.current) updateFocalFromEvent(e) }}
                                onPointerUp={e => {
                                  focalDraggingRef.current = false
                                  if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
                                }}
                                onPointerCancel={() => { focalDraggingRef.current = false }}
                              >
                                {bgConfig.mode === 'custom' && bgConfig.customMediaType === 'video' && bgConfig.customUrl && (
                                  <video
                                    crossOrigin="anonymous"
                                    src={bgConfig.customUrl}
                                    autoPlay
                                    loop
                                    muted
                                    playsInline
                                    style={{
                                      position: 'absolute',
                                      inset: 0,
                                      width: '100%',
                                      height: '100%',
                                      objectFit: 'cover',
                                      objectPosition: `${bgConfig.posX}% ${bgConfig.posY}%`,
                                      transform: `scale(${bgConfig.zoom / 100})`,
                                      pointerEvents: 'none'
                                    }}
                                  />
                                )}
                                <span className="cs-bg-focal-dot" style={{ left: `${bgConfig.posX}%`, top: `${bgConfig.posY}%` }} />
                                <span className="cs-bg-focal-hint">{ui("拖拽焦点")}</span>
                              </div>
                              <div className="cs-bg-focal-controls">
                                <label className="cs-bg-mini-slider"><span>{ui("水平 X")}</span><input type="range" min={0} max={100} step={1} value={bgConfig.posX} onChange={e => onUpdateBgConfig({ posX: Number(e.target.value) })} /><em>{bgConfig.posX}%</em></label>
                                <label className="cs-bg-mini-slider"><span>{ui("垂直 Y")}</span><input type="range" min={0} max={100} step={1} value={bgConfig.posY} onChange={e => onUpdateBgConfig({ posY: Number(e.target.value) })} /><em>{bgConfig.posY}%</em></label>
                                <label className="cs-bg-mini-slider"><span>{ui("背景缩放")}</span><input type="range" min={100} max={200} step={2} value={bgConfig.zoom} onChange={e => onUpdateBgConfig({ zoom: Number(e.target.value) })} /><em>{bgConfig.zoom}%</em></label>
                              </div>
                            </div>
                          </div>

                          <SettingSlider label={ui("背景模糊度")} description={ui("柔化背景纹理，突出前景素材")}
                            min={0} max={24} step={1} unit="px" value={bgConfig.blur}
                            onChange={value => onUpdateBgConfig({ blur: value })} />

                          <SettingSlider label={ui("前景遮罩浓度")} description={ui("控制全屏背景暗度，确保前景文字清晰")}
                            min={20} max={88} step={2} unit="%" value={bgConfig.overlay}
                            onChange={value => onUpdateBgConfig({ overlay: value })} />

                          <SettingSlider label={ui("抽屉 / 面板模糊度")} description={ui("调整侧栏和顶部工具栏的模糊程度。")}
                            min={0} max={36} step={2} unit="px" value={bgConfig.panelBlur}
                            onChange={value => onUpdateBgConfig({ panelBlur: value })} />

                          <SettingSlider label={ui("抽屉 / 面板不透明度")} description={ui("调整侧栏、检查器和顶部工具栏的透明度。")}
                            min={0} max={100} step={1} unit="%" value={bgConfig.panelOpacity}
                            onChange={value => onUpdateBgConfig({ panelOpacity: value })} />

                          <div className="cs-setting-row cs-tab-enter">
                            <div><strong>{ui("背景随页面滚动")}</strong><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("向下滚动时显示背景的下半部分。")}</div></div>
                            <button type="button" role="switch" aria-label={ui("背景随页面滚动")} aria-checked={bgConfig.scrollParallax} className={`cs-switch ${bgConfig.scrollParallax ? 'on' : ''}`} onClick={() => onUpdateBgConfig({ scrollParallax: !bgConfig.scrollParallax })} />
                          </div>

                          <div className="cs-setting-row cs-tab-enter">
                            <div><strong>{ui("从背景提取强调色")}</strong><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("更换背景时自动更新强调色。")}</div></div>
                            <button type="button" role="switch" aria-label={ui("从背景提取强调色")} aria-checked={bgConfig.adaptiveAccent} className={`cs-switch ${bgConfig.adaptiveAccent ? 'on' : ''}`} onClick={() => onUpdateBgConfig({ adaptiveAccent: !bgConfig.adaptiveAccent })} />
                          </div>
                        </>
                      )}

                      {/* Motion Speed & Feel Customization */}
                      <div className="cs-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                        <strong>{ui("界面动效")}</strong>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{ui("动画速度")}</span>
                          <div className="cs-segmented" role="group" aria-label={ui("动画速度")} style={{ width: '100%' }}>
                            {([
                              [0.5, ui("0.5x 舒缓")],
                              [0.75, ui("0.75x 柔和")],
                              [1, ui("1.0x 标准")],
                              [1.35, ui("1.35x 轻快")],
                              [0, ui("关闭动效")]
                            ] as const).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                style={{ flex: 1, justifyContent: 'center' }}
                                className={motionConfig.speed === val ? 'active' : ''}
                                onClick={() => onUpdateMotionConfig({ speed: val })}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{ui("动效风格")}</span>
                          <div className="cs-segmented" role="group" aria-label={ui("动效风格")} style={{ width: '100%' }}>
                            {([
                              ['smooth', ui("平滑")],
                              ['spring', ui("轻弹")],
                              ['snappy', ui("快速")]
                            ] as [MotionStyle, string][]).map(([key, label]) => (
                              <button
                                key={key}
                                type="button"
                                style={{ flex: 1, justifyContent: 'center' }}
                                className={motionConfig.style === key ? 'active' : ''}
                                onClick={() => onUpdateMotionConfig({ style: key })}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="cs-setting-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <strong>{ui("图片与视频默认打开方式")}</strong>
                        <div className="cs-segmented" role="group" aria-label={ui("图片与视频默认打开方式")}>
                          {(['standalone', 'embedded'] as const).map(target => (
                            <button type="button" key={target} aria-pressed={openTarget === target}
                              className={openTarget === target ? 'active' : ''} onClick={() => onOpenTarget(target)}>
                              {target === 'standalone' ? ui("独立窗口（默认）") : ui("主窗口内查看")}
                            </button>
                          ))}
                        </div>
                      </div>
                      {/* Media Card Display & Hover Info Controls */}
                      <div className="cs-setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                        <div>
                          <strong>{ui("图库卡片")}</strong>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("指针停留时显示文件名和尺寸等信息。")}</div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 'var(--text-sm)' }}>{ui("图片信息")}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={ui("悬停显示图片卡片信息")}
                            aria-checked={cardDisplay.hoverInfoImage}
                            className={`cs-switch ${cardDisplay.hoverInfoImage ? 'on' : ''}`}
                            onClick={() => onUpdateCardDisplay?.({ hoverInfoImage: !cardDisplay.hoverInfoImage })}
                          />
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 'var(--text-sm)' }}>{ui("视频信息")}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={ui("悬停显示视频卡片信息")}
                            aria-checked={cardDisplay.hoverInfoVideo}
                            className={`cs-switch ${cardDisplay.hoverInfoVideo ? 'on' : ''}`}
                            onClick={() => onUpdateCardDisplay?.({ hoverInfoVideo: !cardDisplay.hoverInfoVideo })}
                          />
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 'var(--text-sm)' }}>{ui("音频信息")}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-label={ui("悬停显示音频卡片信息")}
                            aria-checked={cardDisplay.hoverInfoAudio}
                            className={`cs-switch ${cardDisplay.hoverInfoAudio ? 'on' : ''}`}
                            onClick={() => onUpdateCardDisplay?.({ hoverInfoAudio: !cardDisplay.hoverInfoAudio })}
                          />
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div>
                            <span style={{ fontSize: 'var(--text-sm)' }}>{ui("始终显示音视频格式角标")}</span>

                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-label={ui("视频音频左上角常驻格式角标")}
                            aria-checked={cardDisplay.showMediaBadges}
                            className={`cs-switch ${cardDisplay.showMediaBadges ? 'on' : ''}`}
                            onClick={() => onUpdateCardDisplay?.({ showMediaBadges: !cardDisplay.showMediaBadges })}
                          />
                        </div>
                      </div>
                    </>
                  )}
                  {settingsTab === 'library' && (
                    <>
                      <div className="cs-setting-row" style={{ borderTop: 0, paddingTop: 0 }}>
                        <div><strong>{ui("素材文件夹")}</strong><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("已添加 {} 个文件夹。原文件保留在原位置。", data.folders.filter(f => f.linkedFolderId).length)}</div></div>
                        <button className="cs-ghost-btn" onClick={onAddFolder}>{ui("添加文件夹")}</button>
                      </div>

                      <div className="cs-setting-row">
                        <strong>{ui("添加素材时")}</strong>
                        <div className="d04-seg" role="group" aria-label={ui("添加素材时")}>
                          <button
                            type="button"
                            aria-pressed={addFlowMode === 'dialog'}
                            className={addFlowMode === 'dialog' ? 'active' : ''}
                            onClick={() => onChangeAddFlowMode?.('dialog')}
                          >
                            {ui("打开拖放窗口")}
                          </button>
                          <button
                            type="button"
                            aria-pressed={addFlowMode==='files'} className={addFlowMode==='files'?'active':''} onClick={()=>onChangeAddFlowMode?.('files')}>{ui("选择文件")}</button>
                          <button type="button" aria-pressed={addFlowMode === 'direct'}
                            className={addFlowMode === 'direct' ? 'active' : ''}
                            onClick={() => onChangeAddFlowMode?.('direct')}
                          >
                            {ui("直接选择文件夹")}
                          </button>
                        </div>
                      </div>

                      <DropPreferences/>

                      <div className="cs-setting-row ir-prefs-exports" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                        <div>
                          <strong>{ui("视频截图与 GIF")}</strong>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("默认保存到 IR 的导出文件夹，原素材不受影响。导出后会自动加入相应相册。")}</div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>{ui("截图文件夹")}</div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={exportDirs.screenshotExportDir ?? defaultExportDirs?.screenshotDir ?? ui("IR 专属目录 Exports\\Screenshots")}>
                              {exportDirs.screenshotExportDir ?? (defaultExportDirs?.screenshotDir ? ui("默认 · {}", defaultExportDirs.screenshotDir) : ui("默认 · IR 专属目录 Exports\\Screenshots"))}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            {exportDirs.screenshotExportDir && (
                              <button
                                type="button"
                                className="cs-mini-action"
                                onClick={() => void updateExportDirPreference('screenshotExportDir', undefined)}
                              >
                                <RotateCcw size={12} />{ui("恢复默认")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="cs-ghost-btn"
                              onClick={async () => {
                                const picked = await pickScreenshotOutputDirectory().catch(() => null)
                                if (picked) await updateExportDirPreference('screenshotExportDir', picked)
                              }}
                            >
                              {ui("更改位置")}
                            </button>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>{ui("GIF 文件夹")}</div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={exportDirs.gifExportDir ?? defaultExportDirs?.gifDir ?? ui("IR 专属目录 Exports\\GIF")}>
                              {exportDirs.gifExportDir ?? (defaultExportDirs?.gifDir ? ui("默认 · {}", defaultExportDirs.gifDir) : ui("默认 · IR 专属目录 Exports\\GIF"))}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            {exportDirs.gifExportDir && (
                              <button
                                type="button"
                                className="cs-mini-action"
                                onClick={() => void updateExportDirPreference('gifExportDir', undefined)}
                              >
                                <RotateCcw size={12} />{ui("恢复默认")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="cs-ghost-btn"
                              onClick={async () => {
                                const picked = await pickGifOutputDirectory().catch(() => null)
                                if (picked) await updateExportDirPreference('gifExportDir', picked)
                              }}
                            >
                              {ui("更改位置")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                  {settingsTab === 'library' && <CachePreferences />}
                  {settingsTab === 'advanced' && (
                    <div className="cs-setting-row" style={{ borderTop: 0, paddingTop: 0 }}>
                      <div><strong>{ui("备份数据库")}</strong><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{ui("备份当前数据库，不包含原始素材。")}</div></div>
                      <button className="cs-ghost-btn" onClick={async () => { try { const r = await invoke<{ path: string }>('backupDatabase'); await onDone(ui("备份完成：{}", r.path)) } catch (e) { onError(e instanceof Error ? e.message : ui("备份失败")) } }}>{ui("创建备份")}</button>
                    </div>
                  )}
                  {settingsTab === 'status' && (
                    <>
                      <ReleaseAbout />
                      <LocalDiagnostics />
                      <ManualRecovery/>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          {active === 'about' && (
            <div className="ir-about-window">
              <ReleaseAbout />
              <LocalDiagnostics />
              <div className="cs-modal-actions">
                <button className="cs-primary-btn" onClick={onClose}>{ui("知道了")}</button>
              </div>
            </div>
          )}
        </>
      )}
    </AnchoredModal>
    </>
  )
}
