export const VIDEO_PLAYBACK_STORAGE_KEY = 'ir-studio-video-playback-v1'
export const VIDEO_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const
export const VIDEO_PROGRESS_LRU_LIMIT = 500
export const VIDEO_COMPLETE_RATIO = 0.95
export const VIDEO_RESUME_MIN_SECONDS = 3
export const MAX_GIF_CLIP_SECONDS = 15
export const MIN_GIF_CLIP_SECONDS = 0.2

export interface VideoProgressEntry {
  positionSec: number
  durationSec: number
  updatedAt: number
}

export interface PersistedVideoPlaybackSettings {
  playbackRate: number
  autoPlayNext: boolean
  screenshotExportDir?: string
  gifExportDir?: string
  progressByKey: Record<string, VideoProgressEntry>
}

export const DEFAULT_VIDEO_PLAYBACK_SETTINGS: PersistedVideoPlaybackSettings = {
  playbackRate: 1,
  autoPlayNext: true,
  progressByKey: {}
}

export function videoProgressKey(path: string): string {
  return path.trim().replace(/\//g, '\\').toLowerCase()
}

export function clampPlaybackRate(rate: unknown, fallback = 1): number {
  const num = typeof rate === 'number' ? rate : typeof rate === 'string' && rate.trim() !== '' ? Number(rate) : NaN
  if (!Number.isFinite(num)) return fallback
  const clamped = Math.min(4, Math.max(0.25, num))
  return Math.round(clamped * 100) / 100
}

function pruneProgressMap(
  entries: Record<string, VideoProgressEntry>,
  limit = VIDEO_PROGRESS_LRU_LIMIT
): Record<string, VideoProgressEntry> {
  const valid: Array<[string, VideoProgressEntry]> = []
  for (const [rawKey, entry] of Object.entries(entries)) {
    const key = videoProgressKey(rawKey)
    if (!key || !entry || typeof entry !== 'object') continue
    const positionSec = Number(entry.positionSec)
    const durationSec = Number(entry.durationSec)
    const updatedAt = Number(entry.updatedAt)
    if (!Number.isFinite(positionSec) || positionSec < 0) continue
    if (!Number.isFinite(durationSec) || durationSec < 0) continue
    if (durationSec > 0 && positionSec / durationSec >= VIDEO_COMPLETE_RATIO) continue
    valid.push([
      key,
      {
        positionSec: Math.round(positionSec * 100) / 100,
        durationSec: Math.round(durationSec * 100) / 100,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : 0
      }
    ])
  }
  valid.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  const kept = valid.slice(0, Math.max(1, limit))
  return Object.fromEntries(kept)
}

export function normalizeVideoPlaybackSettings(raw: unknown): PersistedVideoPlaybackSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_VIDEO_PLAYBACK_SETTINGS, progressByKey: {} }
  }
  const obj = raw as Partial<PersistedVideoPlaybackSettings>
  const screenshotExportDir = typeof obj.screenshotExportDir === 'string' && obj.screenshotExportDir.trim().length > 0
    ? obj.screenshotExportDir.trim()
    : undefined
  const gifExportDir = typeof obj.gifExportDir === 'string' && obj.gifExportDir.trim().length > 0
    ? obj.gifExportDir.trim()
    : undefined
  const rawProgress = obj.progressByKey && typeof obj.progressByKey === 'object'
    ? (obj.progressByKey as Record<string, VideoProgressEntry>)
    : {}
  return {
    playbackRate: clampPlaybackRate(obj.playbackRate, DEFAULT_VIDEO_PLAYBACK_SETTINGS.playbackRate),
    autoPlayNext: typeof obj.autoPlayNext === 'boolean' ? obj.autoPlayNext : DEFAULT_VIDEO_PLAYBACK_SETTINGS.autoPlayNext,
    ...(screenshotExportDir ? { screenshotExportDir } : {}),
    ...(gifExportDir ? { gifExportDir } : {}),
    progressByKey: pruneProgressMap(rawProgress, VIDEO_PROGRESS_LRU_LIMIT)
  }
}

export function upsertVideoProgress(
  settings: PersistedVideoPlaybackSettings,
  path: string,
  positionSec: number,
  durationSec: number,
  now = Date.now(),
  limit = VIDEO_PROGRESS_LRU_LIMIT
): PersistedVideoPlaybackSettings {
  const key = videoProgressKey(path)
  if (!key || !Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return settings
  }

  const clampedPos = Math.min(durationSec, Math.max(0, positionSec))
  const ratio = clampedPos / durationSec
  const nearEnd = ratio >= VIDEO_COMPLETE_RATIO || (durationSec >= 10 && durationSec - clampedPos <= 1.5 && ratio >= 0.9)

  if (nearEnd || clampedPos < 1.5) {
    if (!(key in settings.progressByKey)) return settings
    const nextMap = { ...settings.progressByKey }
    delete nextMap[key]
    return { ...settings, progressByKey: nextMap }
  }

  const nextMap = pruneProgressMap(
    {
      ...settings.progressByKey,
      [key]: {
        positionSec: Math.round(clampedPos * 100) / 100,
        durationSec: Math.round(durationSec * 100) / 100,
        updatedAt: now
      }
    },
    limit
  )

  return { ...settings, progressByKey: nextMap }
}

export function clearVideoProgress(
  settings: PersistedVideoPlaybackSettings,
  path: string
): PersistedVideoPlaybackSettings {
  const key = videoProgressKey(path)
  if (!key || !(key in settings.progressByKey)) return settings
  const nextMap = { ...settings.progressByKey }
  delete nextMap[key]
  return { ...settings, progressByKey: nextMap }
}

export function getResumablePosition(
  settings: PersistedVideoPlaybackSettings,
  path: string,
  durationSec?: number
): number | null {
  const key = videoProgressKey(path)
  if (!key) return null
  const entry = settings.progressByKey[key]
  if (!entry) return null
  const dur = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
    ? durationSec
    : entry.durationSec
  if (entry.positionSec < VIDEO_RESUME_MIN_SECONDS) return null
  if (dur > 0 && entry.positionSec / dur >= VIDEO_COMPLETE_RATIO) return null
  if (dur > 0 && entry.positionSec >= dur - 1.2) return null
  return entry.positionSec
}

export function getVideoProgressRatio(
  progressByKey: Readonly<Record<string, VideoProgressEntry>>,
  path: string,
  durationSec?: number
): number {
  const key = videoProgressKey(path)
  const entry = progressByKey[key]
  if (!entry) return 0
  const dur = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
    ? durationSec
    : entry.durationSec
  if (dur <= 0) return 0
  return Math.min(1, Math.max(0, entry.positionSec / dur))
}

export interface ClampedAbRange {
  startSec: number
  endSec: number
  durationSec: number
  clampedToMax: boolean
}

/**
 * Validates and clamps an A->B clip range for GIF export:
 * guarantees 0 <= startSec < endSec <= durationSec and (endSec - startSec) <= 15s.
 */
export function clampAbRange(
  rawA: number,
  rawB: number,
  videoDurationSec: number,
  maxSeconds = MAX_GIF_CLIP_SECONDS
): ClampedAbRange {
  const safeDuration = Number.isFinite(videoDurationSec) && videoDurationSec > 0 ? videoDurationSec : 0
  if (safeDuration <= 0) {
    return { startSec: 0, endSec: 0, durationSec: 0, clampedToMax: false }
  }

  let start = Number.isFinite(rawA) ? Math.min(safeDuration, Math.max(0, rawA)) : 0
  let end = Number.isFinite(rawB) ? Math.min(safeDuration, Math.max(0, rawB)) : safeDuration
  if (end < start) {
    const tmp = start
    start = end
    end = tmp
  }

  if (end - start < MIN_GIF_CLIP_SECONDS) {
    end = Math.min(safeDuration, start + Math.min(MIN_GIF_CLIP_SECONDS, safeDuration))
    if (end - start < MIN_GIF_CLIP_SECONDS) {
      start = Math.max(0, end - Math.min(MIN_GIF_CLIP_SECONDS, safeDuration))
    }
  }

  let clampedToMax = false
  if (end - start > maxSeconds) {
    end = Math.min(safeDuration, start + maxSeconds)
    clampedToMax = true
  }

  const startSec = Math.round(start * 100) / 100
  const endSec = Math.round(end * 100) / 100
  return {
    startSec,
    endSec,
    durationSec: Math.round(Math.max(0, endSec - startSec) * 100) / 100,
    clampedToMax
  }
}
