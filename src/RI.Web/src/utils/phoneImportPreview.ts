export type AlbumPreviewStatus = 'idle' | 'loading' | 'ready' | 'empty'

export interface AlbumPreviewState {
  status: AlbumPreviewStatus
  urls: string[]
}

export interface ImportProgressMetrics {
  percent: number
  speedBytesPerSec: number
  speedLabel: string
  transferredLabel: string
}

export function sanitizePreviewUrls(raw: unknown, maxCount = 3): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const limit = Math.max(1, Math.min(3, Math.floor(maxCount)))
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    if (!trimmed.startsWith('data:image/') && !trimmed.startsWith('https://') && !trimmed.startsWith('http://')) continue
    out.push(trimmed)
    if (out.length >= limit) break
  }
  return out
}

export function createAlbumPreviewLoader(
  fetcher: (albumPath: string) => Promise<unknown>,
  concurrency = 2
) {
  const maxConcurrent = Math.max(1, Math.min(3, Math.floor(concurrency)))
  const cache = new Map<string, AlbumPreviewState>()
  const inflight = new Map<string, Promise<AlbumPreviewState>>()
  const queue: Array<() => void> = []
  let active = 0
  let disposed = false

  const drain = () => {
    while (!disposed && active < maxConcurrent && queue.length > 0) {
      const next = queue.shift()
      next?.()
    }
  }

  const request = (albumPath: string): Promise<AlbumPreviewState> => {
    if (disposed || !albumPath) {
      return Promise.resolve({ status: 'empty', urls: [] })
    }
    const hit = cache.get(albumPath)
    if (hit) return Promise.resolve(hit)
    const pending = inflight.get(albumPath)
    if (pending) return pending

    const task = new Promise<AlbumPreviewState>(resolve => {
      const run = () => {
        if (disposed) {
          inflight.delete(albumPath)
          resolve({ status: 'empty', urls: [] })
          return
        }
        active++
        Promise.resolve()
          .then(() => fetcher(albumPath))
          .then(result => {
            const urls = sanitizePreviewUrls(result, 3)
            const state: AlbumPreviewState = urls.length > 0
              ? { status: 'ready', urls }
              : { status: 'empty', urls: [] }
            if (!disposed) cache.set(albumPath, state)
            resolve(state)
          })
          .catch(() => {
            const fallback: AlbumPreviewState = { status: 'empty', urls: [] }
            if (!disposed) cache.set(albumPath, fallback)
            resolve(fallback)
          })
          .finally(() => {
            active = Math.max(0, active - 1)
            inflight.delete(albumPath)
            drain()
          })
      }

      queue.push(run)
      drain()
    })

    inflight.set(albumPath, task)
    return task
  }

  return {
    get(albumPath: string): AlbumPreviewState | undefined {
      return cache.get(albumPath)
    },
    request,
    dispose() {
      disposed = true
      queue.length = 0
      inflight.clear()
    }
  }
}

export function formatTransferRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '计算速率…'
  if (bytesPerSec >= 1024 ** 2) return `${(bytesPerSec / 1024 ** 2).toFixed(1)} MB/s`
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`
  return `${Math.round(bytesPerSec)} B/s`
}

export function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${Math.round(bytes)} B`
}

export function computeImportProgress({
  completed,
  total,
  importedBytes = 0,
  totalBytes = 0,
  elapsedMs = 0
}: {
  completed: number
  total: number
  importedBytes?: number
  totalBytes?: number
  elapsedMs?: number
}): ImportProgressMetrics {
  const safeCompleted = Math.max(0, Number.isFinite(completed) ? completed : 0)
  const safeTotal = Math.max(0, Number.isFinite(total) ? total : 0)
  const safeBytes = Math.max(0, Number.isFinite(importedBytes) ? importedBytes : 0)
  const safeTotalBytes = Math.max(0, Number.isFinite(totalBytes) ? totalBytes : 0)

  const countRatio = safeTotal > 0 ? Math.min(1, safeCompleted / safeTotal) : 0
  const byteRatio = safeTotalBytes > 0 && safeBytes > 0 ? Math.min(1, safeBytes / safeTotalBytes) : 0
  const ratio = byteRatio > 0 ? Math.max(countRatio * 0.35 + byteRatio * 0.65, countRatio) : countRatio
  const percent = Math.round(Math.min(100, Math.max(0, ratio * 100)))

  const elapsedSec = elapsedMs > 250 ? elapsedMs / 1000 : 0
  const speedBytesPerSec = elapsedSec > 0 && safeBytes > 0 ? safeBytes / elapsedSec : 0

  return {
    percent,
    speedBytesPerSec,
    speedLabel: formatTransferRate(speedBytesPerSec),
    transferredLabel: safeTotalBytes > 0
      ? `${formatCompactBytes(safeBytes)} / ${formatCompactBytes(safeTotalBytes)}`
      : formatCompactBytes(safeBytes)
  }
}
