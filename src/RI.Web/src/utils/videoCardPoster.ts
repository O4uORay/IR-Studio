import { invoke } from '../bridge.ts'

type DecodePoster = (source: string, finish: (poster?: string) => void) => () => void
type PosterTicket = { source: string; show: (poster: string) => void; stop?: () => void }

export function createVideoPosterQueue(decode: DecodePoster, limit = 2) {
  const waiting = new Set<PosterTicket>()
  const running = new Set<PosterTicket>()
  const cache = new Map<string, string>()
  function drain() {
    while (running.size < limit && waiting.size) {
      const ticket = waiting.values().next().value!
      waiting.delete(ticket)
      running.add(ticket)
      ticket.stop = decode(ticket.source, poster => {
        if (!running.delete(ticket)) return
        if (poster) {
          cache.delete(ticket.source)
          cache.set(ticket.source, poster)
          if (cache.size > 96) cache.delete(cache.keys().next().value!)
          ticket.show(poster)
        }
        drain()
      })
    }
  }
  return {
    request(source: string, show: (poster: string) => void) {
      const hit = cache.get(source)
      if (hit) { show(hit); return () => {} }
      const ticket: PosterTicket = { source, show }
      waiting.add(ticket)
      drain()
      return () => {
        waiting.delete(ticket)
        if (running.delete(ticket)) ticket.stop?.()
        drain()
      }
    }
  }
}

function decodePoster(source: string, finish: (poster?: string) => void) {
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous'
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  let stopped = false
  const timeout = window.setTimeout(() => done(), 5500)
  function cancel() {
    if (stopped) return
    stopped = true
    window.clearTimeout(timeout)
    video.onloadedmetadata = video.onseeked = video.onloadeddata = video.onerror = null
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  function done(poster?: string) {
    if (stopped) return
    cancel()
    finish(poster)
  }
  function capture() {
    if (stopped || video.seeking || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
    try {
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight))
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) { done(); return }
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      done(canvas.toDataURL('image/jpeg', .76))
    } catch { done() }
  }
  video.onloadedmetadata = () => {
    const target = Number.isFinite(video.duration) ? Math.min(.5, Math.max(0, video.duration - .05)) : 0
    if (target && video.seekable.length && video.seekable.start(0) <= target && video.seekable.end(0) >= target) {
      try { video.currentTime = target } catch { /* The first decoded frame is still a valid poster. */ }
    }
    capture()
  }
  video.onseeked = video.onloadeddata = capture
  video.onerror = () => done()
  video.src = source
  return cancel
}

export const videoCardPosters = createVideoPosterQueue(decodePoster, 1)

const writes = new Map<string, Promise<string | null>>()

export function persistVideoPoster(assetId: number, thumbnail: string, poster: string) {
  if (!globalThis.window?.chrome?.webview || !thumbnail.startsWith('https://ir-media.local/asset?') ||
      !poster.startsWith('data:image/jpeg;base64,')) return
  const query = new URL(thumbnail).searchParams
  const revision = query.get('v')
  const size = Number(query.get('thumb'))
  if (!revision || (size !== 640 && size !== 800)) return
  const key = assetId + ':' + revision
  let request = writes.get(key)
  if (!request) {
    if (writes.size >= 32) return
    request = invoke<string | null>('saveVideoPoster', { assetId, revision, size, jpeg: poster.slice(23) })
      .catch(() => null).finally(() => writes.delete(key))
    writes.set(key, request)
  }
  return request
}
