export type AudioPlayMode = 'order' | 'single' | 'shuffle'

export interface PersistedMediaPlayerSettings {
  volume: number
  muted: boolean
  playMode: AudioPlayMode
}

export const MEDIA_PLAYER_STORAGE_KEY = 'ir-studio-media-player-v1'

export const DEFAULT_MEDIA_PLAYER_SETTINGS: PersistedMediaPlayerSettings = {
  volume: 0.85,
  muted: false,
  playMode: 'order'
}

export function clampMediaVolume(value: unknown, fallback = DEFAULT_MEDIA_PLAYER_SETTINGS.volume): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(num)) return fallback
  const clamped = Math.min(1, Math.max(0, num))
  return Math.round(clamped * 1000) / 1000
}

export function normalizeAudioPlayMode(value: unknown, fallback: AudioPlayMode = 'order'): AudioPlayMode {
  if (value === 'order' || value === 'single' || value === 'shuffle') return value
  return fallback
}

export function normalizeMediaPlayerSettings(raw: unknown): PersistedMediaPlayerSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MEDIA_PLAYER_SETTINGS }
  const obj = raw as { volume?: unknown; muted?: unknown; playMode?: unknown }
  return {
    volume: clampMediaVolume(obj.volume, DEFAULT_MEDIA_PLAYER_SETTINGS.volume),
    muted: Boolean(obj.muted),
    playMode: normalizeAudioPlayMode(obj.playMode, DEFAULT_MEDIA_PLAYER_SETTINGS.playMode)
  }
}

export function cycleAudioPlayMode(current: AudioPlayMode): AudioPlayMode {
  if (current === 'order') return 'single'
  if (current === 'single') return 'shuffle'
  return 'order'
}

export function audioPlayModeLabel(mode: AudioPlayMode): string {
  if (mode === 'single') return '单曲循环'
  if (mode === 'shuffle') return '随机播放'
  return '顺序循环'
}

/**
 * Resolves the next playlist index for manual prev/next or track-ended auto-advance.
 */
export function pickNextAudioTrackIndex(
  length: number,
  currentIndex: number,
  delta: -1 | 1,
  mode: AudioPlayMode,
  rng: () => number = Math.random
): number {
  if (length <= 0) return -1
  if (length === 1) return 0
  if (mode === 'shuffle') {
    const r = Math.min(0.999999, Math.max(0, rng()))
    let candidate = Math.floor(r * (length - 1))
    if (currentIndex >= 0 && candidate >= currentIndex) candidate += 1
    return candidate % length
  }
  const base = currentIndex < 0 ? 0 : currentIndex
  return (base + delta + length) % length
}
