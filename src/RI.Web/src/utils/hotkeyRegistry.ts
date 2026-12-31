import { tr as ui } from './uiLanguage.ts'
export const HOTKEY_SETTINGS_KEY = 'ir-studio-hotkeys-v1'

type Context = 'gallery' | 'video' | 'image' | 'audio' | 'vinyl' | 'system'
type Definition = { label: string; contexts: readonly Context[]; defaults: readonly string[] }

const surfaces = ['gallery', 'video', 'image', 'audio', 'vinyl'] as const

export const HOTKEYS = {
  playPause: { get label() { return ui("播放 / 暂停") }, contexts: ['video', 'audio', 'vinyl'], defaults: ['Space'] },
  galleryPlayPause: { get label() { return ui("画廊播放 / 暂停") }, contexts: ['gallery'], defaults: [] },
  previousTrack: { get label() { return ui("上一首") }, contexts: ['gallery', 'audio', 'vinyl'], defaults: [] },
  nextTrack: { get label() { return ui("下一首") }, contexts: ['gallery', 'audio', 'vinyl'], defaults: [] },
  episodePrevious: { get label() { return ui("视频上一集") }, contexts: ['video'], defaults: ['PageUp', 'BracketLeft'] },
  episodeNext: { get label() { return ui("视频下一集") }, contexts: ['video'], defaults: ['PageDown', 'BracketRight'] },
  screenshot: { get label() { return ui("视频原画截图") }, contexts: ['video'], defaults: ['KeyS'] },
  vinyl: { get label() { return ui("展开 / 收起黑胶音乐台") }, contexts: ['gallery', 'vinyl'], defaults: ['Ctrl+Shift+KeyM'] },
  notebook: { get label() { return ui("切换笔记本") }, contexts: ['gallery'], defaults: ['Ctrl+Shift+KeyN'] },
  radial: { get label() { return ui("快捷轮盘") }, contexts: ['gallery'], defaults: [] },
  settings: { get label() { return ui("打开偏好设置") }, contexts: ['gallery'], defaults: ['Ctrl+Comma'] },
  search: { get label() { return ui("搜索素材") }, contexts: ['gallery'], defaults: ['Ctrl+KeyK', 'Win+KeyK'] },
  openSelection: { get label() { return ui("打开选中素材") }, contexts: ['gallery'], defaults: ['Space'] },
  copyImage: { get label() { return ui("复制图片") }, contexts: ['gallery', 'image'], defaults: ['Ctrl+KeyC', 'Win+KeyC'] },
  dismiss: { get label() { return ui("关闭弹层 / 退出查看器") }, contexts: surfaces, defaults: ['Escape'] },
  imageCloseSpace: { get label() { return ui("空格关闭图片查看") }, contexts: ['image'], defaults: ['Space'] },
  imagePrevious: { get label() { return ui("查看上一项") }, contexts: ['image', 'audio'], defaults: ['ArrowLeft'] },
  imageNext: { get label() { return ui("查看下一项") }, contexts: ['image', 'audio'], defaults: ['ArrowRight'] },
  seekBackward: { get label() { return ui("视频后退 5 秒") }, contexts: ['video'], defaults: ['ArrowLeft'] },
  seekForward: { get label() { return ui("视频前进 5 秒") }, contexts: ['video'], defaults: ['ArrowRight'] },
  speedReset: { get label() { return ui("视频恢复正常速度") }, contexts: ['video'], defaults: ['KeyZ'] },
  speedDown: { get label() { return ui("视频减速") }, contexts: ['video'], defaults: ['KeyX'] },
  speedUp: { get label() { return ui("视频加速") }, contexts: ['video'], defaults: ['KeyC'] },
  frameBackward: { get label() { return ui("视频退一帧") }, contexts: ['video'], defaults: ['KeyD'] },
  frameForward: { get label() { return ui("视频进一帧") }, contexts: ['video'], defaults: ['KeyF'] },
  zen: { get label() { return ui("切换沉浸模式") }, contexts: ['gallery'], defaults: ['Tab'] },
  sidebar: { get label() { return ui("开关左侧抽屉") }, contexts: ['gallery'], defaults: ['BracketLeft'] },
  inspector: { get label() { return ui("开关右侧抽屉") }, contexts: ['gallery'], defaults: ['BracketRight'] },
  drawers: { get label() { return ui("同时开关两侧抽屉") }, contexts: ['gallery'], defaults: ['Backslash'] },
  'global.playPause': { get label() { return ui("播放 / 暂停") }, contexts: ['system'], defaults: [] },
  'global.previous': { get label() { return ui("上一首") }, contexts: ['system'], defaults: [] },
  'global.next': { get label() { return ui("下一首") }, contexts: ['system'], defaults: [] },
  'global.toggleWindow': { get label() { return ui("唤起 / 隐藏主窗口") }, contexts: ['system'], defaults: [] }
} satisfies Record<string, Definition>

export type HotkeyAction = keyof typeof HOTKEYS
export type GlobalHotkeyAction = Extract<HotkeyAction, 'global.playPause' | 'global.previous' | 'global.next' | 'global.toggleWindow'>
export type RadialMode = 'both' | 'hold' | 'click'
export type RadialSettings = { enabled: boolean; mode: RadialMode }
export const DEFAULT_RADIAL: RadialSettings = { enabled: true, mode: 'both' }
export type HotkeySettings = { bindings: Partial<Record<HotkeyAction, string | null>>; radial?: RadialSettings }
export const DEFAULT_HOTKEY_SETTINGS: HotkeySettings = { bindings: {} }
export type GlobalHotkeyStatus = Partial<Record<GlobalHotkeyAction, {
  status: 'registered' | 'unbound' | 'occupied' | 'invalid' | 'unavailable'
  errorCode?: number
}>>

export const HOTKEY_ACTIONS = Object.keys(HOTKEYS) as HotkeyAction[]
export const GLOBAL_HOTKEY_ACTIONS = HOTKEY_ACTIONS.filter((action): action is GlobalHotkeyAction => action.startsWith('global.'))

const codePattern = /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|Arrow(?:Left|Right|Up|Down)|Page(?:Up|Down)|Bracket(?:Left|Right)|Backslash|Comma|Period|Minus|Equal|Semicolon|Quote|Slash|Backquote)$/
const chordPattern = /^(Ctrl\+)?(Alt\+)?(Shift\+)?(Win\+)?([^+]+)$/

export function hotkeyChord(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'isComposing'>): string | null {
  if (event.isComposing || !codePattern.test(event.code)) return null
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win', event.code].filter(Boolean).join('+')
}

export function isHotkeyEditingTarget(target: EventTarget | null): boolean {
  const element = target as Element | null
  return Boolean(element?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-hotkey-recorder]'))
}

export function bypassHotkey(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.isComposing || event.key === 'Process' || isHotkeyEditingTarget(event.target)
    || (typeof document !== 'undefined' && Boolean(document.querySelector('[data-hotkey-recorder]')))
}

function boundChords(settings: HotkeySettings, action: HotkeyAction): readonly string[] {
  const assigned = settings.bindings[action]
  if (assigned === undefined) return HOTKEYS[action].defaults
  return assigned === null ? [] : [assigned]
}

export function displayHotkey(settings: HotkeySettings, action: HotkeyAction): string {
  return boundChords(settings, action).map(chord => chord
    .replace(/\bKey([A-Z])/g, '$1')
    .replace(/\bDigit([0-9])/g, '$1')
    .replace('BracketLeft', '[')
    .replace('BracketRight', ']')
    .replace('Backslash', '\\')
    .replace('Comma', ',')
  ).join(' / ')
}

export function matchesHotkey(settings: HotkeySettings, action: HotkeyAction, event: KeyboardEvent): boolean {
  const chord = hotkeyChord(event)
  return chord !== null && boundChords(settings, action).includes(chord)
}

type Assignment = { settings: HotkeySettings; conflict?: HotkeyAction; invalid?: true }

function conflictFor(settings: HotkeySettings, action: HotkeyAction): HotkeyAction | undefined {
  const chord = boundChords(settings, action)
  const contexts: readonly Context[] = HOTKEYS[action].contexts
  return HOTKEY_ACTIONS.find(other => {
    if (other === action) return false
    const otherContexts: readonly Context[] = HOTKEYS[other].contexts
    return (contexts.includes('system') || otherContexts.includes('system') || contexts.some(context => otherContexts.includes(context)))
      && boundChords(settings, other).some(value => chord.includes(value))
  })
}

function validAssignment(action: HotkeyAction, chord: string): boolean {
  const match = chordPattern.exec(chord)
  if (!match || !codePattern.test(match[5])) return false
  return !action.startsWith('global.') || Boolean(match[1] || match[2] || match[4])
}

export function assignHotkey(settings: HotkeySettings, action: HotkeyAction, chord: string | null): Assignment {
  if (chord !== null && !validAssignment(action, chord)) return { settings, invalid: true }
  const next = { ...settings, bindings: { ...settings.bindings, [action]: chord } }
  const conflict = conflictFor(next, action)
  return conflict ? { settings, conflict } : { settings: next }
}

export function restoreHotkey(settings: HotkeySettings, action: HotkeyAction): Assignment {
  const next = { ...settings, bindings: { ...settings.bindings } }
  delete next.bindings[action]
  const conflict = conflictFor(next, action)
  return conflict ? { settings, conflict } : { settings: next }
}

export function readHotkeySettings(raw: unknown): HotkeySettings {
  const value = (raw as Partial<HotkeySettings> | null)?.bindings
  const result: HotkeySettings = { bindings: {} }
  const radial = (raw as Partial<HotkeySettings> | null)?.radial
  if (radial && typeof radial === 'object') {
    result.radial = {
      enabled: radial.enabled !== false,
      mode: radial.mode === 'hold' || radial.mode === 'click' ? radial.mode : 'both'
    }
  }
  for (const action of HOTKEY_ACTIONS) {
    const chord = value?.[action]
    if (chord === null || (typeof chord === 'string' && validAssignment(action, chord))) {
      result.bindings[action] = chord
    }
  }
  // Accept edits that exchanged two keys only after reading the entire snapshot.
  // For damaged data, unbind colliding overrides so two actions cannot fire together.
  for (const action of HOTKEY_ACTIONS) {
    if (typeof result.bindings[action] === 'string' && conflictFor(result, action)) {
      result.bindings[action] = null
    }
  }
  return result
}

export function globalHotkeyBindings(settings: HotkeySettings): Record<GlobalHotkeyAction, string | null> {
  return Object.fromEntries(GLOBAL_HOTKEY_ACTIONS.map(action => [action, boundChords(settings, action)[0] ?? null])) as Record<GlobalHotkeyAction, string | null>
}
