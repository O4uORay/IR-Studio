export const SEEK_FRAME_CACHE_LIMIT = 160

export function videoResolutionLabel(width = 0, height = 0): string | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  const shortEdge = Math.min(width, height)
  return shortEdge >= 4320
    ? '8K'
    : shortEdge >= 2160
      ? '4K'
      : shortEdge >= 1440
        ? '1440p'
        : shortEdge >= 1080
          ? '1080p'
          : shortEdge >= 720
            ? '720p'
            : undefined
}

export function previewLeft(ratio: number, width: number, railWidth: number): number {
  return Math.max(0, Math.min(railWidth - width, ratio * railWidth - width / 2))
}

export function previewTimestamp(ratio: number, duration: number): number {
  const step = duration < 120 ? 1 : duration < 600 ? 2 : 5
  const clamped = Math.min(1, Math.max(0, ratio))
  return Math.floor(Math.min(clamped * duration, Math.max(0, duration - 0.03)) / step) * step
}

/** Adaptive preview thumbnail dimensions preserving aspect ratio within bounded pixel budget. */
export function computePreviewFrameSize(
  videoWidth: number,
  videoHeight: number,
  maxWidth = 188,
  maxHeight = 124
): { width: number; height: number } {
  if (!Number.isFinite(videoWidth) || !Number.isFinite(videoHeight) || videoWidth <= 0 || videoHeight <= 0) {
    return { width: 160, height: 90 }
  }
  const aspect = videoWidth / videoHeight
  const effectiveMaxHeight = aspect < 0.75 ? Math.max(maxHeight, 148) : maxHeight
  const scale = Math.min(maxWidth / videoWidth, effectiveMaxHeight / videoHeight, 1)
  return {
    width: Math.max(1, Math.round(videoWidth * scale)),
    height: Math.max(1, Math.round(videoHeight * scale))
  }
}

export interface FastSeekableMedia {
  currentTime: number
  fastSeek?: (time: number) => void
}

/** Prefer keyframe-aligned fastSeek for instant scrubbing, falling back to currentTime seamlessly. */
export function seekVideoFast(video: FastSeekableMedia, targetTime: number): boolean {
  if (!Number.isFinite(targetTime) || targetTime < 0) return false
  if (typeof video.fastSeek === 'function') {
    try {
      video.fastSeek(targetTime)
      return true
    } catch {
      /* fallback to currentTime below */
    }
  }
  try {
    video.currentTime = targetTime
    return false
  } catch {
    return false
  }
}

export interface SeekPreemptQueueOptions {
  /** Minimum delta (in seconds) required to dispatch a follow-up seek from pendingTime. */
  tolerance?: number
  /** Triggered when the queue dispatches an actual seek to the underlying video element. */
  onSeek: (targetTime: number) => void
}

export interface SeekPreemptQueueState {
  isSeeking: boolean
  activeTime: number | null
  pendingTime: number | null
}

/**
 * Single-slot latest-wins seek preemption queue driven strictly by `seeked` events.
 * While `isSeeking === true`, rapid scrub inputs only overwrite `pendingTime` without stacking decoder requests.
 */
export function createSeekPreemptQueue({ tolerance = 0.15, onSeek }: SeekPreemptQueueOptions) {
  let isSeeking = false
  let activeTime: number | null = null
  let pendingTime: number | null = null

  const dispatch = (targetTime: number) => {
    isSeeking = true
    activeTime = targetTime
    pendingTime = null
    onSeek(targetTime)
  }

  return {
    request(targetTime: number) {
      if (!Number.isFinite(targetTime) || targetTime < 0) return
      if (!isSeeking) {
        dispatch(targetTime)
      } else {
        pendingTime = targetTime
      }
    },
    notifySettled(settledTime?: number): boolean {
      const refTime = typeof settledTime === 'number' && Number.isFinite(settledTime) ? settledTime : activeTime
      if (pendingTime !== null) {
        const next = pendingTime
        pendingTime = null
        if (refTime === null || Math.abs(next - refTime) > tolerance) {
          dispatch(next)
          return true
        }
      }
      isSeeking = false
      activeTime = null
      pendingTime = null
      return false
    },
    reset() {
      isSeeking = false
      activeTime = null
      pendingTime = null
    },
    getState(): SeekPreemptQueueState {
      return { isSeeking, activeTime, pendingTime }
    }
  }
}

export interface SeekFrameLruCache<T> {
  get: (key: string) => T | undefined
  set: (key: string, value: T) => void
  has: (key: string) => boolean
  clear: () => void
  readonly size: number
  readonly limit: number
}

export function createSeekFrameCache<T>(limit = SEEK_FRAME_CACHE_LIMIT): SeekFrameLruCache<T> {
  const store = new Map<string, T>()
  const max = Math.max(1, Math.floor(limit))
  return {
    get(key: string) {
      const hit = store.get(key)
      if (hit === undefined) return undefined
      store.delete(key)
      store.set(key, hit)
      return hit
    },
    set(key: string, value: T) {
      if (store.has(key)) store.delete(key)
      store.set(key, value)
      while (store.size > max) {
        const oldest = store.keys().next().value
        if (oldest === undefined) break
        store.delete(oldest)
      }
    },
    has(key: string) {
      return store.has(key)
    },
    clear() {
      store.clear()
    },
    get size() {
      return store.size
    },
    get limit() {
      return max
    }
  }
}

export const sessionSeekFrameCache = createSeekFrameCache<ImageData>(SEEK_FRAME_CACHE_LIMIT)
