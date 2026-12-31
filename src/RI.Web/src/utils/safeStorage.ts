import { invoke } from '../bridge'
import type { HotkeySettings } from './hotkeyRegistry'
import type { PersistedCategoryAlbums } from './categoryAlbums'
import type { PersistedCardDisplaySettings } from './cardDisplaySettings'

// In-memory store safe for WebView2 NavigateToString (about:blank where localStorage throws SecurityError)
const memoryStore = new Map<string, string>()

function canUseWebStorage(): boolean {
  try {
    if (typeof window === 'undefined' || !window.location) return false
    const protocol = window.location.protocol
    if (protocol !== 'http:' && protocol !== 'https:') return false
    const testKey = '__ir_storage_probe__'
    window.localStorage.setItem(testKey, '1')
    window.localStorage.removeItem(testKey)
    return true
  } catch {
    return false
  }
}

const webStorageAvailable = canUseWebStorage()

export function safeGetJson<T>(key: string, fallback: T): T {
  try {
    const raw = memoryStore.get(key) ?? (webStorageAvailable ? window.localStorage.getItem(key) : null)
    if (!raw) return fallback
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) }
  } catch {
    return fallback
  }
}

export function safeSetJson<T>(key: string, value: T): void {
  try {
    const serialized = JSON.stringify(value)
    memoryStore.set(key, serialized)
    if (webStorageAvailable) {
      window.localStorage.setItem(key, serialized)
    }
  } catch {
    // Ignore serialization or quota issues
  }
}

export interface HostUiSettings {
  background?: Record<string, unknown>
  layout?: Record<string, unknown>
  folders?: Record<string, unknown>
  privacy?: Record<string, unknown>
  cardSizes?: Record<string, unknown>
  bentoLayoutsV2?: Record<string, unknown>
  sidebar?: Record<string, unknown>
  typography?: Record<string, unknown>
  audioCovers?: Record<string, unknown>
  mediaDims?: Record<string, unknown>
  motion?: Record<string, unknown>
  focalPoints?: Record<string, unknown>
  imageCharactersV1?: import('./imageCharacters').ImageCharacters
  assetNotes?: Record<string, string>
  phoneAlbumOrderV1?: { ids: string[] }
  cardFitModes?: Record<string, 'cover' | 'contain'>
  categoryAlbumsV1?: PersistedCategoryAlbums
  mediaCategoryTreeV1?: { collapsed: string[] }
  mediaPlayer?: { volume?: number; muted?: boolean; playMode?: 'order' | 'single' | 'shuffle' }
  videoPlayback?: Record<string, unknown>
  viewerPreferences?: { target: import('./viewerMode').ViewerTarget }
  cardDisplay?: PersistedCardDisplaySettings
  bookInkV1?: import('./brushEngine').Prefs
  bookSoundV1?: {enabled:boolean;volume:number}
  bookPositionsV1?: Record<string,{id:string;offset:number}>
  bookshelfV1?: Record<string, unknown>
  notebookV1?: Record<string, unknown>
  hotkeysV1?: HotkeySettings
  accentThemeV1?: import('./accentTheme').AccentThemeConfig
  geminiSkinV1?: { id: import('../themes/geminiSkins').GeminiSkinId; decor?: import('../themes/geminiSkins').ThemeDecorIntensity } | import('../themes/geminiSkins').GeminiSkinId
  mellowConfigV1?: import('../themes/geminiSkins').MellowGradientConfig
  wallControlsV1?: { expanded: boolean }
  wallEffectsV1?: import('./photoWall/effects').WallEffects
  pickerViewV1?: { mode: import('./importSelection').PickerView }
  addFlowV1?: { mode: import('./importSelection').AddMode }
}

let hostSettingsSupported: boolean | null = null
let pendingSaveTimer: number | null = null
export const hostSettingsAvailable = () => hostSettingsSupported === true
let pendingPatch: HostUiSettings = {}
let saveInFlight: Promise<void> = Promise.resolve()
let retryPatch: HostUiSettings | undefined

/** Loads persisted UI settings (background + drawer layout) from host Bridge when available. */
export function loadHostUiSettings(): Promise<HostUiSettings | null> {
  if (pendingRead) return pendingRead
  const request = readHostUiSettings().finally(() => {
    if (pendingRead === request) pendingRead = null
  })
  pendingRead = request
  return request
}

let pendingRead: Promise<HostUiSettings | null> | null = null

async function readHostUiSettings(): Promise<HostUiSettings | null> {
  if (hostSettingsSupported === false) return null
  try {
    const res = await invoke<HostUiSettings | null>('getUiSettings')
    hostSettingsSupported = true
    return res ?? null
  } catch {
    hostSettingsSupported = false
    return null
  }
}

// A view-only update must not replace an unsent (or failed) full layout.
// This mirrors the desktop host's shallow merge within the layout group.
function mergePendingSettings(previous: HostUiSettings | undefined, patch: HostUiSettings): HostUiSettings {
  const next = { ...previous, ...patch }
  if (previous?.layout && patch.layout) next.layout = { ...previous.layout, ...patch.layout }
  return next
}

/** Sends pending settings in response order, including when the user closes immediately. */
export function flushHostUiSettings(): Promise<void> {
  if (pendingSaveTimer !== null) window.clearTimeout(pendingSaveTimer)
  pendingSaveTimer = null
  const patch = pendingPatch
  pendingPatch = {}
  if (!Object.keys(patch).length && !retryPatch) return saveInFlight
  saveInFlight = saveInFlight.catch(() => {}).then(async () => {
    pendingRead = null
    // Merge at dispatch time so a queued update always wins over an earlier failed save.
    const payload = mergePendingSettings(retryPatch, patch)
    retryPatch = undefined
    try {
      await invoke('saveUiSettings', payload as Record<string, unknown>)
    } catch (error) {
      retryPatch = payload
      throw error
    }
  })
  return saveInFlight
}

export function saveHostUiSettings(patch: HostUiSettings): void {
  if (hostSettingsSupported === false && !patch.geminiSkinV1) return
  pendingPatch = mergePendingSettings(pendingPatch, patch)
  if (pendingSaveTimer !== null) window.clearTimeout(pendingSaveTimer)
  pendingSaveTimer = window.setTimeout(() => {
    void flushHostUiSettings().catch(error => console.error('保存界面设置失败', error))
  }, Object.keys(pendingPatch).every(key => key === 'layout' || key === 'mediaDims') ? 420 : 240)
}
