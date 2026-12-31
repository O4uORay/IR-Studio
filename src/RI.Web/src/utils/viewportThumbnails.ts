import { onSurfaceChange, surfaceAwake } from './surfaceActivity.ts'
import {
  hasNativeThumbnailHost,
  lookupViewportThumbnail,
  nativeThumbnailRequest,
  setThumbnailLookupBatchRunner
} from './viewportThumbnailCache.ts'
import {
  loadQueuedImage, nextThumbnailSource, rememberVerifiedThumbnail,
  thumbnailAttemptUrl, getVerifiedThumbnail, forgetVerifiedThumbnail
} from './cardImageLoading.ts'

export type ViewportTier = 'visible' | 'overscan'

type Priority = 0 | 1 | 2
type Ticket = { priority: 1 | 2; start: () => void }
const waiting = new Set<Ticket>()
let active = 0
let batching = false
let resumeOverscan: number | undefined

// Keep visible loads and priority upgrades immediate, even during rapid reversals.
export function deferThumbnailOverscan(ms: number) {
  if (ms <= 0) return
  if (resumeOverscan !== undefined) window.clearTimeout(resumeOverscan)
  resumeOverscan = window.setTimeout(() => {
    resumeOverscan = undefined
    requestDrain()
  }, ms)
}

function requestDrain() {
  if (!batching) drain()
}

export function runThumbnailBatch(work: () => void) {
  if (batching) {
    work()
    return
  }
  batching = true
  try {
    work()
  } finally {
    batching = false
    drain()
  }
}

function drain() {
  while (active < 6) {
    let next: Ticket | undefined
    for (const item of waiting) {
      if (item.priority === 2) { next = item; break }
      if (!next && active < 4 && resumeOverscan === undefined) next = item
    }
    if (!next) return
    waiting.delete(next)
    active++
    next.start()
  }
}

export function isViewportThumbnail(source: string): boolean {
  if (!source.startsWith('https://ir-media.local/asset?')) return false
  const size = new URL(source).searchParams.get('thumb')
  return size === '640' || size === '800'
}

export function isHdPreviewUrl(source: string): boolean {
  if (!source.startsWith('https://ir-media.local/asset?')) return false
  const hd = new URL(source).searchParams.get('hd')
  return Boolean(hd && /^\d+$/.test(hd))
}

export function viewportThumbnailIdentity(source: string): string {
  if (!source.startsWith('https://ir-media.local/asset?')) return source
  const url = new URL(source)
  url.searchParams.delete('thumb')
  url.searchParams.delete('hd')
  url.searchParams.delete('tv')
  url.searchParams.delete('len')
  return url.href
}

export function galleryHdPreviewUrl(source: string, hdEdge: number, sourceBytes?: number): string {
  if (!hdEdge || !source.startsWith('https://ir-media.local/asset?')) return source
  const url = new URL(source)
  url.searchParams.delete('thumb')
  url.searchParams.delete('cached')
  url.searchParams.delete('retry')
  url.searchParams.delete('tv')
  url.searchParams.delete('rid')
  url.searchParams.delete('priority')
  url.searchParams.set('hd', String(Math.round(hdEdge)))
  if (sourceBytes && sourceBytes > 0) url.searchParams.set('len', String(sourceBytes))
  return url.href
}

export function thumbnailTier(cssEdge: number, dpr: number): 0 | 640 | 800 {
  return !cssEdge ? 0 : cssEdge * (dpr || 1) > 640 ? 800 : 640
}

export function viewportThumbnailUrl(source: string, cssEdge: number, dpr: number, sourceBytes?: number): string {
  return thumbnailUrlForTier(source, thumbnailTier(cssEdge, dpr), sourceBytes)
}

export function thumbnailUrlForTier(source: string, edge: ReturnType<typeof thumbnailTier>, sourceBytes?: number): string {
  if (!edge || !source.startsWith('https://ir-media.local/')) return source
  const url = new URL(source)
  url.searchParams.set('thumb', String(edge))
  url.searchParams.delete('hd')
  url.searchParams.delete('cached')
  url.searchParams.set('tv', '2')
  if (sourceBytes && sourceBytes > 0) url.searchParams.set('len', String(sourceBytes))
  return url.href
}

export function scheduleThumbnail(priority: 1 | 2, start: (release: () => void) => void) {
  let running = false
  const entry = { priority, start: () => { running = true; start(release) } }
  function release() {
    waiting.delete(entry)
    if (running) { running = false; active-- }
    requestDrain()
  }
  waiting.add(entry)
  requestDrain()
  return { cancel: release, setPriority(value: 1 | 2) { entry.priority = value; requestDrain() } }
}

export const THUMBNAIL_PREFETCH_SCREENS = 1.5
export const THUMBNAIL_OBSERVER_MARGIN_PX = 600

export function thumbnailViewportPriority(top: number, bottom: number, viewportTop: number,
  height: number, direction: -1 | 0 | 1): Priority {
  if (height <= 0 || bottom <= top) return 0
  const viewportBottom = viewportTop + height
  if (bottom > viewportTop && top < viewportBottom) return 2
  const ahead = height * THUMBNAIL_PREFETCH_SCREENS
  if (direction <= 0 && bottom > viewportTop - ahead && top < viewportTop) return 1
  if (direction >= 0 && top < viewportBottom + ahead && bottom > viewportBottom) return 1
  return 0
}

type Update = (priority: Priority) => void
type WatchEntry = {
  element: Element
  update: Update
  tier?: ViewportTier
  observed: boolean
  visibleHit: boolean
  prefetchHit: boolean
}
type Viewport = {
  watches: Map<Element, WatchEntry>
  observe: (entry: WatchEntry) => void
  unobserve: (entry: WatchEntry) => void
  setTier: (entry: WatchEntry, tier?: ViewportTier) => void
  schedule: () => void
  reconcile: (recheckGeometry: boolean) => void
  dispose: () => void
}
const viewports = new WeakMap<Element, Viewport>()
const activeViewports = new Set<Viewport>()

function resolveEntryPriority(entry: WatchEntry): Priority {
  if (entry.observed) return entry.visibleHit ? 2 : entry.prefetchHit ? 1 : 0
  if (entry.tier === 'visible') return 2
  if (entry.tier === 'overscan') return 1
  return 0
}

function reconcileActiveViewports(recheckGeometry: boolean) {
  if (!activeViewports.size) return
  runThumbnailBatch(() => {
    for (const viewport of activeViewports) viewport.reconcile(recheckGeometry)
  })
}

// Suspend queued and in-flight viewport work only. Already decoded images are
// unobserved and stay mounted so restoration does not require a gallery reload.
onSurfaceChange(() => {
  if (surfaceAwake()) {
    reconcileActiveViewports(true)
    return
  }
  if (resumeOverscan !== undefined) {
    window.clearTimeout(resumeOverscan)
    resumeOverscan = undefined
  }
  runThumbnailBatch(() => {
    for (const viewport of activeViewports) for (const entry of viewport.watches.values()) entry.update(0)
  })
})

setThumbnailLookupBatchRunner(work => {
  runThumbnailBatch(() => {
    work()
    reconcileActiveViewports(false)
  })
})

export function scheduleThumbnailViewportScan(root: Element | null) {
  if (root) viewports.get(root)?.schedule()
}

function createViewport(root: HTMLElement): Viewport {
  const watches = new Map<Element, WatchEntry>()
  const useObserver = typeof IntersectionObserver === 'function'

  if (useObserver) {
    const dirty = new Set<WatchEntry>()
    let flushScheduled = false
    let visibleObserver: IntersectionObserver | null = null
    let prefetchObserver: IntersectionObserver | null = null
    let disposed = false

    const applyBatch = (entries: Iterable<WatchEntry>) => {
      const buckets: WatchEntry[][] = [[], [], []]
      for (const entry of entries) {
        if (!watches.has(entry.element)) continue
        buckets[resolveEntryPriority(entry)].push(entry)
      }
      runThumbnailBatch(() => {
        for (const priority of [0, 2, 1] as const) {
          for (const entry of buckets[priority]) entry.update(priority)
        }
      })
    }

    const flush = () => {
      flushScheduled = false
      if (disposed || !dirty.size) return
      const items = [...dirty]
      dirty.clear()
      applyBatch(items)
    }

    const scheduleFlush = () => {
      if (flushScheduled || disposed) return
      flushScheduled = true
      queueMicrotask(flush)
    }

    const ingest = (entries: IntersectionObserverEntry[], kind: 'visible' | 'prefetch') => {
      if (disposed) return
      for (const ioEntry of entries) {
        const entry = watches.get(ioEntry.target)
        if (!entry) continue
        entry.observed = true
        const rect = ioEntry.boundingClientRect
        const bounds = ioEntry.rootBounds
        const nonEmpty = rect.bottom > rect.top && rect.right > rect.left
        if (kind === 'visible') {
          entry.visibleHit = ioEntry.isIntersecting
          if (ioEntry.isIntersecting) {
            entry.prefetchHit = true
          } else if (bounds && nonEmpty) {
            entry.prefetchHit = rect.right > bounds.left && rect.left < bounds.right &&
              rect.bottom > bounds.top - THUMBNAIL_OBSERVER_MARGIN_PX &&
              rect.top < bounds.bottom + THUMBNAIL_OBSERVER_MARGIN_PX
          } else if (!nonEmpty) {
            entry.prefetchHit = false
          }
        } else {
          entry.prefetchHit = ioEntry.isIntersecting
          if (!ioEntry.isIntersecting) {
            entry.visibleHit = false
          } else if (bounds && nonEmpty) {
            const innerTop = bounds.top + THUMBNAIL_OBSERVER_MARGIN_PX
            const innerBottom = bounds.bottom - THUMBNAIL_OBSERVER_MARGIN_PX
            if (innerBottom > innerTop) {
              entry.visibleHit = rect.right > bounds.left && rect.left < bounds.right &&
                rect.bottom > innerTop && rect.top < innerBottom
            }
          }
        }
        dirty.add(entry)
      }
      if (dirty.size) scheduleFlush()
    }

    const reconcile = (recheckGeometry: boolean) => {
      if (disposed || !watches.size) return
      if (recheckGeometry) {
        const viewHeight = root.clientHeight
        const viewWidth = root.clientWidth
        const scrollTop = root.scrollTop
        let viewportRect: DOMRect | null = null
        let viewTop = 0
        let viewLeft = 0
        let viewBottom = 0
        let viewRight = 0
        if (viewWidth > 0 && viewHeight > 0) {
          for (const entry of watches.values()) {
            // Fast path: read precomputed Bento memory coordinates on the card ancestor (zero getBoundingClientRect!)
            const card = typeof entry.element.closest === 'function'
              ? entry.element.closest<HTMLElement>('[data-box-y]')
              : null
            if (card) {
              const boxY = Number(card.dataset.boxY)
              const boxH = Number(card.dataset.boxH)
              if (Number.isFinite(boxY) && Number.isFinite(boxH) && boxH > 0) {
                const boxBottom = boxY + boxH
                entry.observed = true
                entry.visibleHit = boxBottom > scrollTop && boxY < scrollTop + viewHeight
                entry.prefetchHit =
                  boxBottom > scrollTop - THUMBNAIL_OBSERVER_MARGIN_PX &&
                  boxY < scrollTop + viewHeight + THUMBNAIL_OBSERVER_MARGIN_PX
                continue
              }
            }
            // Fallback path for non-masonry surfaces (3D wall, list, synthetic test DOM)
            if (typeof root.getBoundingClientRect !== 'function') continue
            if (!viewportRect) {
              viewportRect = root.getBoundingClientRect()
              viewTop = viewportRect.top + (root.clientTop || 0)
              viewLeft = viewportRect.left + (root.clientLeft || 0)
              viewBottom = viewTop + viewHeight
              viewRight = viewLeft + viewWidth
            }
            const rect = entry.element.getBoundingClientRect()
            const nonEmpty = rect.bottom > rect.top && rect.right > rect.left
            if (!nonEmpty && !entry.observed) continue
            const horiz = nonEmpty && rect.right > viewLeft && rect.left < viewRight
            entry.observed = true
            entry.visibleHit = horiz && rect.bottom > viewTop && rect.top < viewBottom
            entry.prefetchHit = horiz &&
              rect.bottom > viewTop - THUMBNAIL_OBSERVER_MARGIN_PX &&
              rect.top < viewBottom + THUMBNAIL_OBSERVER_MARGIN_PX
          }
        }
      }
      dirty.clear()
      applyBatch(watches.values())
    }

    let observerReady = false
    try {
      visibleObserver = new IntersectionObserver(entries => ingest(entries, 'visible'), {
        root,
        rootMargin: '0px',
        threshold: 0
      })
      prefetchObserver = new IntersectionObserver(entries => ingest(entries, 'prefetch'), {
        root,
        rootMargin: `${THUMBNAIL_OBSERVER_MARGIN_PX}px 0px`,
        threshold: 0
      })
      observerReady = true
    } catch {
      visibleObserver?.disconnect()
      prefetchObserver?.disconnect()
      visibleObserver = null
      prefetchObserver = null
    }

    if (observerReady && visibleObserver && prefetchObserver) {
      let reconcileQueued = false
      const schedule = () => {
        if (reconcileQueued || disposed) return
        reconcileQueued = true
        queueMicrotask(() => {
          reconcileQueued = false
          reconcile(true)
        })
      }

      const group: Viewport = {
        watches,
        observe(entry) {
          watches.set(entry.element, entry)
          visibleObserver!.observe(entry.element)
          prefetchObserver!.observe(entry.element)
          if (entry.tier) {
            dirty.add(entry)
            scheduleFlush()
          }
        },
        unobserve(entry) {
          dirty.delete(entry)
          visibleObserver!.unobserve(entry.element)
          prefetchObserver!.unobserve(entry.element)
        },
        setTier(entry, tier) {
          if (entry.tier === tier) return
          entry.tier = tier
          if (!entry.observed) {
            dirty.add(entry)
            scheduleFlush()
          }
        },
        schedule,
        reconcile,
        dispose() {
          disposed = true
          dirty.clear()
          visibleObserver?.disconnect()
          prefetchObserver?.disconnect()
          activeViewports.delete(group)
          viewports.delete(root)
        }
      }
      activeViewports.add(group)
      viewports.set(root, group)
      return group
    }
  }

  // Fallback path for environments without IntersectionObserver (e.g., headless Node unit tests).
  let frame: number | undefined
  let lastTop = root.scrollTop
  let direction: -1 | 0 | 1 = 0
  const scanNow = () => {
    const scrollTop = root.scrollTop
    if (scrollTop !== lastTop) direction = scrollTop > lastTop ? 1 : -1
    lastTop = scrollTop
    const viewport = root.getBoundingClientRect()
    const top = viewport.top + (root.clientTop || 0)
    const left = viewport.left + (root.clientLeft || 0)
    const { clientWidth, clientHeight } = root
    const updates: Update[][] = [[], [], []]
    // Read all geometry before scheduling any browser requests.
    for (const [element, entry] of watches) {
      const rect = element.getBoundingClientRect()
      const priority = rect.right > left && rect.left < left + clientWidth
        ? thumbnailViewportPriority(rect.top, rect.bottom, top, clientHeight, direction) : 0
      entry.observed = true
      entry.visibleHit = priority === 2
      entry.prefetchHit = priority >= 1
      updates[priority].push(entry.update)
    }
    runThumbnailBatch(() => {
      for (const priority of [0, 2, 1] as const) {
        for (const onPriority of updates[priority]) onPriority(priority)
      }
    })
  }
  const schedule = () => {
    if (frame !== undefined) return
    frame = window.requestAnimationFrame(() => {
      frame = undefined
      scanNow()
    })
  }
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  resize?.observe(root)
  root.addEventListener('scroll', schedule, { passive: true })
  const group: Viewport = {
    watches,
    observe(entry) {
      watches.set(entry.element, entry)
      schedule()
    },
    unobserve() {},
    setTier(entry, tier) {
      if (entry.tier === tier) return
      entry.tier = tier
      schedule()
    },
    schedule,
    reconcile(recheckGeometry) {
      if (recheckGeometry) {
        scanNow()
        return
      }
      const buckets: WatchEntry[][] = [[], [], []]
      for (const entry of watches.values()) buckets[resolveEntryPriority(entry)].push(entry)
      runThumbnailBatch(() => {
        for (const priority of [0, 2, 1] as const) {
          for (const entry of buckets[priority]) entry.update(priority)
        }
      })
    },
    dispose() {
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      resize?.disconnect()
      root.removeEventListener('scroll', schedule)
      activeViewports.delete(group)
      viewports.delete(root)
    }
  }
  activeViewports.add(group)
  viewports.set(root, group)
  return group
}

function watchViewport(target: Element, update: Update, initialTier?: ViewportTier) {
  const root = target.closest<HTMLElement>('.cs-canvas-scroll, .cs-wall-root')
  if (!root) {
    update(2)
    return { dispose() {}, setTier() {} }
  }
  const viewport = viewports.get(root) ?? createViewport(root)
  const entry: WatchEntry = {
    element: target,
    update: level => update(surfaceAwake() ? level : 0),
    tier: initialTier,
    observed: false,
    visibleHit: false,
    prefetchHit: false
  }
  viewport.observe(entry)
  return {
    dispose() {
      viewport.unobserve(entry)
      if (viewport.watches.delete(target) && !viewport.watches.size) viewport.dispose()
    },
    setTier(tier?: ViewportTier) {
      viewport.setTier(entry, tier)
    }
  }
}

export type ViewportThumbnailHandle = ((keepImage?: boolean) => void) & {
  setTier: (tier?: ViewportTier) => void
}

export function loadViewportThumbnail(
  element: HTMLImageElement,
  source: string,
  show: (url: string) => void,
  requireDecode = false,
  unavailable?: () => void,
  initialTier?: ViewportTier
): ViewportThumbnailHandle {
  let priority: Priority = 0
  let settled = false
  let attempt = 0
  let waitingJob: ReturnType<typeof scheduleThumbnail> | undefined
  let abortImage: (() => void) | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let unwatch: (() => void) | undefined
  let lookup: object | undefined
  let hostRequest: ReturnType<typeof nativeThumbnailRequest> | undefined
  const native = isViewportThumbnail(source) && hasNativeThumbnailHost()

  const begin = () => {
    if (!priority || settled || waitingJob || abortImage || lookup || retry !== undefined) return
    if (native && attempt === 0) {
      const ticket = {}
      lookup = ticket
      lookupViewportThumbnail(source, hit => {
        if (lookup !== ticket) return
        lookup = undefined
        if (priority) startAttempt(priority, hit)
      })
    } else {
      startAttempt(priority, native ? undefined : getVerifiedThumbnail(source))
    }
  }

  const startAttempt = (level: 1 | 2, cached?: string) => {
    const url = cached ?? thumbnailAttemptUrl(source, attempt)
    const start = (release?: () => void) => {
      const tracked = native && !cached && priority ? nativeThumbnailRequest(url, priority) : undefined
      hostRequest = tracked
      abortImage = loadQueuedImage(element, tracked?.url ?? url, success => {
        if (!success) tracked?.signal(0)
        hostRequest = undefined
        waitingJob = undefined
        abortImage = undefined
        release?.()
        if (success) {
          settled = true
          unwatch?.()
          rememberVerifiedThumbnail(source, url)
          show(url)
        } else {
          if (cached) forgetVerifiedThumbnail(source, cached)
          const next = nextThumbnailSource(attempt)
          if (next.kind === 'retry') {
            // A stale browser hit must retry the canonical cache URL before forcing a decode.
            if (!cached) attempt++
            retry = setTimeout(() => {
              retry = undefined
              if (cached && native && priority) startAttempt(priority)
              else begin()
            }, next.delay)
          } else {
            settled = true
            unwatch?.()
            unavailable?.()
          }
        }
      }, undefined, requireDecode)
    }
    if (cached && level === 2) start()
    else waitingJob = scheduleThumbnail(level, start)
  }

  const watch = watchViewport(element, next => {
    const changed = priority !== next
    priority = next
    if (changed) element.fetchPriority = priority === 2 ? 'high' : 'low'
    if (!priority) {
      if (changed) {
        cancel()
        if (!settled) attempt = 0
      }
    } else {
      waitingJob?.setPriority(priority)
      hostRequest?.signal(priority)
      begin()
    }
  }, initialTier)
  unwatch = watch.dispose

  function cancel() {
    if (retry !== undefined) clearTimeout(retry)
    retry = undefined
    lookup = undefined
    hostRequest?.signal(0)
    hostRequest = undefined
    abortImage?.()
    abortImage = undefined
    waitingJob?.cancel()
    waitingJob = undefined
  }
  const stop = ((keepImage = false) => {
    unwatch?.()
    cancel()
    if (!keepImage) element.removeAttribute('src')
  }) as ViewportThumbnailHandle
  stop.setTier = tier => watch.setTier(tier)
  return stop
}
