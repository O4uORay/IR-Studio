import { tr as ui } from '../utils/uiLanguage.ts'
import type { AccentThemeConfig } from '../utils/accentTheme'
import { safeGetJson, safeSetJson } from '../utils/safeStorage'

export type GeminiSkinId = 'mellow' | 'hearth' | 'obsidian' | 'sakura' | 'classic'

export type ThemeDecorIntensity = 'off' | 'gentle' | 'standard' | 'rich'

export type MellowMotionPreset = 'static' | 'calm' | 'breathe' | 'flow'

export interface MellowFourColors {
  tl: string
  tr: string
  bl: string
  br: string
}

export interface MellowSurfaceSettings {
  /** Unified scale multiplier or direct per-region alpha percentages (0..100) */
  leftDrawer: number
  rightDrawer: number
  topIsland: number
  bottomIsland: number
  topLeftPill: number
  topRightPill: number
  menusModals: number
  /** Frosted glass blur radius in px (0..32) */
  blur: number
}

export interface MellowGradientConfig {
  enabled: boolean
  intensity: number // 30..100
  motion: MellowMotionPreset
  /** Light-mode four-color gradient (sampled from user's AE reference) */
  colors: MellowFourColors
  /** Dark-mode four-color gradient (midnight blue / deep purple / dark teal / indigo) */
  darkColors: MellowFourColors
  /** Independent translucency & blur preferences for Light and Dark modes */
  lightSurface: MellowSurfaceSettings
  darkSurface: MellowSurfaceSettings
}

export const MELLOW_CONFIG_STORAGE_KEY = 'ir-mellow-config-v2'

export const DEFAULT_MELLOW_LIGHT_COLORS: MellowFourColors = {
  tl: '#FEF5E6',
  tr: '#BBE7E1',
  bl: '#F1CBF3',
  br: '#7B82EA'
}

export const DEFAULT_MELLOW_DARK_COLORS: MellowFourColors = {
  tl: '#252333',
  tr: '#15343F',
  bl: '#432C49',
  br: '#292E67'
}

export const DEFAULT_MELLOW_LIGHT_SURFACE: MellowSurfaceSettings = {
  leftDrawer: 55,
  rightDrawer: 55,
  topIsland: 65,
  bottomIsland: 65,
  topLeftPill: 50,
  topRightPill: 50,
  menusModals: 85,
  blur: 14
}

export const DEFAULT_MELLOW_DARK_SURFACE: MellowSurfaceSettings = {
  leftDrawer: 60,
  rightDrawer: 60,
  topIsland: 68,
  bottomIsland: 70,
  topLeftPill: 56,
  topRightPill: 56,
  menusModals: 88,
  blur: 16
}

export const DEFAULT_MELLOW_CONFIG: MellowGradientConfig = {
  enabled: true,
  intensity: 90,
  motion: 'breathe',
  colors: { ...DEFAULT_MELLOW_LIGHT_COLORS },
  darkColors: { ...DEFAULT_MELLOW_DARK_COLORS },
  lightSurface: { ...DEFAULT_MELLOW_LIGHT_SURFACE },
  darkSurface: { ...DEFAULT_MELLOW_DARK_SURFACE }
}

function cleanHex(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())
    ? value.trim().toUpperCase()
    : fallback
}

function clampPct(value: unknown, fallback: number, min = 0, max = 100): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.round(Math.max(min, Math.min(max, value)))
}

function sanitizeColors(raw: unknown, fallback: MellowFourColors): MellowFourColors {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    tl: cleanHex(obj.tl, fallback.tl),
    tr: cleanHex(obj.tr, fallback.tr),
    bl: cleanHex(obj.bl, fallback.bl),
    br: cleanHex(obj.br, fallback.br)
  }
}

function sanitizeSurface(raw: unknown, fallback: MellowSurfaceSettings): MellowSurfaceSettings {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    leftDrawer: clampPct(obj.leftDrawer, fallback.leftDrawer, 0, 100),
    rightDrawer: clampPct(obj.rightDrawer, fallback.rightDrawer, 0, 100),
    topIsland: clampPct(obj.topIsland, fallback.topIsland, 0, 100),
    bottomIsland: clampPct(obj.bottomIsland, fallback.bottomIsland, 0, 100),
    topLeftPill: clampPct(obj.topLeftPill, fallback.topLeftPill, 0, 100),
    topRightPill: clampPct(obj.topRightPill, fallback.topRightPill, 0, 100),
    menusModals: clampPct(obj.menusModals, fallback.menusModals, 10, 100),
    blur: clampPct(obj.blur, fallback.blur, 0, 32)
  }
}

export function sanitizeMellowConfig(raw: unknown): MellowGradientConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_MELLOW_CONFIG,
      colors: { ...DEFAULT_MELLOW_LIGHT_COLORS },
      darkColors: { ...DEFAULT_MELLOW_DARK_COLORS },
      lightSurface: { ...DEFAULT_MELLOW_LIGHT_SURFACE },
      darkSurface: { ...DEFAULT_MELLOW_DARK_SURFACE }
    }
  }
  const obj = raw as Record<string, unknown>
  let motion: MellowMotionPreset = DEFAULT_MELLOW_CONFIG.motion
  if (obj.motion === 'static' || obj.motion === 'calm' || obj.motion === 'breathe' || obj.motion === 'flow') {
    motion = obj.motion
  } else if (obj.speed === 'static') {
    motion = 'static'
  } else if (obj.speed === 'slow') {
    motion = 'breathe'
  } else if (obj.speed === 'gentle') {
    motion = 'flow'
  }

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_MELLOW_CONFIG.enabled,
    intensity: clampPct(obj.intensity, DEFAULT_MELLOW_CONFIG.intensity, 30, 100),
    motion,
    colors: sanitizeColors(obj.colors, DEFAULT_MELLOW_LIGHT_COLORS),
    darkColors: sanitizeColors(obj.darkColors, DEFAULT_MELLOW_DARK_COLORS),
    lightSurface: sanitizeSurface(obj.lightSurface, DEFAULT_MELLOW_LIGHT_SURFACE),
    darkSurface: sanitizeSurface(obj.darkSurface, DEFAULT_MELLOW_DARK_SURFACE)
  }
}

export function readCachedMellowConfig(): MellowGradientConfig {
  try {
    return sanitizeMellowConfig(safeGetJson<Partial<MellowGradientConfig>>(MELLOW_CONFIG_STORAGE_KEY, DEFAULT_MELLOW_CONFIG))
  } catch {
    return sanitizeMellowConfig(null)
  }
}

export function writeCachedMellowConfig(next: MellowGradientConfig): MellowGradientConfig {
  const clean = sanitizeMellowConfig(next)
  try {
    safeSetJson(MELLOW_CONFIG_STORAGE_KEY, clean)
  } catch {
    // ignore storage errors
  }
  return clean
}

/**
 * Computes a unified average opacity percentage across primary Mellow panels for the master slider.
 */
export function getMellowMasterOpacity(surface: MellowSurfaceSettings): number {
  return Math.round((surface.leftDrawer + surface.rightDrawer + surface.topIsland + surface.bottomIsland) / 4)
}

/**
 * Applies a unified master opacity (0..100%) proportionally to all 7 Mellow panels while preserving visual hierarchy.
 */
export function applyMellowMasterOpacity(
  surface: MellowSurfaceSettings,
  masterPct: number,
  defaults: MellowSurfaceSettings
): MellowSurfaceSettings {
  const target = clampPct(masterPct, 60, 0, 100)
  const baseAvg = (defaults.leftDrawer + defaults.rightDrawer + defaults.topIsland + defaults.bottomIsland) / 4
  const delta = target - baseAvg
  const shift = (base: number, modalFloor = 0) => clampPct(base + delta, base, modalFloor, 100)
  // At 0% allow panels to go truly near-transparent; at 100% allow fully opaque
  if (target <= 4) {
    return {
      ...surface,
      leftDrawer: target,
      rightDrawer: target,
      topIsland: target,
      bottomIsland: target,
      topLeftPill: target,
      topRightPill: target,
      menusModals: Math.max(24, target + 24)
    }
  }
  if (target >= 96) {
    return {
      ...surface,
      leftDrawer: target,
      rightDrawer: target,
      topIsland: target,
      bottomIsland: target,
      topLeftPill: target,
      topRightPill: target,
      menusModals: 100
    }
  }
  return {
    ...surface,
    leftDrawer: shift(defaults.leftDrawer),
    rightDrawer: shift(defaults.rightDrawer),
    topIsland: shift(defaults.topIsland),
    bottomIsland: shift(defaults.bottomIsland),
    topLeftPill: shift(defaults.topLeftPill),
    topRightPill: shift(defaults.topRightPill),
    menusModals: shift(defaults.menusModals, 30)
  }
}

/**
 * Injects live Mellow surface translucency & blur CSS custom properties directly onto :root.
 * Background-only alpha ensures text, icons, and gallery images ALWAYS stay 100% crisp.
 */
export function applyMellowSurfaceToRoot(config: MellowGradientConfig, theme: 'light' | 'dark') {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const surface = theme === 'dark' ? config.darkSurface : config.lightSurface
  const fmt = (pct: number) => (Math.max(0, Math.min(100, pct)) / 100).toFixed(3)

  root.style.setProperty('--gm-mellow-op-left', fmt(surface.leftDrawer))
  root.style.setProperty('--gm-mellow-op-right', fmt(surface.rightDrawer))
  root.style.setProperty('--gm-mellow-op-top', fmt(surface.topIsland))
  root.style.setProperty('--gm-mellow-op-bottom', fmt(surface.bottomIsland))
  root.style.setProperty('--gm-mellow-op-tl', fmt(surface.topLeftPill))
  root.style.setProperty('--gm-mellow-op-tr', fmt(surface.topRightPill))
  root.style.setProperty('--gm-mellow-op-modal', fmt(surface.menusModals))
  root.style.setProperty('--gm-mellow-blur', `${surface.blur}px`)
  root.style.setProperty(
    '--gm-mellow-backdrop-filter',
    surface.blur > 0 ? `blur(${surface.blur}px) saturate(135%)` : 'none'
  )
}

export interface GeminiSkinMeta {
  id: GeminiSkinId
  name: string
  englishName: string
  tagline: string
  polarity: 'dark' | 'light' | 'auto'
  /** Preferred initial theme when switching to this skin (still allows manual light/dark toggle when polarity='auto') */
  preferredTheme?: 'dark' | 'light'
  hasDecorScene?: boolean
  recommendedAccent: AccentThemeConfig
  recommendedDarkAccent?: AccentThemeConfig
  previewColors: {
    canvas: string
    surface: string
    trim: string
    accentA: string
    accentB: string
  }
  traits: string[]
}

export const GEMINI_SKIN_STORAGE_KEY = 'ir-gemini-skin-v1'
export const DEFAULT_GEMINI_SKIN: GeminiSkinId = 'mellow'
export const DEFAULT_THEME_DECOR: ThemeDecorIntensity = 'standard'

export const GEMINI_SKINS: readonly GeminiSkinMeta[] = [
  {
    id: 'mellow',
    name: 'Mellow · 柔光',
    englishName: 'Liquid Aurora Glass',
    get tagline() { return ui("原创旗舰 · 液态玻璃光学折射 · 柔光/星夜双极光 · 通透可调毛玻璃") },
    polarity: 'auto',
    hasDecorScene: true,
    recommendedAccent: { mode: 'gradient', primary: '#6B74E6', secondary: '#9B86EC' },
    recommendedDarkAccent: { mode: 'gradient', primary: '#8B94FF', secondary: '#B39DFF' },
    previewColors: {
      canvas: 'linear-gradient(135deg, #FEF5E6 0%, #BCE8E2 38%, #F0CBF3 70%, #7B82EA 100%)',
      surface: 'rgba(255, 255, 255, 0.62)',
      trim: 'rgba(118, 126, 210, 0.28)',
      accentA: '#6B74E6',
      accentB: '#9B86EC'
    },
    get traits() { return ['液态玻璃光学折射', '极光与星夜双态', 'Logo 立体视差流光'].map(t => ui(t)) }
  },
  {
    id: 'hearth',
    name: '雪松壁炉',
    englishName: 'Noel Hearth',
    get tagline() { return ui("深冷杉皮革 · 胡桃实木 · 拉丝黄铜与圣诞壁炉暖光") },
    polarity: 'dark',
    hasDecorScene: true,
    recommendedAccent: { mode: 'gradient', primary: '#E0AC5C', secondary: '#C46C41' },
    previewColors: {
      canvas: '#0C1410',
      surface: '#16211B',
      trim: '#D4A55A',
      accentA: '#E0AC5C',
      accentB: '#C46C41'
    },
    get traits() { return ['壁炉火焰与圣诞场景', '四角黄铜取景卡扣', '胡桃木 Hi-Fi VU 表'].map(t => ui(t)) }
  },
  {
    id: 'obsidian',
    name: '赛博黑枢',
    englishName: 'Neo Obsidian HUD',
    get tagline() { return ui("黑曜石工程网格 · 精密切角 · 冷青电紫战术激光") },
    polarity: 'dark',
    hasDecorScene: true,
    recommendedAccent: { mode: 'gradient', primary: '#22D3EE', secondary: '#8B5CF6' },
    previewColors: {
      canvas: '#070A0F',
      surface: '#0F1520',
      trim: '#22D3EE',
      accentA: '#22D3EE',
      accentB: '#8B5CF6'
    },
    get traits() { return ['精密切角与角标激光', '工程坐标暗房底', '冷青/电紫双光层'].map(t => ui(t)) }
  },
  {
    id: 'sakura',
    name: '花见樱雪',
    englishName: 'Hanami Sakura',
    get tagline() { return ui("京都宣纸细金线 · 樱瓣飘雪双轨 · 支持月下夜樱深色") },
    polarity: 'auto',
    preferredTheme: 'light',
    hasDecorScene: true,
    recommendedAccent: { mode: 'gradient', primary: '#D86C88', secondary: '#E79CAE' },
    recommendedDarkAccent: { mode: 'gradient', primary: '#F08CA8', secondary: '#C084FC' },
    previewColors: {
      canvas: '#FBF5F7',
      surface: '#FFFBFD',
      trim: '#DFB684',
      accentA: '#D86C88',
      accentB: '#E79CAE'
    },
    get traits() { return ['宣纸细金线与淡墨晕', '樱花细雪双轨飘落', '支持月下夜樱深色'].map(t => ui(t)) }
  },
  {
    id: 'classic',
    name: '经典原版',
    englishName: 'Classic Studio',
    get tagline() { return ui("IR Studio 原版扁平哑光雾玻（支持深浅对照）") },
    polarity: 'auto',
    recommendedAccent: { mode: 'solid', primary: '#D99B43', secondary: '#E3B065' },
    previewColors: {
      canvas: '#16181D',
      surface: '#1E2128',
      trim: '#525866',
      accentA: '#D99B43',
      accentB: '#E3B065'
    },
    get traits() { return ['原版极简扁平雾玻', '自由切换炭墨/和纸', '一键风格对照'].map(t => ui(t)) }
  }
] as const

export function sanitizeGeminiSkin(raw: unknown): GeminiSkinId {
  if (raw && typeof raw === 'object' && 'id' in raw) {
    return sanitizeGeminiSkin((raw as { id?: unknown }).id)
  }
  if (raw === 'mellow' || raw === 'hearth' || raw === 'obsidian' || raw === 'sakura' || raw === 'classic') {
    return raw
  }
  return DEFAULT_GEMINI_SKIN
}

export function sanitizeThemeDecor(raw: unknown): ThemeDecorIntensity {
  if (raw && typeof raw === 'object' && 'decor' in raw) {
    return sanitizeThemeDecor((raw as { decor?: unknown }).decor)
  }
  if (raw === 'off' || raw === 'gentle' || raw === 'standard' || raw === 'rich') {
    return raw
  }
  return DEFAULT_THEME_DECOR
}

export function getGeminiSkinMeta(id: GeminiSkinId): GeminiSkinMeta {
  return GEMINI_SKINS.find(s => s.id === id) ?? GEMINI_SKINS[0]
}

export function readCachedGeminiSkin(): GeminiSkinId {
  try {
    const cached = safeGetJson<{ id?: unknown }>(GEMINI_SKIN_STORAGE_KEY, {})
    return sanitizeGeminiSkin(cached.id)
  } catch {
    return DEFAULT_GEMINI_SKIN
  }
}

export function readCachedThemeDecor(): ThemeDecorIntensity {
  try {
    const cached = safeGetJson<{ decor?: unknown }>(GEMINI_SKIN_STORAGE_KEY, {})
    return sanitizeThemeDecor(cached.decor)
  } catch {
    return DEFAULT_THEME_DECOR
  }
}

export function writeCachedGeminiSkin(id: GeminiSkinId, decor?: ThemeDecorIntensity): GeminiSkinId {
  const clean = sanitizeGeminiSkin(id)
  try {
    const prev = safeGetJson<{ id?: unknown; decor?: unknown }>(GEMINI_SKIN_STORAGE_KEY, {})
    const cleanDecor = decor !== undefined ? sanitizeThemeDecor(decor) : sanitizeThemeDecor(prev.decor)
    safeSetJson(GEMINI_SKIN_STORAGE_KEY, { id: clean, decor: cleanDecor })
  } catch {
    // ignore storage errors
  }
  return clean
}

export function writeCachedThemeDecor(decor: ThemeDecorIntensity, skinId?: GeminiSkinId): ThemeDecorIntensity {
  const cleanDecor = sanitizeThemeDecor(decor)
  try {
    const prev = safeGetJson<{ id?: unknown; decor?: unknown }>(GEMINI_SKIN_STORAGE_KEY, {})
    const cleanId = skinId !== undefined ? sanitizeGeminiSkin(skinId) : sanitizeGeminiSkin(prev.id)
    safeSetJson(GEMINI_SKIN_STORAGE_KEY, { id: cleanId, decor: cleanDecor })
  } catch {
    // ignore storage errors
  }
  return cleanDecor
}

let switchTimer = 0

export function applyGeminiSkinToRoot(id: GeminiSkinId, animate = false) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const clean = sanitizeGeminiSkin(id)
  if (animate) {
    root.classList.add('ir-skin-switching')
    window.clearTimeout(switchTimer)
    switchTimer = window.setTimeout(() => {
      root.classList.remove('ir-skin-switching')
    }, 240)
  }
  root.dataset.skin = clean
}

export function applyThemeDecorToRoot(decor: ThemeDecorIntensity) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.skinDecor = sanitizeThemeDecor(decor)
}
