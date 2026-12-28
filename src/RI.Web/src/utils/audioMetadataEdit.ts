import type { AudioMetaEntry, NormalizedAudioTrack } from './audioLibraryAggregation'

const UNKNOWN_ARTIST_FALLBACK = '未知歌手'
const UNKNOWN_ALBUM_FALLBACK = '未知专辑'

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage quota errors
  }
}

export interface AudioMetadataPatch {
  coverPath?: string | null
  title: string
  artist: string
  album: string
}

export const AUDIO_META_OVERRIDES_STORAGE_KEY = 'ir-studio-audio-meta-overrides-v1'

function cleanField(value: string | null | undefined, maxLen = 200): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen)
}

export function sanitizeAudioMetadataPatch(raw: Partial<AudioMetadataPatch>): AudioMetadataPatch {
  return {
    ...(raw.coverPath === undefined ? {} : { coverPath: raw.coverPath }),
    title: cleanField(raw.title),
    artist: cleanField(raw.artist),
    album: cleanField(raw.album)
  }
}

export function applyAudioMetadataUpdate(
  prev: Readonly<Record<string, AudioMetaEntry>>,
  assetId: number,
  rawPatch: Partial<AudioMetadataPatch>
): Record<string, AudioMetaEntry> {
  const key = String(assetId)
  const existing = prev[key] ?? {}
  const clean = sanitizeAudioMetadataPatch(rawPatch)
  return {
    ...prev,
    [key]: {
      ...existing,
      ...(clean.coverPath === undefined ? {} : { coverPath: clean.coverPath }),
      title: clean.title || null,
      artist: clean.artist || null,
      album: clean.album || null
    }
  }
}

export function loadLocalAudioMetaOverrides(): Record<string, AudioMetaEntry> {
  const raw = readJsonStorage<Record<string, AudioMetaEntry>>(AUDIO_META_OVERRIDES_STORAGE_KEY, {})
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, AudioMetaEntry> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue
    const clean = sanitizeAudioMetadataPatch({
      title: v.title ?? '',
      artist: v.artist ?? '',
      album: v.album ?? ''
    })
    if (clean.title || clean.artist || clean.album) {
      out[k] = {
        title: clean.title || null,
        artist: clean.artist || null,
        album: clean.album || null
      }
    }
  }
  return out
}

export function saveLocalAudioMetaOverride(
  assetId: number,
  rawPatch: Partial<AudioMetadataPatch>
): Record<string, AudioMetaEntry> {
  const current = loadLocalAudioMetaOverrides()
  const next = applyAudioMetadataUpdate(current, assetId, rawPatch)
  writeJsonStorage(AUDIO_META_OVERRIDES_STORAGE_KEY, next)
  return next
}

/**
 * Unified display format for track subtitle across VinylMusicStage, Inspector, List View, and Dock.
 */
export function formatAudioSubtitleLine(info: Pick<NormalizedAudioTrack, 'artist' | 'album'>): string {
  const artist = info.artist?.trim() || UNKNOWN_ARTIST_FALLBACK
  const album = info.album?.trim() || UNKNOWN_ALBUM_FALLBACK
  return `${artist} · ${album}`
}

/**
 * Unified top-bar album & format display string for VinylMusicStage.
 */
export function formatAudioHeaderMeta(
  info: Pick<NormalizedAudioTrack, 'album'>,
  extension: string
): string {
  const album = info.album?.trim() || UNKNOWN_ALBUM_FALLBACK
  const ext = extension.replace(/^\./, '').toUpperCase() || 'AUDIO'
  return `${album} · ${ext}`
}
