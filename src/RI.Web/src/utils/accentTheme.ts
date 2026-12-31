import { tr as ui } from './uiLanguage.ts'
const memoryCache = new Map<string, string>()

function safeStorageGet(key: string): string | null {
  if (memoryCache.has(key)) return memoryCache.get(key) ?? null
  try {
    if (typeof window !== 'undefined' && (window.location?.protocol === 'http:' || window.location?.protocol === 'https:')) {
      return window.localStorage.getItem(key)
    }
  } catch { /* WebView2 about:blank */ }
  return null
}

function safeStorageSet(key: string, raw: string): void {
  memoryCache.set(key, raw)
  try {
    if (typeof window !== 'undefined' && (window.location?.protocol === 'http:' || window.location?.protocol === 'https:')) {
      window.localStorage.setItem(key, raw)
    }
  } catch { /* ignore */ }
}

export type AccentThemeMode = 'solid' | 'gradient'
export type UiThemeMode = 'dark' | 'light'

export interface AccentThemeConfig {
  mode: AccentThemeMode
  primary: string
  secondary: string
}

export interface AccentPreset {
  id: string
  label: string
  primary: string
  secondary?: string
}

export const ACCENT_STORAGE_KEY = 'ir-accent-theme-v1'

export const DEFAULT_ACCENT_THEME: AccentThemeConfig = {
  mode: 'solid',
  primary: '#3b82f6',
  secondary: '#e86f51'
}

export const SOLID_ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'warm-amber', get label() { return ui("暖琥珀") }, primary: '#d99b43' },
  { id: 'sky-blue', get label() { return ui("晴空蓝") }, primary: '#3b82f6' },
  { id: 'glacier-teal', get label() { return ui("冰川青") }, primary: '#0ea5a4' },
  { id: 'matcha-green', get label() { return ui("抹茶绿") }, primary: '#5a9a58' },
  { id: 'sakura-mist', get label() { return ui("樱雾粉") }, primary: '#e16b8c' },
  { id: 'indigo-violet', get label() { return ui("靛青紫") }, primary: '#7c6ae6' }
]

export const GRADIENT_ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'sunset-amber', get label() { return ui("落日琥珀") }, primary: '#efb661', secondary: '#e86f51' },
  { id: 'sky-mint', get label() { return ui("晴空薄荷") }, primary: '#38bdf8', secondary: '#34d399' },
  { id: 'sakura-dusk', get label() { return ui("樱霞暮紫") }, primary: '#f472b6', secondary: '#a78bfa' },
  { id: 'aurora-cyan', get label() { return ui("极光青蓝") }, primary: '#22d3ee', secondary: '#6366f1' },
  { id: 'matcha-gold', get label() { return ui("抹茶流金") }, primary: '#65a86b', secondary: '#e5b96b' },
  { id: 'rose-gold', get label() { return ui("玫瑰流金") }, primary: '#ec6f94', secondary: '#ebb768' }
]

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const clampByte = (v: number) => Math.min(255, Math.max(0, Math.round(v)))

export function normalizeHex(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback
  const trimmed = input.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [a, b, c] = trimmed.toLowerCase()
    return `#${a}${a}${b}${b}${c}${c}`
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`
  }
  return fallback
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex, DEFAULT_ACCENT_THEME.primary).slice(1)
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g).toString(16).padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`
}

function mixHex(a: string, b: string, ratioB: number): string {
  const [ar, ag, ab] = hexToRgb(a)
  const [br, bg, bb] = hexToRgb(b)
  const t = clamp01(ratioB)
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t)
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${Number(clamp01(alpha).toFixed(3))})`
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(channel => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Picks dark charcoal ink for bright/pastel accents and crisp white for deeper accents. */
export function pickContrastInk(startHex: string, endHex: string): '#1c1917' | '#ffffff' {
  const avgLum = (relativeLuminance(startHex) + relativeLuminance(endHex)) / 2
  return avgLum >= 0.41 ? '#1c1917' : '#ffffff'
}

export function sanitizeAccentTheme(raw: unknown): AccentThemeConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ACCENT_THEME }
  const obj = raw as Record<string, unknown>
  const mode: AccentThemeMode = obj.mode === 'gradient' ? 'gradient' : 'solid'
  const primary = normalizeHex(obj.primary, DEFAULT_ACCENT_THEME.primary)
  const secondary = normalizeHex(obj.secondary, DEFAULT_ACCENT_THEME.secondary)
  return { mode, primary, secondary }
}

export function isDefaultAccentTheme(config: AccentThemeConfig): boolean {
  return config.mode === 'solid' && normalizeHex(config.primary, '') === DEFAULT_ACCENT_THEME.primary
}

export function swapAccentGradient(config: AccentThemeConfig): AccentThemeConfig {
  return { ...config, primary: config.secondary, secondary: config.primary }
}

/** Derives all semantic accent CSS custom properties for dark or light mode. */
export function computeAccentCssVars(
  rawConfig: AccentThemeConfig,
  theme: UiThemeMode = 'dark'
): Record<string, string> {
  const cfg = sanitizeAccentTheme(rawConfig)
  const isLight = theme === 'light'
  const isDefault = isDefaultAccentTheme(cfg)

  let start: string
  let end: string
  let baseAccent: string
  let hoverAccent: string

  if (cfg.mode === 'gradient') {
    start = cfg.primary
    end = cfg.secondary
    baseAccent = mixHex(start, end, 0.35)
    hoverAccent = isLight ? mixHex(baseAccent, '#1a1612', 0.12) : mixHex(baseAccent, '#ffffff', 0.12)
  } else if (isDefault) {
    // Keep the blue preset solid in components consuming gradient tokens too.
    start = end = baseAccent = cfg.primary
    hoverAccent = mixHex(baseAccent, '#ffffff', .10)
  } else if (cfg.primary === '#d99b43') {
    // A stored warm-amber choice retains its original dark and light treatments.
    start = isLight ? '#c68937' : '#edb664'
    end = isLight ? '#935c19' : '#bf7d28'
    baseAccent = isLight ? '#b47b2b' : '#d99b43'
    hoverAccent = isLight ? '#9c6820' : '#e5aa54'
  } else {
    const base = isLight && relativeLuminance(cfg.primary) > 0.62
      ? mixHex(cfg.primary, '#2c251d', 0.18)
      : cfg.primary
    start = mixHex(base, '#fff8eb', isLight ? 0.14 : 0.2)
    end = mixHex(base, '#1c1510', isLight ? 0.2 : 0.16)
    baseAccent = base
    hoverAccent = isLight ? mixHex(base, '#1c1510', 0.12) : mixHex(base, '#ffffff', 0.14)
  }

  const ink = isDefault ? '#12141b' : pickContrastInk(start, end)
  // Keep the same hue as the theme, but ensure small action labels have at least 4.5:1 contrast.
  const darkText = isDefault || relativeLuminance(baseAccent) >= .28
  let actionFill = baseAccent
  const actionInk = darkText ? '#12141b' : '#ffffff'
  const foreground = relativeLuminance(actionInk)
  for (let i = 1; i <= 10; i++) {
    const bg = relativeLuminance(actionFill)
    if ((Math.max(bg, foreground) + .05) / (Math.min(bg, foreground) + .05) >= 4.6) break
    actionFill = mixHex(baseAccent, darkText ? '#ffffff' : '#000000', i / 10)
  }
  const toneRef = isLight && relativeLuminance(baseAccent) > 0.56
    ? mixHex(baseAccent, '#2a231c', 0.32)
    : baseAccent

  return {
    '--ir-action-fill': actionFill,
    '--ir-action-ink': actionInk,
    '--ir-accent-start': start,
    '--ir-accent-end': end,
    '--ir-accent-gradient': `linear-gradient(135deg, ${start}, ${end})`,
    '--ir-accent-gradient-h': `linear-gradient(90deg, ${start}, ${end})`,
    '--ir-accent-soft': rgbaFromHex(baseAccent, isLight ? 0.13 : 0.16),
    '--ir-accent-border': rgbaFromHex(baseAccent, isLight ? 0.34 : 0.42),
    '--ir-accent-glow': rgbaFromHex(baseAccent, isLight ? 0.26 : 0.34),
    '--ir-accent-ink': ink,
    '--accent': toneRef,
    '--accent-hover': hoverAccent,
    '--accent-soft': rgbaFromHex(baseAccent, isLight ? 0.12 : 0.15),
    '--accent-ring': rgbaFromHex(baseAccent, isLight ? 0.24 : 0.32),
    '--border-accent': rgbaFromHex(baseAccent, isLight ? 0.5 : 0.55),
    '--text-on-accent': ink,
    '--scrollbar-thumb-active': rgbaFromHex(baseAccent, isLight ? 0.72 : 0.76)
  }
}

export function applyAccentThemeToRoot(
  config: AccentThemeConfig,
  theme: UiThemeMode = 'dark',
  target?: HTMLElement | null
): Record<string, string> {
  const vars = computeAccentCssVars(config, theme)
  const el = target ?? (typeof document !== 'undefined' ? document.documentElement : null)
  if (el) {
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v)
  }
  return vars
}

export function readCachedAccentTheme(): AccentThemeConfig {
  try {
    const raw = safeStorageGet(ACCENT_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_ACCENT_THEME }
    return sanitizeAccentTheme(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_ACCENT_THEME }
  }
}

export function writeCachedAccentTheme(config: AccentThemeConfig): AccentThemeConfig {
  const clean = sanitizeAccentTheme(config)
  try { safeStorageSet(ACCENT_STORAGE_KEY, JSON.stringify(clean)) } catch { /* ignore */ }
  return clean
}
