import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

const compiled = new Map()
for (const rel of [
  '../src/components/canvas/AnchoredModal.tsx',
  '../src/components/canvas/PhoneWirelessAdbPanel.tsx',
  '../src/components/canvas/IrSyncPanel.tsx',
  '../src/components/canvas/PhoneImportDialog.tsx'
]) {
  const url = new URL(rel, import.meta.url)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url), {
    jsx: { runtime: 'automatic' }
  })
  compiled.set(url.href, code)
}

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      for (const extension of ['', '.ts', '.tsx']) {
        const url = new URL(specifier + extension, context.parentURL)
        if (/\.(tsx?|css)$/.test(url.pathname) && existsSync(fileURLToPath(url))) {
          return { url: url.href, shortCircuit: true }
        }
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.css')) {
      return { format: 'module', source: '', shortCircuit: true }
    }
    if (compiled.has(url)) {
      return { format: 'module', source: compiled.get(url), shortCircuit: true }
    }
    return next(url, context)
  }
})

const {
  INSET_RAIL_RIGHT_DOCKED_PX,
  INSET_RAIL_RIGHT_UNDOCKED_PX,
  RIGHT_EDGE_WAKE_CLEARANCE_PX,
  WINDOW_EDGE_RESIZE_DIP,
  clampDateBubbleY,
  computeInsetScrollRailMetrics,
  formatScrollDateBubble,
  pickViewportTopAsset,
  indexViewportItems,
  viewportTopAsset,
  scrollTopFromRailPointer,
  shouldShowDateBubble
} = await import('../src/utils/galleryScrollRail.ts')

const {
  computeImportProgress,
  createAlbumPreviewLoader,
  formatCompactBytes,
  formatTransferRate,
  sanitizePreviewUrls
} = await import('../src/utils/phoneImportPreview.ts')

globalThis.window = {
  location: { protocol: 'about:' },
  setTimeout,
  clearTimeout
}

const { PhoneAlbumChecklist, PhoneImportDialog } = await import('../src/components/canvas/PhoneImportDialog.tsx')
hooks.deregister()

test('inset scrollbar rail stays strictly clear of 5 DIP resize border and right edge drawer wake zone', () => {
  const undocked = computeInsetScrollRailMetrics({
    scrollTop: 500,
    scrollHeight: 4000,
    clientHeight: 800,
    trackHeight: 600,
    rightDrawerDocked: false
  })
  assert.equal(undocked.scrollable, true)
  assert.equal(undocked.rightInsetPx, INSET_RAIL_RIGHT_UNDOCKED_PX)
  assert.ok(undocked.rightInsetPx > WINDOW_EDGE_RESIZE_DIP)
  assert.ok(undocked.rightInsetPx >= RIGHT_EDGE_WAKE_CLEARANCE_PX)
  assert.equal(undocked.clearsWindowResizeEdge, true)
  assert.equal(undocked.clearsDrawerWakeHotzone, true)
  assert.equal(undocked.maxScroll, 3200)
  assert.equal(undocked.thumbHeight, 120)
  assert.ok(Math.abs(undocked.thumbTop - 75) < 0.01)

  const docked = computeInsetScrollRailMetrics({
    scrollTop: 0,
    scrollHeight: 2000,
    clientHeight: 800,
    trackHeight: 600,
    rightDrawerDocked: true
  })
  assert.equal(docked.rightInsetPx, INSET_RAIL_RIGHT_DOCKED_PX)
  assert.equal(docked.clearsWindowResizeEdge, true)

  const unscrollable = computeInsetScrollRailMetrics({
    scrollTop: 0,
    scrollHeight: 700,
    clientHeight: 800,
    trackHeight: 600
  })
  assert.equal(unscrollable.scrollable, false)

  assert.equal(scrollTopFromRailPointer({
    pointerY: 100,
    trackTop: 100,
    trackHeight: 600,
    thumbHeight: 120,
    grabOffsetY: 0,
    maxScroll: 3200
  }), 0)
  assert.equal(scrollTopFromRailPointer({
    pointerY: 700,
    trackTop: 100,
    trackHeight: 600,
    thumbHeight: 120,
    grabOffsetY: 120,
    maxScroll: 3200
  }), 3200)
  assert.equal(clampDateBubbleY(5, 600, 42), 25)
  assert.equal(clampDateBubbleY(595, 600, 42), 575)
})

test('floating scroll date bubble resolves timestamps and tracks viewport top visible asset', () => {
  const dec = new Date(2026, 11, 6, 18, 30, 0).getTime()
  const aug = new Date(2025, 7, 19, 9, 0, 0).getTime()
  const bubble = formatScrollDateBubble({ exifTakenAt: dec })
  assert.deepEqual(bubble, {
    key: '2026-12-06',
    monthLabel: '2026年12月',
    dayLabel: '2026-12-06',
    year: '2026',
    month: '12'
  })
  assert.equal(formatScrollDateBubble(null), null)
  assert.equal(formatScrollDateBubble({ modifiedAt: 0 }), null)

  const ordered = [
    { asset: { id: 1, exifTakenAt: dec }, box: { x: 0, y: 0, h: 240 } },
    { asset: { id: 2, exifTakenAt: aug }, box: { x: 260, y: 260, h: 220 } },
    { asset: { id: 3, exifTakenAt: dec }, box: { x: 0, y: 262, h: 220 } }
  ]
  assert.equal(pickViewportTopAsset(ordered, 0)?.id, 1)
  assert.equal(pickViewportTopAsset(ordered, 240)?.id, 3)
  const index = indexViewportItems(ordered.map(entry => ({...entry, asset: {...entry.asset, path: String(entry.asset.id)}})))
  assert.equal(viewportTopAsset(index, 240)?.id, 3)
  assert.equal(pickViewportTopAsset([], 0), null)

  assert.equal(shouldShowDateBubble({ scrolling: true, dragging: false, bubble }), true)
  assert.equal(shouldShowDateBubble({ scrolling: false, dragging: true, bubble }), true)
  assert.equal(shouldShowDateBubble({ scrolling: false, dragging: false, bubble }), false)
  assert.equal(shouldShowDateBubble({ scrolling: true, dragging: true, bubble: null }), false)
  assert.equal(shouldShowDateBubble({ scrolling: true, dragging: true, bubble, enabled: false }), false)
})

test('phone album preview loader enforces concurrency, caches results and gracefully falls back on errors', async () => {
  assert.deepEqual(
    sanitizePreviewUrls([
      'data:image/jpeg;base64,AAA',
      'javascript:alert(1)',
      '',
      'https://example.com/1.jpg',
      'data:image/png;base64,BBB',
      'data:image/webp;base64,CCC'
    ]),
    ['data:image/jpeg;base64,AAA', 'https://example.com/1.jpg', 'data:image/png;base64,BBB']
  )

  let inFlight = 0
  let maxObserved = 0
  let calls = 0
  const loader = createAlbumPreviewLoader(async albumPath => {
    calls++
    inFlight++
    maxObserved = Math.max(maxObserved, inFlight)
    await new Promise(resolve => setTimeout(resolve, 15))
    inFlight--
    if (albumPath === 'DCIM/Broken') throw new Error('transport busy')
    if (albumPath === 'DCIM/VideosOnly') return []
    return [`data:image/jpeg;base64,${albumPath}-1`, `data:image/jpeg;base64,${albumPath}-2`]
  }, 2)

  const [cam, broken, videos, screen] = await Promise.all([
    loader.request('DCIM/Camera'),
    loader.request('DCIM/Broken'),
    loader.request('DCIM/VideosOnly'),
    loader.request('Pictures/Screenshots')
  ])
  assert.equal(maxObserved, 2)
  assert.equal(cam.status, 'ready')
  assert.equal(cam.urls.length, 2)
  assert.deepEqual(broken, { status: 'empty', urls: [] })
  assert.deepEqual(videos, { status: 'empty', urls: [] })
  assert.equal(screen.status, 'ready')

  const callsBeforeCache = calls
  const cachedCam = await loader.request('DCIM/Camera')
  assert.equal(calls, callsBeforeCache)
  assert.deepEqual(cachedCam, cam)

  loader.dispose()
  assert.deepEqual(await loader.request('DCIM/AfterDispose'), { status: 'empty', urls: [] })
})

test('import progress computes smooth percentage and human-readable transfer rate', () => {
  const progress = computeImportProgress({
    completed: 25,
    total: 50,
    importedBytes: 25 * 1024 * 1024,
    totalBytes: 50 * 1024 * 1024,
    elapsedMs: 2000
  })
  assert.equal(progress.percent, 50)
  assert.equal(progress.speedLabel, '12.5 MB/s')
  assert.equal(progress.transferredLabel, '25.0 MB / 50.0 MB')
  assert.equal(formatTransferRate(0), '计算速率…')
  assert.equal(formatTransferRate(512 * 1024), '512 KB/s')
  assert.equal(formatCompactBytes(1.5 * 1024 ** 3), '1.50 GB')
})

test('redesigned phone import dialog keeps connection guide collapsed by default and renders album preview cards', () => {
  const dialogHtml = renderToStaticMarkup(createElement(PhoneImportDialog, {
    onClose() {},
    onImported: async () => {}
  }))
  assert.match(dialogHtml, /导入手机相册/)
  assert.match(dialogHtml, /MTP 有线/)
  assert.match(dialogHtml, /ADB 无线\/高速/)
  assert.match(dialogHtml, /连接指南/)
  assert.match(dialogHtml, /aria-expanded="false" aria-controls="cs-phone-guide-accordion"/)

  const cardsHtml = renderToStaticMarkup(createElement(PhoneAlbumChecklist, {
    albums: [{ path: 'DCIM/Camera', name: 'Camera', total: 120, newCount: 18, bytes: 64 * 1024 * 1024 }],
    selection: new Set(['DCIM/Camera']),
    disabled: false,
    fetchAlbumPreviews: async () => [],
    onSelectAll() {},
    onClear() {},
    onCheck() {}
  }))
  assert.match(cardsHtml, /cs-phone-album-grid/)
  assert.match(cardsHtml, /cs-phone-album-collage/)
  assert.match(cardsHtml, /cs-phone-album-skeleton/)
  assert.match(cardsHtml, /\+18 待导入/)
})

test('gallery and phone album cards do not depend on hover to composite or decode images', () => {
  const studioCss = readFileSync(new URL('../src/styles/canvas-studio.css', import.meta.url), 'utf8')
  const phoneCss = readFileSync(new URL('../src/components/canvas/phone-import.css', import.meta.url), 'utf8')
  const retryThumbTsx = readFileSync(new URL('../src/components/canvas/RetryThumbnail.tsx', import.meta.url), 'utf8')

  assert.doesNotMatch(studioCss, /\.cs-gallery-card[^{]*\{[^}]*contain:\s*layout\s+style\s+paint/i)
  const baseCardBlock = studioCss.split('.cs-gallery-card {')[1].split('}')[0]
  assert.doesNotMatch(baseCardBlock, /will-change:\s*transform/)
  const baseSurfaceBlock = studioCss.split('.cs-card-surface {')[1].split('}')[0]
  assert.doesNotMatch(baseSurfaceBlock, /will-change:\s*transform/)
  const phoneSurfaceBlock = phoneCss.split('.cs-phone-card-surface {')[1].split('}')[0]
  assert.doesNotMatch(phoneSurfaceBlock, /transform-style:\s*preserve-3d/)
  assert.doesNotMatch(retryThumbTsx, /loading\s*=\s*'eager'/)
  assert.doesNotMatch(studioCss, /\.cs-gallery-card:hover[^\{]*\{[^}]*will-change:/)
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const canvas = readFileSync(new URL('../src/components/canvas/CanvasGallery.tsx', import.meta.url), 'utf8')
  const overlay = readFileSync(new URL('../src/components/canvas/GalleryScrollOverlay.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /setViewportTopAsset/)
  assert.doesNotMatch(canvas, /reportViewportTopAsset|startTiltLoop/)
  assert.match(overlay, /requestAnimationFrame[\s\S]*paintGeometry\(\)/)
  assert.match(overlay, /const \[dateBubble, setDateBubble\] = useState/)
  assert.match(retryThumbTsx, /loadViewportThumbnail/)
  assert.match(retryThumbTsx, /data-thumb-ready/)
})
