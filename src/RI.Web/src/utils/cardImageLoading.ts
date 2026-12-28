export function loadQueuedImage(image: HTMLImageElement, src: string, onFinish: (loaded: boolean) => void,
  timeoutMs = 12_000, requireDecode = false) {
  let pending = true
  const stop = (result?: boolean) => {
    if (!pending) return
    pending = false
    clearTimeout(timeout)
    image.onload = null
    image.onerror = null
    if (result !== true) image.removeAttribute('src')
    if (result !== undefined) onFinish(result)
  }
  const timeout = setTimeout(() => stop(false), timeoutMs)
  image.onload = async () => {
    try { await image.decode?.() }
    catch {
      if (requireDecode) { stop(false); return }
      // A first frame can still be displayable when Chromium rejects decode().
    }
    stop(image.complete && image.naturalWidth > 0)
  }
  image.onerror = () => stop(false)
  image.decoding = 'async'
  image.src = src
  return () => stop()
}

// The request URL includes the source path, requested size and the indexed file revision.
// Keep only proven URLs, without retaining decoded images or failed responses.
const verifiedThumbnailUrls = new Map<string, string>()
const VERIFIED_THUMBNAIL_LIMIT = 4096

export function getVerifiedThumbnail(src: string): string | undefined {
  return verifiedThumbnailUrls.get(src)
}

export function rememberVerifiedThumbnail(src: string, resolved: string): void {
  if (!src.startsWith('https://ir-media.local/') || !resolved.startsWith('https://ir-media.local/')) return
  verifiedThumbnailUrls.delete(src)
  verifiedThumbnailUrls.set(src, resolved)
  if (verifiedThumbnailUrls.size > VERIFIED_THUMBNAIL_LIMIT) {
    const oldest = verifiedThumbnailUrls.keys().next().value
    if (oldest !== undefined) verifiedThumbnailUrls.delete(oldest)
  }
}

export function forgetVerifiedThumbnail(src: string, resolved: string): void {
  if (verifiedThumbnailUrls.get(src) === resolved) verifiedThumbnailUrls.delete(src)
}

const RETRY_DELAYS = [140, 360]

export function thumbnailRetryDelay(attempt: number): number | undefined {
  return RETRY_DELAYS[attempt]
}

export function nextThumbnailSource(attempt: number) {
  const delay = thumbnailRetryDelay(attempt)
  if (delay !== undefined) return { kind: 'retry' as const, delay }
  return { kind: 'failure' as const }
}

export function thumbnailAttemptUrl(src: string, attempt: number): string {
  if (attempt === 0 || !src.startsWith('https://ir-media.local/')) return src
  const url = new URL(src)
  url.searchParams.delete('cached')
  url.searchParams.set('retry', String(attempt))
  return url.href
}
