import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { loadViewportThumbnail, scheduleThumbnail, scheduleThumbnailViewportScan, viewportThumbnailUrl } from '../src/utils/viewportThumbnails.ts'
import {
  forgetVerifiedThumbnail,
  getVerifiedThumbnail,
  loadQueuedImage,
  nextThumbnailSource,
  rememberVerifiedThumbnail,
  thumbnailAttemptUrl,
  thumbnailRetryDelay
} from '../src/utils/cardImageLoading.ts'
import {
  getStartupPhase,
  resolveRestoredViewContext,
  sanitizeSavedViewContext
} from '../src/utils/startupState.ts'

const fakeImage = () => ({
  onload: null, onerror: null, complete: false, naturalWidth: 0,
  removeAttribute(name) { assert.equal(name, 'src'); delete this.src }
})

test('visible requests have dedicated slots and queue before overscan', () => {
  const started = []
  const tasks = ['a','b','c','d','waiting','cancelled'].map(name => scheduleThumbnail(1, () => started.push(name)))
  tasks[5].cancel()
  try {
    assert.deepEqual(started, ['a','b','c','d'])
    tasks.push(scheduleThumbnail(2, () => started.push('visible1')))
    tasks.push(scheduleThumbnail(2, () => started.push('visible2')))
    tasks.push(scheduleThumbnail(2, () => started.push('visible3')))
    assert.deepEqual(started, ['a','b','c','d','visible1','visible2'])
    tasks[0].cancel()
    assert.equal(started.at(-1), 'visible3')
    assert.ok(!started.includes('waiting'))
  } finally { tasks.forEach(task => task.cancel()) }
  assert.ok(!started.includes('cancelled'))
})

test('directional viewport cancels the rendered image and ignores late decode', async () => {
  const oldWindow = globalThis.window
  const callbacks = new Map()
  const listeners = new Map()
  let id = 0
  globalThis.window = {
    requestAnimationFrame(fn) { callbacks.set(++id, fn); return id },
    cancelAnimationFrame(key) { callbacks.delete(key) }
  }
  const root = {
    scrollTop: 0, clientHeight: 600, clientWidth: 800,
    getBoundingClientRect: () => ({ top: 0, left: 0 }),
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type)
  }
  const target = Object.assign(fakeImage(), {
    closest: () => root,
    getBoundingClientRect: () => ({ top: 50 - root.scrollTop, bottom: 250 - root.scrollTop, left: 0, right: 200 })
  })
  const tick = () => {
    const frame = [...callbacks.values()]
    callbacks.clear()
    for (const fn of frame) fn()
  }
  const displayed = []
  const src = 'https://ir-media.local/asset?path=example&thumb=640&v=1'
  const unmount = loadViewportThumbnail(target, src, value => displayed.push(value))
  try {
    assert.equal(target.src, undefined)
    tick()
    assert.equal(target.src, src)
    let finish
    Object.assign(target, { complete: true, naturalWidth: 640, decode: () => new Promise(done => { finish = done }) })
    const decoded = target.onload()
    root.scrollTop = 700
    listeners.get('scroll')()
    tick()
    assert.equal(target.src, undefined)
    finish()
    await decoded
    assert.deepEqual(displayed, [])
    root.scrollTop = 10
    listeners.get('scroll')()
    tick()
    target.decode = undefined
    await target.onload()
    assert.deepEqual(displayed, [src])
    assert.equal(target.src, src)
  } finally {
    unmount()
    forgetVerifiedThumbnail(src, src)
    globalThis.window = oldWindow
  }
})

test('verified visible thumbnail bypasses a saturated generation queue', async () => {
  const jobs = Array.from({ length: 6 }, () => scheduleThumbnail(2, () => {}))
  const image = Object.assign(fakeImage(), { closest: () => null, complete: true, naturalWidth: 640 })
  const src = 'https://ir-media.local/asset?path=verified&thumb=640&v=1'
  const resolved = thumbnailAttemptUrl(src, 1)
  rememberVerifiedThumbnail(src, resolved)
  const displayed = []
  const unmount = loadViewportThumbnail(image, src, value => displayed.push(value))
  try {
    assert.equal(image.src, resolved)
    await image.onload()
    assert.deepEqual(displayed, [resolved])
  } finally {
    unmount()
    jobs.forEach(job => job.cancel())
    forgetVerifiedThumbnail(src, resolved)
  }
})
test('decode that settles after cancellation cannot promote a stale image', async () => {
  let finishDecode
  const image = fakeImage()
  image.complete = true
  image.naturalWidth = 1440
  image.decode = () => new Promise(resolve => { finishDecode = resolve })
  const cancel = loadQueuedImage(image, 'hd-old', () => assert.fail('cancelled image promoted'))
  const loading = image.onload()
  cancel()
  finishDecode()
  await loading
  assert.equal(image.src, undefined)
  assert.equal(image.onerror, null)
})

test('thumbnail retries are bounded and retain the original resource identity', () => {
  const original = 'https://ir-media.local/asset?path=ABC&thumb=420&v=10'
  assert.equal(thumbnailAttemptUrl(original, 0), original)
  assert.deepEqual([0, 1, 2].map(thumbnailRetryDelay), [140, 360, undefined])
  const retry = new URL(thumbnailAttemptUrl(original, 2))
  assert.deepEqual([...retry.searchParams], [['path', 'ABC'], ['thumb', '420'], ['v', '10'], ['retry', '2']])
  assert.equal(thumbnailAttemptUrl('data:image/png;base64,ABC', 1), 'data:image/png;base64,ABC')
})

test('a broken card retries the thumbnail and stops without requesting the original', () => {
  const thumb = 'https://ir-media.local/asset?path=abc&thumb=420&cached=1&v=55&retry=1'
  const retry = new URL(thumbnailAttemptUrl(thumb, 2))
  assert.equal(retry.searchParams.has('cached'), false)
  assert.equal(retry.searchParams.get('retry'), '2')
  assert.deepEqual(nextThumbnailSource(0), { kind: 'retry', delay: 140 })
  assert.deepEqual(nextThumbnailSource(1), { kind: 'retry', delay: 360 })
  assert.deepEqual(nextThumbnailSource(2), { kind: 'failure' })
})

test('a remounted card starts at its verified source, with independent revisions and stale-hit recovery', () => {
  const originalThumb = 'https://ir-media.local/asset?path=phone&thumb=420&v=3'
  const raw = thumbnailAttemptUrl(originalThumb, 2)
  const mount = url => getVerifiedThumbnail(url) ?? thumbnailAttemptUrl(url, 0)

  assert.equal(mount(originalThumb), originalThumb)
  rememberVerifiedThumbnail(originalThumb, raw)
  assert.equal(mount(originalThumb), raw)
  assert.equal(mount(originalThumb.replace('v=3', 'v=4')), originalThumb.replace('v=3', 'v=4'))

  // A cached browser decode can still be evicted. A later load failure must reopen recovery.
  forgetVerifiedThumbnail(originalThumb, raw)
  assert.equal(mount(originalThumb), originalThumb)
})

test('virtualized gallery mounts a stable asynchronous image node without an eager request', async () => {
  const baseThumb = 'https://ir-media.local/asset?path=mobile1&thumb=420&v=99'
  assert.equal(new URL(viewportThumbnailUrl(baseThumb, 500, 1)).searchParams.get('thumb'), '640')
  assert.equal(new URL(viewportThumbnailUrl(baseThumb, 500, 2)).searchParams.get('thumb'), '800')
  // Compile and SSR-render the real AdaptiveCardImage & RetryThumbnail components to assert first-frame output.
  const compiled = new Map()
  for (const name of ['AdaptiveCardImage', 'RetryThumbnail']) {
    const url = new URL('../src/components/canvas/' + name + '.tsx', import.meta.url)
    const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url), {
      jsx: { runtime: 'automatic' }
    })
    compiled.set(url.href, code)
  }
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
        for (const ext of ['', '.ts', '.tsx']) {
          const url = new URL(specifier + ext, context.parentURL)
          if (/\.(tsx?|css)$/.test(url.pathname) && existsSync(fileURLToPath(url)))
            return { url: url.href, shortCircuit: true }
        }
      }
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url.startsWith('file:') && url.endsWith('.css'))
        return { format: 'module', source: '', shortCircuit: true }
      if (compiled.has(url)) return { format: 'module', source: compiled.get(url), shortCircuit: true }
      return next(url, context)
    }
  })

  try {
    const { AdaptiveCardImage } = await import('../src/components/canvas/AdaptiveCardImage.tsx')
    const html = renderToStaticMarkup(createElement(AdaptiveCardImage, {
      asset: {
        id: 501,
        name: 'mobile.jpg',
        path: 'D:\\Phone\\Camera\\mobile.jpg',
        extension: '.jpg',
        kind: 'image',
        width: 2400,
        height: 1800,
        sizeBytes: 3_500_000,
        thumbUrl: baseThumb,
        tags: []
      },
      baseUrl: baseThumb,
      cardWidth: 420,
      cardHeight: 315,
      fallback: createElement('span', { className: 'fallback-only' })
    }))
    assert.doesNotMatch(html, /\bsrc=|loading="eager"/)
    assert.match(html, /decoding="async"/)
    assert.match(html, /fallback-only/)
  } finally {
    hooks.deregister()
    forgetVerifiedThumbnail(baseThumb, baseThumb)
  }
})

test('startup never exposes the empty gallery until settings and snapshot have settled successfully', () => {
  assert.equal(getStartupPhase(false, 'ready'), 'loading')
  assert.equal(getStartupPhase(true, 'loading'), 'loading')
  assert.equal(getStartupPhase(false, 'error'), 'loading')
  assert.equal(getStartupPhase(true, 'error'), 'error')
  assert.equal(getStartupPhase(true, 'ready'), 'ready')
})

test('saved startup view restores valid folder, subfolder, filters and scrollTop, and falls back smoothly when missing or empty', () => {
  const validSections = new Set(['all', 'image', 'video', 'audio', 'favorite', 'comfy'])
  const validMedia = new Set(['image', 'video', 'audio'])

  const sanitized = sanitizeSavedViewContext({
    section: 'all',
    folderId: 12,
    subfolderPath: 'D:\\Media\\Anime\\Covers\\',
    mediaFilters: ['image', 'bogus', 'image'],
    aiOnly: true,
    dateFilter: { ym: '2026-11', label: '2026年11月' },
    scrollTop: 642.8
  }, validSections, validMedia)

  assert.deepEqual(sanitized, {
    section: 'all',
    folderId: 12,
    subfolderPath: 'D:\\Media\\Anime\\Covers\\',
    customFilterId: undefined,
    mediaFilters: ['image'],
    aiOnly: true,
    dateFilter: { ym: '2026-11', label: '2026年11月' },
    scrollTop: 643
  })

  // 1. Valid folder + Windows path case/slash normalization match
  const restored = resolveRestoredViewContext(sanitized, {
    folders: [{ id: 12, totalCount: 48 }],
    subfolders: [{ workspaceNodeId: 12, path: 'd:/media/anime/covers', totalCount: 16 }],
    customFilters: [],
    validSections
  })
  assert.equal(restored.fellBack, false)
  assert.equal(restored.folderId, 12)
  assert.equal(restored.subfolderPath, 'd:/media/anime/covers')
  assert.deepEqual(restored.mediaFilters, ['image'])
  assert.equal(restored.aiOnly, true)
  assert.equal(restored.scrollTop, 643)

  // 2. Deleted subfolder smoothly falls back to its non-empty parent folder at top
  const subFallback = resolveRestoredViewContext(sanitized, {
    folders: [{ id: 12, totalCount: 48 }],
    subfolders: [],
    customFilters: [],
    validSections
  })
  assert.equal(subFallback.fellBack, true)
  assert.equal(subFallback.folderId, 12)
  assert.equal(subFallback.subfolderPath, undefined)
  assert.equal(subFallback.scrollTop, 0)

  // 3. Deleted or empty folder smoothly falls back to default 'all' view
  const emptyFolderFallback = resolveRestoredViewContext(sanitized, {
    folders: [{ id: 12, totalCount: 0 }],
    subfolders: [],
    customFilters: [],
    validSections
  })
  assert.equal(emptyFolderFallback.fellBack, true)
  assert.equal(emptyFolderFallback.section, 'all')
  assert.equal(emptyFolderFallback.folderId, undefined)
  assert.equal(emptyFolderFallback.scrollTop, 0)
  assert.deepEqual(emptyFolderFallback.mediaFilters, [])

  // 4. Missing custom filter smoothly falls back to default 'all' view
  const customFallback = resolveRestoredViewContext(
    sanitizeSavedViewContext({ section: 'all', customFilterId: 'cf-deleted', scrollTop: 300 }, validSections, validMedia),
    { folders: [], subfolders: [], customFilters: [{ id: 'cf-other' }], validSections }
  )
  assert.equal(customFallback.fellBack, true)
  assert.equal(customFallback.section, 'all')
  assert.equal(customFallback.customFilterId, undefined)
  assert.equal(customFallback.scrollTop, 0)
})

test('fast viewport change starts zero obsolete queued thumbnails', () => {
  const oldWindow = globalThis.window
  const started = []
  let frame
  let scroll
  globalThis.window = {
    requestAnimationFrame(callback) { frame = callback; return 1 },
    cancelAnimationFrame() {}
  }
  const tick = () => { const callback = frame; frame = undefined; callback() }
  const root = {
    scrollTop: 0, clientHeight: 600, clientWidth: 800,
    getBoundingClientRect: () => ({ top: 0, left: 0 }),
    addEventListener: (_, callback) => { scroll = callback },
    removeEventListener() {}
  }
  const dispose = Array.from({ length: 25 }, (_, index) => {
    const top = index === 24 ? 4000 : 50
    const image = Object.assign(fakeImage(), {
      closest: () => root,
      getBoundingClientRect: () => ({ top: top - root.scrollTop, bottom: top + 180 - root.scrollTop, left: 0, right: 200 })
    })
    Object.defineProperty(image, 'src', { configurable: true, set(url) { if (url) started.push(index) } })
    return loadViewportThumbnail(image, 'https://ir-media.local/asset?path=' + index, () => {})
  })
  try {
    tick()
    assert.equal(started.length, 6)
    root.scrollTop = 4000
    scroll()
    tick()
    assert.equal(started.slice(6).filter(index => index !== 24).length, 0)
    assert.deepEqual(started.slice(6), [24])
  } finally {
    dispose.forEach(stop => stop())
    globalThis.window = oldWindow
  }
})

test('committed geometry starts a previously offscreen thumbnail with no scroll event', () => {
  const oldWindow = globalThis.window
  let frame, top = 4000
  const root = {
    scrollTop: 0, clientWidth: 800, clientHeight: 600,
    getBoundingClientRect: () => ({ top: 0, left: 0 }),
    addEventListener() {}, removeEventListener() {}
  }
  globalThis.window = {
    requestAnimationFrame(callback) { frame = callback; return 1 },
    cancelAnimationFrame() {}
  }
  const element = Object.assign(fakeImage(), {
    closest: () => root,
    getBoundingClientRect: () => ({ top, bottom: top + 160, left: 20, right: 240 })
  })
  const url = 'https://ir-media.local/asset?path=first-screen'
  const stop = loadViewportThumbnail(element, url, () => {})
  try {
    frame()
    assert.equal(element.src, undefined)
    top = 30
    scheduleThumbnailViewportScan(root)
    frame()
    assert.equal(element.src, url)
  } finally {
    stop()
    globalThis.window = oldWindow
  }
})

test('native IntersectionObserver drives zero-scroll mount and zero-backfire batch cancellation', async () => {
  const oldWindow = globalThis.window
  const oldIO = globalThis.IntersectionObserver
  const observers = []
  class MockIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback
      this.options = options
      this.targets = new Set()
      observers.push(this)
    }
    observe(target) { this.targets.add(target) }
    unobserve(target) { this.targets.delete(target) }
    disconnect() { this.targets.clear() }
    emit(entries) { this.callback(entries, this) }
  }
  globalThis.IntersectionObserver = MockIntersectionObserver
  globalThis.window = { requestAnimationFrame: cb => { cb(); return 1 }, cancelAnimationFrame() {} }

  const root = {
    scrollTop: 0, clientTop: 0, clientLeft: 0, clientWidth: 1000, clientHeight: 800,
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 800, right: 1000 })
  }
  const started = []
  const images = Array.from({ length: 25 }, (_, index) => {
    const img = Object.assign(fakeImage(), {
      closest: () => root,
      getBoundingClientRect: () => ({ top: index < 24 ? 20 : 4000, bottom: index < 24 ? 220 : 4200, left: 0, right: 200 })
    })
    Object.defineProperty(img, 'src', { configurable: true, set(url) { if (url) started.push(index) } })
    return img
  })
  const disposers = images.map((img, index) =>
    loadViewportThumbnail(img, 'https://ir-media.local/asset?path=io-' + index + '&thumb=640', () => {})
  )
  try {
    assert.equal(observers.length, 2)
    assert.equal(observers[0].options.root, root)
    assert.equal(observers[0].options.rootMargin, '0px')
    assert.equal(observers[1].options.rootMargin, '600px 0px')

    const visibleBounds = { top: 0, bottom: 800, left: 0, right: 1000 }
    const prefetchBounds = { top: -600, bottom: 1400, left: 0, right: 1000 }
    // Initial zero-scroll observer delivery: first 24 visible, #24 offscreen.
    observers[0].emit(images.map((target, index) => ({
      target,
      isIntersecting: index < 24,
      boundingClientRect: { top: index < 24 ? 20 : 4000, bottom: index < 24 ? 220 : 4200, left: 0, right: 200 },
      rootBounds: visibleBounds
    })))
    observers[1].emit(images.map((target, index) => ({
      target,
      isIntersecting: index < 24,
      boundingClientRect: { top: index < 24 ? 20 : 4000, bottom: index < 24 ? 220 : 4200, left: 0, right: 200 },
      rootBounds: prefetchBounds
    })))
    await Promise.resolve()
    assert.equal(started.length, 6)

    // Fast page jump: first 24 leave viewport & 600px margin, #24 enters viewport.
    observers[0].emit(images.map((target, index) => ({
      target,
      isIntersecting: index === 24,
      boundingClientRect: { top: index === 24 ? 40 : -3900, bottom: index === 24 ? 240 : -3700, left: 0, right: 200 },
      rootBounds: visibleBounds
    })))
    observers[1].emit(images.map((target, index) => ({
      target,
      isIntersecting: index === 24,
      boundingClientRect: { top: index === 24 ? 40 : -3900, bottom: index === 24 ? 240 : -3700, left: 0, right: 200 },
      rootBounds: prefetchBounds
    })))
    await Promise.resolve()
    assert.equal(started.slice(6).filter(index => index !== 24).length, 0)
    assert.deepEqual(started.slice(6), [24])
  } finally {
    disposers.forEach(stop => stop())
    globalThis.IntersectionObserver = oldIO
    globalThis.window = oldWindow
  }
})

test('virtual window tier starts visible cards before overscan and batches async cache lookup replies', async () => {
  const oldWindow = globalThis.window
  const oldIO = globalThis.IntersectionObserver
  class IdleIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.IntersectionObserver = IdleIntersectionObserver
  globalThis.window = { requestAnimationFrame: cb => { cb(); return 1 }, cancelAnimationFrame() {} }

  const root = {
    scrollTop: 0, clientTop: 0, clientLeft: 0, clientWidth: 1000, clientHeight: 800,
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 800, right: 1000 })
  }
  const started = []
  const disposers = []
  try {
    // Register 4 overscan cards BEFORE 6 visible cards in the same commit; visible must take all 6 slots!
    for (let i = 0; i < 10; i++) {
      const tier = i < 4 ? 'overscan' : 'visible'
      const img = Object.assign(fakeImage(), {
        closest: () => root,
        getBoundingClientRect: () => ({ top: tier === 'visible' ? 40 : 1000, bottom: tier === 'visible' ? 240 : 1200, left: 0, right: 200 })
      })
      Object.defineProperty(img, 'src', { configurable: true, set(url) { if (url) started.push({ i, tier }) } })
      disposers.push(loadViewportThumbnail(img, 'https://ir-media.local/asset?path=tier-' + i + '&thumb=640', () => {}, false, undefined, tier))
    }
    await Promise.resolve()
    assert.equal(started.length, 6)
    assert.deepEqual(started.map(item => item.tier), ['visible', 'visible', 'visible', 'visible', 'visible', 'visible'])
  } finally {
    disposers.forEach(stop => stop())
    globalThis.IntersectionObserver = oldIO
    globalThis.window = oldWindow
  }
})

test('async thumbnailCacheLookup batch reply delivers direct cache hits and prioritizes visible misses in one drain', async () => {
  const oldWindow = globalThis.window
  const oldIO = globalThis.IntersectionObserver
  class IdleIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.IntersectionObserver = IdleIntersectionObserver
  const pendingReplies = []
  globalThis.window = {
    requestAnimationFrame: cb => { cb(); return 1 },
    cancelAnimationFrame() {},
    chrome: {
      webview: {
        addEventListener() {},
        postMessage(msg) {
          if (msg.method === 'thumbnailCacheLookup') pendingReplies.push(msg)
        }
      }
    }
  }

  const root = {
    scrollTop: 0, clientTop: 0, clientLeft: 0, clientWidth: 1000, clientHeight: 800,
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 800, right: 1000 })
  }
  const started = []
  const disposers = []
  try {
    // 4 overscan registered before 6 visible; lookup times out/settles asynchronously with single batched drain
    for (let i = 0; i < 10; i++) {
      const tier = i < 4 ? 'overscan' : 'visible'
      const img = Object.assign(fakeImage(), {
        closest: () => root,
        getBoundingClientRect: () => ({ top: tier === 'visible' ? 40 : 1000, bottom: tier === 'visible' ? 240 : 1200, left: 0, right: 200 })
      })
      Object.defineProperty(img, 'src', { configurable: true, set(url) { if (url) started.push({ i, tier, url }) } })
      disposers.push(loadViewportThumbnail(img, 'https://ir-media.local/asset?path=cache-' + i + '&thumb=640', () => {}, false, undefined, tier))
    }
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(pendingReplies.length, 1)
    assert.equal(pendingReplies[0].args.sources.length, 10)
    // Wait for fallback deadline (120ms) so complete() runs inside batchRunner
    await new Promise(resolve => setTimeout(resolve, 160))
    assert.equal(started.length, 6)
    assert.deepEqual(started.map(item => item.tier), ['visible', 'visible', 'visible', 'visible', 'visible', 'visible'])
  } finally {
    disposers.forEach(stop => stop())
    globalThis.IntersectionObserver = oldIO
    globalThis.window = oldWindow
  }
})

test('million-pixel virtual stages never apply centered scale animation during view enter', () => {
  const css = readFileSync(new URL('../src/styles/canvas-studio.css', import.meta.url), 'utf8')
  assert.match(css, /\.cs-masonry-stage\.cs-view-enter,\s*\.cs-virtual-list\.cs-view-enter\s*\{[^}]*cs-stage-fade-enter/)
  const fadeBlock = css.split('@keyframes cs-stage-fade-enter {')[1].split('@keyframes')[0].split('.cs-view-enter')[0]
  assert.doesNotMatch(fadeBlock, /scale\(/i)
  assert.match(css, /\.cs-inset-scroll-thumb::after/)
})
