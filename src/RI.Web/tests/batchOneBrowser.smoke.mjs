import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { verifyDrawerPerformance } from './drawerBrowser.bench.mjs'

const [playwrightModule, edge, scratch] = process.argv.slice(2)
const { chromium } = await import(pathToFileURL(playwrightModule).href)
const server = await createServer({
  configFile: false, cacheDir: resolve(scratch, 'browser-vite'), logLevel: 'error',
  oxc: { jsx: { runtime: 'automatic' } },
  server: { host: '127.0.0.1', port: 0, open: false },
})
let browser
const html = '<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/tests/batchOneBrowser.fixture.tsx"></script>'
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="orange"/></svg>'
const image = { contentType: 'image/svg+xml', body: svg }

try {
  browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: true,
    downloadsPath: resolve(scratch, 'browser-downloads') })
  await server.listen()
  const base = server.resolvedUrls.local[0]
  for (const view of ['gallery', 'phone', 'upgrade']) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, deviceScaleFactor: 1 })
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => console.error('BROWSER_ERROR', error.message))
    await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
    if (view === 'gallery') await page.addInitScript(() => {
      const assets = [1, 2, 3].map(id => ({
        id, path: 'X:/test/' + id + '.jpg', name: 'Photo ' + id, kind: 'image', extension: '.jpg',
        width: 640, height: 420, sizeBytes: 5000, tags: [], timeCalibrated: true,
        thumbUrl: 'https://ir-media.local/asset?path=' + id + '&thumb=420',
      }))
      const handlers = []
      window.chrome.webview = {
        addEventListener(_, listener) { handlers.push(listener) },
        postMessage({ id, method }) {
          if (!id) return
          const result = method === 'getSnapshot' ? {
            assets, folders: [], promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [],
            recentAssetPaths: [], counts: { all: 3, image: 3, video: 0, audio: 0, favorite: 0, trash: 0, untagged: 3 },
            theme: 'dark', uiPreferences: { thumbnailSize: 190 }
          } : null
          queueMicrotask(() => handlers.forEach(listener => listener({ data: { id, result } })))
        }
      }
    })
    await page.addInitScript(() => {
      const nativeDecode = HTMLImageElement.prototype.decode
      window.decodeResolvers = new Map()
      HTMLImageElement.prototype.decode = async function () {
        await nativeDecode.call(this)
        if (this.src.startsWith('https://ir-media.local/')) await new Promise(resolve => window.decodeResolvers.set(this, resolve))
      }
    })
    const pending = []
    await page.route('https://ir-media.local/**', route => { pending.push(route) })
    await page.goto(base + 'batch-one-browser?view=' + view, { waitUntil: 'domcontentloaded' })
    const card = page.locator(view === 'gallery' ? '.cs-gallery-card' : view === 'phone' ? '.cs-phone-card' : 'article').first()
    const img = card.locator('img').first()
    await img.waitFor({ state: 'attached' })
    await card.evaluate(element => {
      window.batchCard = element
      window.batchImage = element.querySelector('img')
    })
    const assertHover = async ready => {
      const layer = view === 'gallery' ? '.cs-card-tilt' : '.cs-phone-card-tilt'
      try {
        for (let attempt = 0; attempt < 10; attempt++) {
          const box = await card.boundingBox()
          assert.ok(box && box.width && box.height)
          await page.mouse.move(box.x + box.width * .60, box.y + box.height * .40)
          await page.mouse.move(box.x + box.width * .68, box.y + box.height * .39)
          await page.waitForTimeout(70)
          if (await card.evaluate((element, selector) => getComputedStyle(element.querySelector(selector)).transform !== 'none', layer))
            break
          if (attempt === 9) throw new Error('Tilt never advanced')
        }
      } catch (error) {
        console.error('TILT_FIXTURE', view, await card.evaluate(el => ({
          pointerAt: document.elementFromPoint(el.getBoundingClientRect().x + 10, el.getBoundingClientRect().y + 10)?.className,
          layer: el.querySelector('[class$="-tilt"]')?.getAttribute('style'),
          stage: el.closest('.cs-masonry-stage')?.className,
          motion: document.documentElement.dataset.motionOff,
        })))
        throw error
      }
      assert.ok(await card.evaluate((element, currentLayer) => {
        const tilt = element.querySelector(currentLayer)
        const surface = tilt.firstElementChild
        return element === window.batchCard && element.querySelector('img') === window.batchImage &&
          getComputedStyle(element).visibility === 'visible' && getComputedStyle(tilt).overflow === 'visible' &&
          getComputedStyle(tilt).transformStyle === 'flat' && getComputedStyle(surface).overflow === 'hidden' &&
          getComputedStyle(tilt).willChange === 'auto'
      }, layer))
      assert.equal(await img.getAttribute('data-thumb-ready'), ready ? '1' : '0')
      if (ready) assert.ok(await img.isVisible())
    }
    if (view === 'gallery') await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(() => !!window.batchImage?.getAttribute('src'))
    if (view !== 'upgrade') await assertHover(false)
    const initial = pending.splice(0)
    assert.ok(initial.length > 0)
    await Promise.all(initial.map(route => route.fulfill(image)))
    await page.waitForFunction(() => window.decodeResolvers.has(window.batchImage))
    if (view !== 'upgrade') await assertHover(false)
    await page.evaluate(() => window.decodeResolvers.get(window.batchImage)())
    await card.locator('img[data-thumb-ready="1"]').waitFor()
    if (view !== 'upgrade') {
      await assertHover(true)
      const media = card.locator(view === 'gallery' ? '.cs-card-media' : '.cs-phone-card-image')
      const bounds = await media.boundingBox()
      assert.ok(bounds)
      const screenshot = await page.screenshot({ clip: {
        x: bounds.x + bounds.width * .5, y: bounds.y + bounds.height * .42, width: 8, height: 8
      } })
      assert.equal(await page.evaluate(async encoded => {
        const pixels = new Image()
        pixels.src = 'data:image/png;base64,' + encoded
        await pixels.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 8
        const context = canvas.getContext('2d')
        context.drawImage(pixels, 0, 0)
        const [red, green, blue] = context.getImageData(4, 4, 1, 1).data
        return red > 155 && green > 90 && blue < 140
      }, screenshot.toString('base64')), true, view + ' thumbnail remains painted while tilted')
      if (view === 'gallery') {
        const adjacent = page.locator('.cs-gallery-card').nth(1)
        assert.ok(await adjacent.isVisible())
        assert.ok(await adjacent.locator('img').first().evaluate(element => element.isConnected))
      }
    } else {
      assert.equal(await img.evaluate(element => new URL(element.src).searchParams.get('thumb')), '640')
      await page.getByRole('button', { name: '800 px' }).click()
      const replacement = card.locator('img').nth(1)
      await page.waitForFunction(() => document.querySelector('article img:nth-of-type(2)')?.src.includes('thumb=800'))
      assert.ok(await img.isVisible())
      assert.equal(await img.evaluate(element => element === window.batchImage), true)
      const next = pending.splice(0)
      assert.equal(next.length, 1)
      await next[0].fulfill(image)
      await page.waitForFunction(() => window.decodeResolvers.has(document.querySelector('article img:nth-of-type(2)')))
      assert.ok(await img.isVisible())
      assert.equal(await replacement.isVisible(), false)
      await replacement.evaluate(element => window.decodeResolvers.get(element)())
      await replacement.waitFor()
      assert.equal(await img.isVisible(), false)
      assert.equal(await img.evaluate(element => element === window.batchImage), true)
    }
    if (view === 'phone') {
      assert.equal(await card.getAttribute('title'), null)
      assert.equal(await card.getAttribute('draggable'), null, 'Phone album card must not use HTML5 draggable')
      await page.locator('#phone-scale').click()
      assert.equal(await page.locator('.cs-phone-wall').evaluate(el => el.style.getPropertyValue('--phone-album-width')), '265px')
      await page.locator('#phone-mode').click()
      assert.equal(await page.locator('.cs-phone-wall').getAttribute('data-view'), 'list')
      await page.locator('#phone-mode').click()
      assert.equal(await page.locator('.cs-phone-wall').getAttribute('data-view'), 'grid')

      // Verify solid Pointer Events drag reorder with edge hysteresis on Phone album cards
      const firstBox = await page.locator('.cs-phone-card').nth(0).boundingBox()
      const secondBox = await page.locator('.cs-phone-card').nth(1).boundingBox()
      assert.ok(firstBox && secondBox)
      await page.mouse.move(firstBox.x + firstBox.width * 0.5, firstBox.y + firstBox.height * 0.5)
      await page.mouse.down()
      await page.mouse.move(firstBox.x + firstBox.width * 0.5 + 16, firstBox.y + firstBox.height * 0.5, { steps: 3 })
      const ghostVisible = await page.locator('[data-phone-ghost="true"]').isVisible()
      assert.equal(ghostVisible, true, 'Pointer Events drag must render solid floating ghost')

      // Jitter inside the outer 15% edge zone of the 2nd card must NOT trigger oscillation
      for (let i = 0; i < 4; i++) {
        await page.mouse.move(secondBox.x + secondBox.width * (i % 2 === 0 ? 0.05 : 0.11), secondBox.y + secondBox.height * 0.5, { steps: 2 })
        await page.waitForTimeout(25)
      }
      const orderBeforeCore = await page.locator('.cs-phone-card').evaluateAll(els => els.map(e => e.dataset.albumId))
      assert.deepEqual(orderBeforeCore, ['phone-sample', 'phone-second'], 'Edge jitter must not trigger premature phone card swap')

      // Move decisively into target core region (15%~85%) -> single clean swap with no ping-pong
      await page.mouse.move(secondBox.x + secondBox.width * 0.55, secondBox.y + secondBox.height * 0.5, { steps: 6 })
      await page.waitForTimeout(110)
      await page.mouse.up()
      await page.waitForTimeout(300)
      assert.equal(await page.locator('#phone-order').getAttribute('data-order'), 'phone-second,phone-sample')
    }
    await page.close()
  }
  await verifyVideo()
  await verifyVideoGalleryStabilityAndLabels()
  await verifyPolishInteractions()
  await verifyDragCalmZeroFlickerAndResolutionArrange()
  await verifyHdLongCardAndLocateFab()
  await verifyLargeLibraryZeroScroll()
  console.log('BATCH_ONE_BROWSER=PASS (gallery and phone tilt during load, decode and display; 640/800 atomic swap; snappy zero-flicker drag 30ms/240ms; capped editorial resolution arrange + undo; HD long-card upgrade; locate FAB; polish pack; 23k zero-scroll)')
} finally {
  await browser?.close()
  await server.close()
}

async function verifyVideo() {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } })
  page.setDefaultTimeout(12_000)
  page.on('pageerror', error => console.error('VIDEO_PAGE_ERROR', error.message))
  const base = server.resolvedUrls.local[0]
  await page.route(url => url.pathname === '/video-fixture-maker', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto(base + 'video-fixture-maker')
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 96
    canvas.height = 192
    const ctx = canvas.getContext('2d')
    const stream = canvas.captureStream(12)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
    const chunks = []
    recorder.ondataavailable = event => chunks.push(event.data)
    const finished = new Promise(resolve => { recorder.onstop = resolve })
    recorder.start()
    for (let i = 0; i < 36; i++) {
      ctx.fillStyle = i % 2 ? '#de7132' : '#d2792a'
      ctx.fillRect(0, 0, 96, 192)
      await new Promise(resolve => setTimeout(resolve, 70))
    }
    recorder.stop()
    await finished
    stream.getTracks().forEach(track => track.stop())
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
  })
  await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
  const mappedHost = 'ir-thumbnails-' + 'a'.repeat(32) + '.invalid'
  let posterBytes
  let rawRequests = 0
  let thumbnailRequests = 0
  await page.route('https://' + mappedHost + '/**', async route => {
    posterBytes ??= Buffer.from(await page.evaluate(() => window.savedPoster), 'base64')
    return route.fulfill({ contentType: 'image/jpeg', body: posterBytes })
  })
  await page.route('https://ir-media.local/**', route => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('path') !== 'video') return route.fulfill(image)
    if (url.searchParams.has('thumb')) {
      thumbnailRequests++
      return route.fulfill({ status: 404, body: '' })
    }
    rawRequests++
    return route.fulfill({ contentType: 'video/webm', body: Buffer.from(bytes), headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.addInitScript(mappedHost => {
    window.__IR_INITIAL_VIEW = "all"
    window.posterDebug = []
    window.inlineMediaCalls = []
    for (const method of ['play', 'pause']) {
      const native = HTMLMediaElement.prototype[method]
      HTMLMediaElement.prototype[method] = function (...args) {
        if (this.dataset.assetId === '1') window.inlineMediaCalls.push(method)
        return native.apply(this, args)
      }
    }
    const create = document.createElement.bind(document)
    document.createElement = function (name, options) {
      const el = create(name, options)
      if (name === 'video') for (const event of ['loadedmetadata', 'loadeddata', 'seeking', 'seeked', 'error', 'emptied'])
        el.addEventListener(event, () => window.posterDebug.push([event, el.readyState, el.currentTime, el.duration, el.error?.code]))
      return el
    }
    const assets = [
      { id: 1, path: 'X:/clip.webm', name: 'clip.webm', kind: 'video', extension: '.webm',
        sizeBytes: 5000, modifiedAt: 1700001000000, captureSortAt: 1700001000000, timeCalibrated: false, thumbUrl: 'https://ir-media.local/asset?path=video&thumb=420&v=1' },
      { id: 2, path: 'X:/still.jpg', name: 'still.jpg', kind: 'image', extension: '.jpg', width: 144, height: 96,
        sizeBytes: 5000, modifiedAt: 1700000000000, captureSortAt: 1700000000000, timeCalibrated: true, thumbUrl: 'https://ir-media.local/asset?path=still&thumb=420' },
    ]
    for (let id = 3; id <= 180; id++) {
      assets.push({ ...assets[1], id, path: 'X:/still-' + id + '.jpg', captureSortAt: 1700000000000 - id })
    }
    let calibrationReply
    let calibrated = false
    const posterName = 'b'.repeat(40) + '.jpg'
    const handlers = []
    const reply = (id, result) => queueMicrotask(() => handlers.forEach(listener => listener({ data: { id, result } })))
    window.applyLateCalibration = () => {
      const patch = { id: 1, modifiedAt: assets[0].modifiedAt, sizeBytes: 5000, captureSortAt: 1600000000000 }
      reply(calibrationReply, [patch])
      Object.assign(assets[0], patch, { timeCalibrated: true, width: 96, height: 192 })
      calibrated = true
      queueMicrotask(() => handlers.forEach(listener => listener({ data: { event: 'libraryIndexChanged' } })))
    }
    window.lateCalibrationReady = () => !!calibrationReply
    window.chrome.webview = {
      addEventListener(_, listener) { handlers.push(listener) },
      postMessage({ id, method, args }) {
        if (!id) return
        if (method === 'calibrateGalleryTimes' && !calibrated) {
          calibrationReply = id
          return
        }
        if (method === 'saveVideoPoster') {
          if (args.assetId !== 1 || args.revision !== '1' || ![640, 800].includes(args.size) || !args.jpeg.startsWith('/9j/'))
            throw Error('Invalid video poster bridge payload')
          window.savedPoster = args.jpeg
          reply(id, 'https://' + mappedHost + '/' + posterName)
          return
        }
        if (method === 'thumbnailCacheLookup') {
          const hits = {}
          if (window.savedPoster) for (const source of args.sources) {
            if (new URL(source).searchParams.get('path') === 'video') hits[source] = posterName
          }
          reply(id, { host: mappedHost, hits })
          return
        }
        if (method === 'getSnapshot' && calibrated) window.receivedCalibratedSnapshot = true
        const result = method === 'getSnapshot' ? {
          assets: structuredClone(assets), folders: [], promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [],
          recentAssetPaths: [], counts: { all: 180, image: 179, video: 1, audio: 0, favorite: 0, trash: 0, untagged: 180 },
          theme: 'dark', uiPreferences: { thumbnailSize: 190 }
        } : method === 'getAsset' ? { ...assets.find(item => item.path === args.path), tags: [] } : null
        reply(id, result)
      }
    }
  }, mappedHost)
  await page.goto(base + 'batch-one-browser?view=video', { waitUntil: 'domcontentloaded' })
  const surface = page.locator('[data-asset-card-id="1"] .cs-card-media')
  await surface.waitFor()
  try { await surface.locator('.cs-video-fallback-poster img').waitFor() }
  catch (error) {
    console.error('POSTER_DOM', await surface.evaluate(el => ({
      fallback: !!el.querySelector('.cs-video-fallback-poster'),
      image: [...el.querySelectorAll('img')].map(img => [img.getAttribute('src')?.slice(0, 100), img.naturalWidth]),
      logs: window.posterDebug ?? []
    })))
    throw error
  }
  await page.waitForFunction(() => !!window.savedPoster)
  const playback = surface.locator('.cs-card-center-play')
  const positions = () => page.evaluate(() => {
    const viewport = document.querySelector('.cs-canvas-scroll').getBoundingClientRect()
    return [...document.querySelectorAll('.cs-gallery-card')].flatMap(card => {
      const { x, y, width, height, bottom } = card.getBoundingClientRect()
      return bottom > viewport.top && y < viewport.bottom ? [[card.dataset.assetCardId, x, y, width, height]] : []
    })
  })
  const immediateClick = button => button.evaluate(async element => {
    const offset = window.inlineMediaCalls.length
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    const callsInClick = window.inlineMediaCalls.slice(offset)
    await Promise.resolve()
    const cardPlaying = document.querySelector('[data-asset-card-id="1"] .cs-card-center-play').dataset.cardPlaying
    return { callsInClick, cardPlaying }
  })
  const initialPositions = await positions()
  assert.ok(initialPositions.length >= 3)
  await playback.hover({ force: true })
  await playback.click({ timeout: 2000 })
  await page.waitForFunction(() => {
    const video = document.querySelector('video[data-asset-id="1"]')
    return video && !video.paused && video.currentTime > .08
  })
  assert.equal(await playback.getAttribute('data-card-playing'), 'true')
  await page.waitForFunction(() => document.querySelector('video[data-asset-id="1"]')?.videoHeight === 192)
  assert.deepEqual(await positions(), initialPositions, 'real video metadata must not move visible cards')
  await playback.click({ timeout: 2000 })
  assert.equal(await page.locator('video[data-asset-id="1"]').evaluate(video => video.paused), true)
  assert.equal(await playback.getAttribute('data-card-playing'), 'false')

  const pill = page.locator('.cs-pill-play-btn')
  assert.deepEqual(await immediateClick(pill), { callsInClick: ['play'], cardPlaying: 'true' })
  assert.deepEqual(await immediateClick(pill), { callsInClick: ['pause'], cardPlaying: 'false' })
  await page.waitForFunction(() => window.lateCalibrationReady())
  await page.evaluate(() => window.applyLateCalibration())
  await page.waitForFunction(() => window.receivedCalibratedSnapshot)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual(await positions(), initialPositions, 'calibration reply and silent snapshot must not move visible cards')

  await page.mouse.move(5, 5)
  const before = { rawRequests, thumbnailRequests }
  const scroller = page.locator('.cs-canvas-scroll')
  await scroller.evaluate(el => { el.scrollTop = 6000 })
  await surface.waitFor({ state: 'detached' })
  await scroller.evaluate(el => { el.scrollTop = 0 })
  await surface.locator('img[data-thumb-ready="1"]').waitFor()
  assert.match(await surface.locator('img[data-thumb-ready="1"]').getAttribute('src'), /^https:\/\/ir-thumbnails-/)
  assert.deepEqual({ rawRequests, thumbnailRequests }, before, 'virtual remount decodes no video and bypasses the host thumbnail route')
  const video = surface.locator('video[data-asset-id="1"]')
  assert.equal(await video.evaluate(el => el.paused && !el.autoplay), true)

  const clickNav = label => page.getByText(label, { exact: true }).first().evaluate(element => element.click())
  await clickNav('图像')
  await video.waitFor({ state: 'detached' })
  await clickNav('全部素材')
  await page.waitForFunction(() => document.querySelector('.cs-gallery-card')?.dataset.assetCardId === '2')
  await clickNav('视频')
  assert.equal(await video.evaluate(el => el.paused && !el.autoplay), true)
  await page.close()
  console.log('VIDEO_POSTER_PLAYBACK_AND_BROWSE_LOCK=PASS')
}

async function verifyPolishInteractions() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 820 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(12_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const base = server.resolvedUrls.local[0]
  await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.route('https://ir-media.local/**', route => route.fulfill(image))

  await page.addInitScript(() => {
    window.__IR_INITIAL_VIEW = 'all'
    window.savedUiPatches = []
    const assets = [
      ...Array.from({ length: 12 }, (_, i) => ({
        id: i + 1,
        path: i < 5 ? `X:/Pics/QQ/qq_${i + 1}.jpg` : `X:/Pics/root_${i + 1}.jpg`,
        name: i < 5 ? `qq_${i + 1}.jpg` : `root_${i + 1}.jpg`,
        kind: 'image',
        extension: '.jpg',
        width: 800,
        height: 600,
        sizeBytes: 12000,
        folderId: 1,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000000000 - i * 1000,
        timeCalibrated: true,
        tags: [],
        thumbUrl: `https://ir-media.local/asset?path=polish_${i + 1}&thumb=420&v=1`
      })),
      {
        id: 99,
        path: 'X:/Pics/ultra_wide.mp4',
        name: 'ultra_wide.mp4',
        kind: 'video',
        extension: '.mp4',
        width: 3840,
        height: 900,
        sizeBytes: 50000,
        folderId: 1,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000005000,
        timeCalibrated: true,
        tags: [],
        thumbUrl: 'https://ir-media.local/asset?path=polish_vid&thumb=420&v=1'
      }
    ]
    const folders = [{ id: 1, name: '图', icon: 'folder', color: '#d99b43', linkedFolderId: 1, count: 13, rootPath: 'X:/Pics' }]
    const subfolders = [{ id: 'sub-qq', workspaceNodeId: 1, folderId: 1, name: 'QQ', path: 'X:/Pics/QQ', parentPath: null, directCount: 5, totalCount: 5 }]
    const handlers = []
    const reply = (id, result) => queueMicrotask(() => handlers.forEach(l => l({ data: { id, result } })))
    window.chrome.webview = {
      addEventListener(_, listener) { handlers.push(listener) },
      postMessage({ id, method, args }) {
        if (!id) return
        if (method === 'saveUiSettings') {
          window.savedUiPatches.push(args)
          reply(id, true)
          return
        }
        if (method === 'getAsset') {
          // Deliberately delay host getAsset IPC by 500ms to prove Inspector updates synchronously on click
          const found = assets.find(a => a.path === args.path)
          setTimeout(() => reply(id, found ? { ...found, tags: ['delayed-tag'] } : null), 500)
          return
        }
        const result = method === 'getSnapshot' ? {
          assets, folders, subfolders,
          promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [], recentAssetPaths: [],
          counts: { all: 13, image: 12, video: 1, audio: 0, favorite: 0, trash: 0, untagged: 13 },
          theme: 'dark', uiPreferences: { leftSidebarWidth: 196, rightInspectorWidth: 256, thumbnailSize: 200 }
        } : method === 'getUiSettings' ? {} : null
        reply(id, result)
      }
    }
  })

  await page.goto(base + 'batch-one-browser?view=gallery', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('.cs-gallery-card')]
    return cards.length >= 10 && cards.every(c => c.querySelector('img[data-thumb-ready="1"]')?.naturalWidth > 0)
  })

  // 1. Extreme wide video card maintains comfortable height (>= 120px)
  const videoHeight = await page.locator('[data-asset-card-id="99"]').evaluate(el => el.getBoundingClientRect().height)
  assert.ok(videoHeight >= 120, `Extreme wide video height ${videoHeight} must be >= 120px`)

  // 2. Drawer toggle: zero placeholder fallback on already-ready cards + GPU transform WAAPI animation triggered
  await page.evaluate(() => {
    window.placeholderFlashes = 0
    const readyCards = new Set([...document.querySelectorAll('.cs-gallery-card')].map(c => c.dataset.assetCardId))
    const stage = document.querySelector('.cs-masonry-stage')
    const obs = new MutationObserver(() => {
      for (const card of stage.querySelectorAll('.cs-gallery-card')) {
        if (!readyCards.has(card.dataset.assetCardId)) continue
        const readyImg = card.querySelector('img[data-thumb-ready="1"]')
        if (!readyImg || !readyImg.complete || readyImg.naturalWidth === 0) {
          window.placeholderFlashes++
        }
      }
    })
    obs.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-thumb-ready', 'style'] })
    window.__stopFlashObs = () => obs.disconnect()
  })

  const leftToggle = page.getByRole('button', { name: '切换左侧抽屉' })
  await leftToggle.click()
  const flipStats = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(resolve))
    const cards = [...document.querySelectorAll('.cs-gallery-card')]
    const animated = cards.flatMap(card => card.getAnimations().map(anim => ({
      id: card.dataset.assetCardId,
      keyframes: anim.effect?.getKeyframes?.() ?? []
    })))
    return {
      animatedCount: animated.length,
      transformOnly: animated.every(item => item.keyframes.every(kf => {
        const props = Object.keys(kf).filter(k => !['offset', 'computedOffset', 'easing', 'composite'].includes(k))
        return props.length > 0 && props.every(p => p === 'transform')
      }))
    }
  })
  assert.ok(flipStats.animatedCount > 0, 'Drawer toggle must trigger GPU FLIP WAAPI animation on visible cards')
  assert.equal(flipStats.transformOnly, true, 'Drawer FLIP animation must animate transform only')

  await page.waitForTimeout(300)
  await leftToggle.click()
  await page.waitForTimeout(300)
  const flashes = await page.evaluate(() => {
    window.__stopFlashObs?.()
    return window.placeholderFlashes
  })
  assert.equal(flashes, 0, 'Drawer width switches must never revert ready cards to placeholder')

  // 3. Interactive breadcrumb click navigation: navigate into 图 / QQ, then click 图 to jump back
  await page.locator('.cs-folder-row[role="button"]').filter({has:page.getByText('图',{exact:true})}).locator('.cs-folder-chevron').first().click()
  await page.locator('.cs-folder-row', { hasText: 'QQ' }).first().click()
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 5)
  const crumbLabels = await page.locator('.cs-breadcrumb-btn').allTextContents()
  assert.deepEqual(crumbLabels, ['图', 'QQ'])
  await page.locator('.cs-breadcrumb-btn', { hasText: '图' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 13)
  assert.deepEqual(await page.locator('.cs-breadcrumb-btn').allTextContents(), ['图'])

  // 4. Category album create (verify compact modal width <= 380px), persist & right-click move card into album
  await page.getByRole('button', { name: '新建分类相册' }).first().click()
  await page.locator('.cs-anchored-modal.compact').waitFor()
  const compactModalWidth = await page.locator('.cs-anchored-modal.compact').evaluate(el => Math.round(el.getBoundingClientRect().width))
  assert.ok(compactModalWidth > 0 && compactModalWidth <= 380, `Compact modal width ${compactModalWidth} must be <= 380px`)
  const albumInput = page.locator('.cs-anchored-modal input').first()
  await albumInput.fill('精选参考')
  await page.locator('.cs-anchored-modal button', { hasText: '创建相册' }).click()
  await page.locator('[data-category-album-id]', { hasText: '精选参考' }).waitFor()

  // Verify custom filter modal uses refined medium width <= 440px
  await page.getByRole('button', { name: '新建自定义快捷视图' }).first().click()
  await page.locator('.cs-anchored-modal.medium').waitFor()
  const mediumModalWidth = await page.locator('.cs-anchored-modal.medium').evaluate(el => Math.round(el.getBoundingClientRect().width))
  assert.ok(mediumModalWidth > 0 && mediumModalWidth <= 440, `Medium filter modal width ${mediumModalWidth} must be <= 440px`)
  await page.locator('.cs-anchored-modal button', { hasText: '取消' }).click()
  await page.waitForTimeout(260)

  // Switch back to all, right-click card #1 and add it to 精选参考
  await page.locator('.cs-side-item', { hasText: '全部素材' }).first().click()
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 13)
  await page.locator('[data-asset-card-id="1"]').evaluate(el => {
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2, clientX: r.left + 30, clientY: r.top + 30 }))
  })
  const addTrigger = page.locator('.cs-context-menu button', { hasText: '添加到分类相册' })
  await addTrigger.waitFor()
  await addTrigger.click()
  const albumOption = page.locator('.cs-context-submenu button', { hasText: '精选参考' })
  await albumOption.waitFor()
  await albumOption.click()

  // Verify persisted payload and album view filtering
  await page.waitForFunction(() => window.savedUiPatches.some(p => p?.categoryAlbumsV1?.albums?.some(a => a.name === '精选参考' && a.assetIds.includes(1))))
  await page.locator('[data-category-album-id]', { hasText: '精选参考' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 1 && document.querySelector('.cs-gallery-card')?.dataset.assetCardId === '1')

  // 5. Sidebar library group visibility menu & context menus clamped 100% inside viewport at all edges
  await page.getByRole('button', { name: '管理资源库分组显隐' }).click()
  const libraryMenu = page.locator('.cs-side-manage-menu')
  await libraryMenu.waitFor()
  const libraryMenuRect = await libraryMenu.evaluate(el => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, vw: innerWidth, vh: innerHeight, inBody: el.parentElement === document.body }
  })
  assert.equal(libraryMenuRect.inBody, true, 'Sidebar group menu must mount in document.body Portal')
  assert.ok(libraryMenuRect.left >= 0 && libraryMenuRect.top >= 0 && libraryMenuRect.right <= libraryMenuRect.vw && libraryMenuRect.bottom <= libraryMenuRect.vh,
    'Library group menu must be 100% inside viewport: ' + JSON.stringify(libraryMenuRect))

  // Check context menu clamping at left, right, and bottom edges
  for (const [label, cx, cy] of [['left', 3, 220], ['right', 1197, 220], ['bottom', 400, 817]]) {
    await page.locator('[data-asset-card-id="1"]').evaluate((el, [x, y]) => {
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2, clientX: x, clientY: y }))
    }, [cx, cy])
    const ctxMenu = page.locator('.cs-context-menu').first()
    await ctxMenu.waitFor()
    await page.waitForTimeout(60)
    const rect = await ctxMenu.evaluate(el => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, vw: innerWidth, vh: innerHeight, inBody: el.parentElement === document.body }
    })
    assert.equal(rect.inBody, true, `Context menu (${label}) must mount in document.body Portal`)
    assert.ok(rect.left >= 0 && rect.top >= 0 && rect.right <= rect.vw && rect.bottom <= rect.vh,
      `Context menu (${label}) clipped: ${JSON.stringify(rect)}`)
  }

  // 6. Instant Inspector switch: clicking card updates filename & instant thumb BEFORE 500ms getAsset IPC returns
  await page.locator('.cs-side-item', { hasText: '全部素材' }).first().click()
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 13)
  await page.locator('[data-asset-card-id="2"]').click()
  const instantInspector = await page.evaluate(() => {
    const nameEl = document.querySelector('.cs-inspector-filename')
    const imgEl = document.querySelector('img[data-inspector-preview-path]')
    return {
      name: nameEl?.textContent?.trim(),
      previewPath: imgEl?.getAttribute('data-inspector-preview-path'),
      src: imgEl?.getAttribute('src')
    }
  })
  assert.equal(instantInspector.name, 'qq_2.jpg', 'Inspector filename must update on the same render frame as click')
  assert.equal(instantInspector.previewPath, 'X:/Pics/QQ/qq_2.jpg', 'Inspector preview must switch synchronously')
  assert.ok(instantInspector.src && instantInspector.src.includes('polish_2'), 'Inspector must immediately render thumbnail')

  // 7. Dragging a gallery card keeps the floating ghost image visible (never blank grey placeholder)
  const dragCardBox = await page.locator('[data-asset-card-id="1"]').boundingBox()
  assert.ok(dragCardBox)
  await page.mouse.move(dragCardBox.x + dragCardBox.width * 0.5, dragCardBox.y + dragCardBox.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(dragCardBox.x + dragCardBox.width * 0.5 + 32, dragCardBox.y + dragCardBox.height * 0.5 + 24, { steps: 4 })
  await page.locator('[data-drag-ghost="true"]').waitFor()
  const ghostCheck = await page.locator('[data-drag-ghost="true"]').evaluate(el => {
    const img = el.querySelector('img[data-drag-ghost-img="1"]')
    const rect = el.getBoundingClientRect()
    return {
      inBody: el.parentElement === document.body,
      hasImg: Boolean(img),
      src: img?.getAttribute('src') ?? '',
      complete: Boolean(img?.complete),
      naturalWidth: img?.naturalWidth ?? 0,
      width: rect.width,
      height: rect.height
    }
  })
  assert.equal(ghostCheck.inBody, true)
  assert.equal(ghostCheck.hasImg, true)
  assert.ok(ghostCheck.src.includes('polish_1') && ghostCheck.naturalWidth > 0, 'Dragged card ghost must preserve decoded image: ' + JSON.stringify(ghostCheck))
  await page.mouse.up()
  await page.waitForTimeout(280)

  // 8. Dual drawers open simultaneously at 1280px and 1440px: + 添加 button must never clip
  await page.getByRole('button', { name: '切换左侧抽屉' }).evaluate(btn => {
    if (!document.querySelector('.cs-drawer-shell.left').classList.contains('open')) btn.click()
  })
  await page.getByRole('button', { name: '切换检查抽屉' }).evaluate(btn => {
    if (!document.querySelector('.cs-drawer-shell.right').classList.contains('open')) btn.click()
  })
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForTimeout(260)
    const barMetrics = await page.locator('.cs-bar-add-btn').evaluate(btn => {
      const r = btn.getBoundingClientRect()
      const label = btn.querySelector('span')?.getBoundingClientRect()
      const bar = btn.closest('.cs-floating-bar').getBoundingClientRect()
      return {
        left: r.left,
        right: r.right,
        width: r.width,
        labelWidth: label?.width ?? 0,
        barLeft: bar.left,
        barRight: bar.right,
        vw: innerWidth
      }
    })
    assert.ok(
      barMetrics.width > 0 && barMetrics.labelWidth > 0 &&
      barMetrics.left >= barMetrics.barLeft - 1 &&
      barMetrics.right <= barMetrics.barRight + 1 &&
      barMetrics.right <= barMetrics.vw + 1,
      `Toolbar + 添加 clipped at ${width}px with dual drawers open: ${JSON.stringify(barMetrics)}`
    )
  }

  assert.deepEqual(errors, [])
  await page.close()
  console.log('POLISH_INTERACTIONS_BROWSER=PASS')
}

async function verifyLargeLibraryZeroScroll() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(20_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const base = server.resolvedUrls.local[0]
  await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.route('https://ir-media.local/**', route => route.fulfill(image))
  await page.addInitScript(() => {
    const total = 23038
    const imageCount = 22456
    const assets = Array.from({ length: total }, (_, index) => {
      const id = index + 1
      const isImage = index < imageCount
      const inWarmup = index < 6
      return {
        id,
        path: (inWarmup ? 'X:/warmup/' : 'X:/big/') + id + (isImage ? '.jpg' : '.mp4'),
        name: (isImage ? 'img_' : 'vid_') + id + (isImage ? '.jpg' : '.mp4'),
        kind: isImage ? 'image' : 'video',
        extension: isImage ? '.jpg' : '.mp4',
        width: 800,
        height: (index % 3 === 0) ? 1000 : 600,
        sizeBytes: 12000,
        folderId: inWarmup ? 1 : 2,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000000000 - index * 1000,
        timeCalibrated: true,
        tags: [],
        thumbUrl: 'https://ir-media.local/asset?path=big' + id + '&thumb=420&v=1'
      }
    })
    const folders = [
      { id: 1, name: 'warmup', path: 'X:/warmup', totalCount: 6, linkedFolderId: 1 },
      { id: 2, name: 'big', path: 'X:/big', totalCount: total - 6, linkedFolderId: 2 }
    ]
    const handlers = []
    window.chrome.webview = {
      addEventListener(_, listener) { handlers.push(listener) },
      postMessage({ id, method }) {
        if (!id) return
        const result = method === 'getSnapshot' ? {
          assets, folders, promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [],
          recentAssetPaths: [], counts: { all: total, image: imageCount, video: total - imageCount, audio: 0, favorite: 0, trash: 0, untagged: total },
          theme: 'dark', uiPreferences: { thumbnailSize: 200 }
        } : method === 'thumbnailCacheLookup' ? null : null
        // Introduce realistic async IPC delay for thumbnailCacheLookup
        if (method === 'thumbnailCacheLookup') {
          setTimeout(() => handlers.forEach(listener => listener({ data: { id, result } })), 25)
        } else {
          queueMicrotask(() => handlers.forEach(listener => listener({ data: { id, result } })))
        }
      }
    }
  })

  await page.goto(base + 'batch-one-browser?view=gallery', { waitUntil: 'domcontentloaded' })
  await page.locator('.cs-gallery-card').first().waitFor({ state: 'attached' })
  const clickNav = label => page.getByText(label, { exact: true }).filter({ visible: true }).first()
    .evaluate(element => element.click())

  await clickNav('warmup')
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 6)
  await page.evaluate(() => {
    window.largeDirScrollEvents = 0
    document.addEventListener('scroll', event => {
      if (event.target instanceof HTMLElement && event.target.matches('.cs-canvas-scroll'))
        window.largeDirScrollEvents++
    }, true)
  })

  for (const label of ['图像', '全部素材']) {
    await clickNav('warmup')
    await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 6)
    const beforeScrollEvents = await page.evaluate(() => window.largeDirScrollEvents)
    await clickNav(label)
    await page.waitForFunction(() => {
      const scroller = document.querySelector('.cs-canvas-scroll')
      if (!scroller || scroller.scrollHeight < 500_000) return false
      const vp = scroller.getBoundingClientRect()
      const visible = [...scroller.querySelectorAll('.cs-gallery-card')].filter(card => {
        const r = card.getBoundingClientRect()
        return r.bottom > vp.top && r.top < vp.bottom
      })
      return visible.length >= 8 && visible.every(card => {
        const img = card.querySelector('img[data-thumb-ready="1"]')
        return img && img.complete && img.naturalWidth > 0
      })
    }, { timeout: 12_000 })
    const report = await page.evaluate(() => {
      const scroller = document.querySelector('.cs-canvas-scroll')
      const vp = scroller.getBoundingClientRect()
      const visible = [...scroller.querySelectorAll('.cs-gallery-card')].filter(card => {
        const r = card.getBoundingClientRect()
        return r.bottom > vp.top && r.top < vp.bottom
      })
      const ready = visible.filter(card => {
        const img = card.querySelector('img[data-thumb-ready="1"]')
        return img && img.complete && img.naturalWidth > 0
      })
      return {
        scrollHeight: scroller.scrollHeight,
        scrollTop: scroller.scrollTop,
        scrollEvents: window.largeDirScrollEvents,
        visible: visible.length,
        ready: ready.length,
        stuck: visible.length - ready.length
      }
    })
    assert.equal(report.scrollEvents, beforeScrollEvents, label + ' must render first screen with ZERO scroll events')
    assert.equal(report.scrollTop, 0)
    assert.ok(report.scrollHeight >= 500_000, 'Expected million-pixel stage height, got ' + report.scrollHeight)
    assert.equal(report.stuck, 0)
    assert.equal(report.ready, report.visible)
    console.log('LARGE_LIBRARY_ZERO_SCROLL', label, report)
  }
  assert.deepEqual(errors, [])
  await verifyDrawerPerformance(page)
  await page.close()
}

function makeSolidPng(width, height) {
  const crcTable = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[i] = c >>> 0
  }
  const crc32 = buf => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crcBuf])
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // 8-bit
  ihdr[9] = 0 // grayscale (tiny deflate size even for 1600px tall PNG)
  const stride = width + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0
    raw.fill((y & 1) ? 180 : 120, y * stride + 1, (y + 1) * stride)
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}

async function verifyHdLongCardAndLocateFab() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(14_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const base = server.resolvedUrls.local[0]

  const pngCache = new Map()
  const getPng = (w, h) => {
    const key = `${w}x${h}`
    let buf = pngCache.get(key)
    if (!buf) {
      buf = makeSolidPng(w, h)
      pngCache.set(key, buf)
    }
    return buf
  }
  const hdRequestedPaths = new Set()

  await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.route('https://ir-media.local/**', route => {
    const url = new URL(route.request().url())
    const p = url.searchParams.get('path') ?? ''
    const hdParam = Number(url.searchParams.get('hd') ?? 0)
    if (hdParam > 0) {
      hdRequestedPaths.add(p)
      const h = Math.min(2200, hdParam)
      const w = Math.max(120, Math.round(h * (1555 / 2200)))
      return route.fulfill({ contentType: 'image/png', body: getPng(w, h), headers: { 'Access-Control-Allow-Origin': '*' } })
    }
    const thumbParam = Number(url.searchParams.get('thumb') ?? 640)
    const h = Math.min(800, Math.max(200, thumbParam))
    const w = Math.max(120, Math.round(h * (1555 / 2200)))
    return route.fulfill({ contentType: 'image/png', body: getPng(w, h), headers: { 'Access-Control-Allow-Origin': '*' } })
  })

  await page.addInitScript(() => {
    window.__IR_INITIAL_VIEW = 'all'
    const assets = [
      // Card 1: 1x10 portrait WITH explicit 1555x2200 metadata
      {
        id: 1, path: 'X:/Long/tall_with_dims.jpg', name: 'tall_with_dims.jpg', kind: 'image', extension: '.jpg',
        width: 1555, height: 2200, sizeBytes: 2_200_000, folderId: 1, favorite: false, hidden: false,
        modifiedAt: 1700000100000, timeCalibrated: true, tags: [],
        thumbUrl: 'https://ir-media.local/asset?path=tall_with_dims&thumb=420&v=1'
      },
      // Card 2: 1x10 portrait WITHOUT width/height metadata
      {
        id: 2, path: 'X:/Long/tall_no_dims.jpg', name: 'tall_no_dims.jpg', kind: 'image', extension: '.jpg',
        sizeBytes: 2_200_000, folderId: 1, favorite: false, hidden: false,
        modifiedAt: 1700000099000, timeCalibrated: true, tags: [],
        thumbUrl: 'https://ir-media.local/asset?path=tall_no_dims&thumb=420&v=1'
      },
      // Card 3..78: regular 1x3 photos so the stage is tall enough to test deep scroll + locate
      ...Array.from({ length: 76 }, (_, idx) => ({
        id: idx + 3, path: `X:/Long/normal_${idx + 3}.jpg`, name: `normal_${idx + 3}.jpg`, kind: 'image', extension: '.jpg',
        width: 1200, height: 1500, sizeBytes: 180_000, folderId: 1, favorite: false, hidden: false,
        modifiedAt: 1700000090000 - idx * 1000, timeCalibrated: true, tags: [],
        thumbUrl: `https://ir-media.local/asset?path=normal_${idx + 3}&thumb=420&v=1`
      })),
      // Card 79: one video so switching to 视频 view hides image cards and tests cross-view locate
      {
        id: 79, path: 'X:/Long/clip.mp4', name: 'clip.mp4', kind: 'video', extension: '.mp4',
        width: 1920, height: 1080, sizeBytes: 500_000, folderId: 1, favorite: false, hidden: false,
        modifiedAt: 1700000001000, timeCalibrated: true, tags: [],
        thumbUrl: 'https://ir-media.local/asset?path=clip_79&thumb=420&v=1'
      }
    ]
    const folders = [{ id: 1, name: 'Long', icon: 'folder', color: '#d99b43', linkedFolderId: 1, count: assets.length, rootPath: 'X:/Long' }]
    const handlers = []
    const reply = (id, result) => queueMicrotask(() => handlers.forEach(l => l({ data: { id, result } })))
    window.chrome.webview = {
      addEventListener(_, listener) { handlers.push(listener) },
      postMessage({ id, method, args }) {
        if (!id) return
        const result = method === 'getSnapshot' ? {
          assets, folders, subfolders: [],
          promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [], recentAssetPaths: [],
          counts: { all: assets.length, image: 78, video: 1, audio: 0, favorite: 0, trash: 0, untagged: assets.length },
          theme: 'dark', uiPreferences: { leftSidebarWidth: 196, rightInspectorWidth: 256, thumbnailSize: 200 }
        } : method === 'getUiSettings' ? {
          bentoLayoutsV2: {
            sizes: {
              '1': { colSpan: 1, rowSpan: 10 },
              '2': { colSpan: 1, rowSpan: 10 }
            },
            scopes: {}
          }
        } : method === 'getAsset' ? { ...assets.find(a => a.path === args.path), tags: [] } : null
        reply(id, result)
      }
    }
  })

  await page.goto(base + 'batch-one-browser?view=gallery', { waitUntil: 'domcontentloaded' })

  // 1. Wait for both 1x10 portrait cards (with & without metadata dims) to upgrade to real &hd= >= 1280px
  await page.waitForFunction(() => {
    const check = id => {
      const card = document.querySelector(`[data-asset-card-id="${id}"]`)
      const img = card?.querySelector('img[data-thumb-ready="1"]')
      return Boolean(img && img.dataset.thumbHd === '1' && img.src.includes('hd=') && img.naturalHeight >= 1280)
    }
    return check(1) && check(2)
  }, { timeout: 10_000 })

  const hdStats = await page.evaluate(() => {
    const inspectCard = id => {
      const card = document.querySelector(`[data-asset-card-id="${id}"]`)
      const img = card?.querySelector('img[data-thumb-ready="1"]')
      const rect = card?.getBoundingClientRect()
      return {
        id,
        cardHeight: Math.round(rect?.height ?? 0),
        src: img?.src ?? '',
        hdAttr: img?.dataset.thumbHd ?? null,
        naturalWidth: img?.naturalWidth ?? 0,
        naturalHeight: img?.naturalHeight ?? 0
      }
    }
    return [inspectCard(1), inspectCard(2), inspectCard(3)]
  })
  assert.ok(hdStats[0].src.includes('hd=') && hdStats[0].naturalHeight >= 1280, '1x10 with dims must upgrade to HD >= 1280: ' + JSON.stringify(hdStats[0]))
  assert.ok(hdStats[1].src.includes('hd=') && hdStats[1].naturalHeight >= 1280, '1x10 without dims must upgrade to HD >= 1280: ' + JSON.stringify(hdStats[1]))
  assert.ok(!hdStats[2].src.includes('hd=') && !hdRequestedPaths.has('normal_3'), 'Normal 1x3 card must stay on 640/800 without HD request: ' + JSON.stringify(hdStats[2]))

  // 2. Locate FAB hidden before selection
  const locateFab = page.locator('[data-locate-fab="true"]')
  assert.equal(await locateFab.evaluate(el => el.classList.contains('visible')), false, 'Locate FAB must stay hidden when nothing is selected')

  // Scroll deep down to select card #60
  const scroller = page.locator('.cs-canvas-scroll')
  await scroller.evaluate(el => { el.scrollTop = 2600 })
  await page.locator('[data-asset-card-id="60"]').waitFor()
  await page.locator('[data-asset-card-id="60"]').click()
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-locate-fab="true"]')
    if (!el || !el.classList.contains('visible')) return false
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return Number(cs.opacity) === 1 && Math.round(r.width) === 36 && Math.round(r.height) === 36
  }, { timeout: 5_000 })

  // Check FAB geometry & crisp visibility: 36x36, opacity=1, strictly inside viewport & to the left of inset scroll rail
  const fabGeometry = await page.evaluate(() => {
    const el = document.querySelector('[data-locate-fab="true"]')
    const fab = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    const rail = document.querySelector('.cs-inset-scroll-rail')?.getBoundingClientRect()
    return {
      width: Math.round(fab.width),
      height: Math.round(fab.height),
      right: Math.round(fab.right),
      bottom: Math.round(fab.bottom),
      opacity: Number(cs.opacity),
      zIndex: Number(cs.zIndex) || 0,
      railLeft: rail ? Math.round(rail.left) : innerWidth,
      vw: innerWidth,
      vh: innerHeight
    }
  })
  assert.equal(fabGeometry.width, 36)
  assert.equal(fabGeometry.height, 36)
  assert.equal(fabGeometry.opacity, 1, 'Visible locate FAB must render at full opacity 1')
  assert.ok(fabGeometry.zIndex >= 30, 'Locate FAB z-index must float cleanly above gallery cards: ' + JSON.stringify(fabGeometry))
  assert.ok(fabGeometry.right <= fabGeometry.railLeft + 1 && fabGeometry.right <= fabGeometry.vw && fabGeometry.bottom <= fabGeometry.vh, JSON.stringify(fabGeometry))

  // 3. Same-view locate: scroll back to top (far away), click FAB -> scrolls card #60 to viewport center + triggers pulse
  await scroller.evaluate(el => { el.scrollTop = 0 })
  await page.waitForTimeout(120)
  assert.equal(await scroller.evaluate(el => el.scrollTop), 0)
  await locateFab.click()
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-asset-card-id="60"]')
    const vp = document.querySelector('.cs-canvas-scroll')?.getBoundingClientRect()
    if (!card || !vp) return false
    const r = card.getBoundingClientRect()
    const cardCenter = (r.top + r.bottom) / 2
    const vpCenter = (vp.top + vp.bottom) / 2
    return Math.abs(cardCenter - vpCenter) < 120
  }, { timeout: 8_000 })
  const sameViewLocate = await page.evaluate(() => {
    const card = document.querySelector('[data-asset-card-id="60"]')
    const vp = document.querySelector('.cs-canvas-scroll').getBoundingClientRect()
    const r = card.getBoundingClientRect()
    return {
      scrollTop: Math.round(document.querySelector('.cs-canvas-scroll').scrollTop),
      pulse: card.getAttribute('data-locate-pulse'),
      centerDelta: Math.round(Math.abs(((r.top + r.bottom) / 2) - ((vp.top + vp.bottom) / 2)))
    }
  })
  assert.ok(sameViewLocate.scrollTop > 500, 'Expected deep scroll to card #60: ' + JSON.stringify(sameViewLocate))
  assert.equal(sameViewLocate.pulse, '1', 'Target card must receive locate pulse highlight')

  // 4. Cross-view locate: switch to 视频 (which does NOT contain image #60), click FAB -> switches back to 全部素材 & centers #60
  await page.locator('.cs-side-item', { hasText: '视频' }).first().click()
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 1)
  assert.equal(await locateFab.evaluate(el => el.classList.contains('visible')), true, 'Locate FAB must stay visible when inspected asset exists outside current view')
  await locateFab.click()
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-asset-card-id="60"]')
    const vp = document.querySelector('.cs-canvas-scroll')?.getBoundingClientRect()
    if (!card || !vp) return false
    const r = card.getBoundingClientRect()
    return Math.abs(((r.top + r.bottom) / 2) - ((vp.top + vp.bottom) / 2)) < 120
  }, { timeout: 8_000 })
  const crossViewLocate = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('.cs-gallery-card').length,
    pulse: document.querySelector('[data-asset-card-id="60"]')?.getAttribute('data-locate-pulse'),
    breadcrumb: document.querySelector('.cs-breadcrumb-trail')?.textContent?.trim()
  }))
  assert.ok(crossViewLocate.cardCount > 10 && crossViewLocate.pulse === '1', JSON.stringify(crossViewLocate))

  assert.deepEqual(errors, [])
  await page.close()
  console.log('HD_LONG_CARD_AND_LOCATE_FAB_BROWSER=PASS', JSON.stringify({ hdStats, fabGeometry, sameViewLocate, crossViewLocate }))
}

async function verifyDragCalmZeroFlickerAndResolutionArrange() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(14_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const base = server.resolvedUrls.local[0]

  await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.route('https://ir-media.local/**', route => route.fulfill(image))
  await page.addInitScript(() => {
    window.__IR_INITIAL_VIEW = 'all'
    window.savedPatches = []
    const assets = [
      { id: 1, path: 'X:/Mix/small_a.jpg', name: 'small_a.jpg', kind: 'image', extension: '.jpg', width: 640, height: 480, sizeBytes: 80_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000100000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_1&thumb=420&v=1' },
      { id: 2, path: 'X:/Mix/small_b.jpg', name: 'small_b.jpg', kind: 'image', extension: '.jpg', width: 640, height: 640, sizeBytes: 90_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000099000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_2&thumb=420&v=1' },
      { id: 3, path: 'X:/Mix/small_c.jpg', name: 'small_c.jpg', kind: 'image', extension: '.jpg', width: 720, height: 960, sizeBytes: 120_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000098000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_3&thumb=420&v=1' },
      { id: 4, path: 'X:/Mix/hero_4k_wide.jpg', name: 'hero_4k_wide.jpg', kind: 'image', extension: '.jpg', width: 3840, height: 2160, sizeBytes: 6_400_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000097000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_4&thumb=420&v=1' },
      { id: 5, path: 'X:/Mix/hero_3k_tall.jpg', name: 'hero_3k_tall.jpg', kind: 'image', extension: '.jpg', width: 2160, height: 3240, sizeBytes: 5_200_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000096000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_5&thumb=420&v=1' },
      { id: 6, path: 'X:/Mix/hero_2k_sq.jpg', name: 'hero_2k_sq.jpg', kind: 'image', extension: '.jpg', width: 2400, height: 2400, sizeBytes: 4_100_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000095000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_6&thumb=420&v=1' },
      { id: 7, path: 'X:/Mix/mid_1080p.jpg', name: 'mid_1080p.jpg', kind: 'image', extension: '.jpg', width: 1920, height: 1080, sizeBytes: 1_500_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000094000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_7&thumb=420&v=1' },
      { id: 8, path: 'X:/Mix/mid_portrait.jpg', name: 'mid_portrait.jpg', kind: 'image', extension: '.jpg', width: 1080, height: 1920, sizeBytes: 1_300_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000093000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_8&thumb=420&v=1' },
      { id: 9, path: 'X:/Mix/clip_wide.mp4', name: 'clip_wide.mp4', kind: 'video', extension: '.mp4', width: 3840, height: 900, sizeBytes: 7_500_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000092000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_9&thumb=420&v=1' },
      { id: 10, path: 'X:/Mix/small_d.jpg', name: 'small_d.jpg', kind: 'image', extension: '.jpg', width: 512, height: 512, sizeBytes: 60_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000091000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=mix_10&thumb=420&v=1' }
    ]
    const folders = [{ id: 1, name: 'Mix', icon: 'folder', color: '#d99b43', linkedFolderId: 1, count: assets.length, rootPath: 'X:/Mix' }]
    const handlers = []
    const reply = (id, result) => queueMicrotask(() => handlers.forEach(l => l({ data: { id, result } })))
    window.chrome.webview = {
      addEventListener(_, listener) { handlers.push(listener) },
      postMessage({ id, method, args }) {
        if (!id) return
        if (method === 'saveUiSettings') {
          window.savedPatches.push(args)
          reply(id, true)
          return
        }
        const result = method === 'getSnapshot' ? {
          assets, folders, subfolders: [],
          promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [], recentAssetPaths: [],
          counts: { all: assets.length, image: 9, video: 1, audio: 0, favorite: 0, trash: 0, untagged: assets.length },
          theme: 'dark', uiPreferences: { leftSidebarWidth: 196, rightInspectorWidth: 256, thumbnailSize: 200 }
        } : method === 'getUiSettings' ? { sortMode: 'custom' } : null
        reply(id, result)
      }
    }
  })

  await page.goto(base + 'batch-one-browser?view=gallery', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('.cs-gallery-card')]
    return cards.length === 10 && cards.every(c => c.querySelector('img[data-thumb-ready="1"]')?.naturalWidth > 0)
  })
  // Let initial view-enter / stagger animation settle before sampling static card coordinates
  await page.waitForTimeout(440)

  // Record original DOM nodes & sibling <img> references + watch for any flash/opacity dip/DOM detachment during drag
  await page.evaluate(() => {
    const stage = document.querySelector('.cs-masonry-stage')
    window.__dragChecks = { imgRecreated: 0, greyOpacityDip: 0, placeholderRevert: 0, domRemoved: 0 }
    window.__origImgs = new Map()
    for (const card of stage.querySelectorAll('.cs-gallery-card')) {
      const id = card.dataset.assetCardId
      const img = card.querySelector('img[data-thumb-ready="1"]')
      if (id && img) window.__origImgs.set(id, img)
    }
    const obs = new MutationObserver(records => {
      for (const rec of records) {
        for (const removed of rec.removedNodes) {
          if (removed instanceof HTMLElement && removed.classList.contains('cs-gallery-card')) {
            window.__dragChecks.domRemoved++
          }
        }
      }
      for (const [id, origImg] of window.__origImgs) {
        if (id === '1') continue
        const card = stage.querySelector(`.cs-gallery-card[data-asset-card-id="${id}"]`)
        if (!card) { window.__dragChecks.domRemoved++; continue }
        const curImg = card.querySelector('img[data-thumb-ready="1"]')
        if (!curImg || curImg !== origImg) window.__dragChecks.imgRecreated++
        if (!curImg || !curImg.complete || curImg.naturalWidth === 0) window.__dragChecks.placeholderRevert++
        if (Number(getComputedStyle(card).opacity) < 0.99) window.__dragChecks.greyOpacityDip++
      }
    })
    obs.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'data-thumb-ready'] })
    window.__stopDragObs = () => obs.disconnect()
  })

  const card1Before = await page.locator('[data-asset-card-id="1"]').boundingBox()
  const card2Before = await page.locator('[data-asset-card-id="2"]').boundingBox()
  assert.ok(card1Before && card2Before)

  // Start dragging card #1
  await page.mouse.move(card1Before.x + card1Before.width * 0.5, card1Before.y + card1Before.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(card1Before.x + card1Before.width * 0.5 + 14, card1Before.y + card1Before.height * 0.5, { steps: 3 })
  await page.locator('[data-drag-ghost="true"]').waitFor()

  // 1) Immediate responsive reorder: entering neighbor (even at 12% inside card) triggers live preview & 240ms GPU FLIP within <= 50ms (30ms dwell)
  await page.mouse.move(card2Before.x + card2Before.width * 0.14, card2Before.y + card2Before.height * 0.5, { steps: 2 })
  await page.waitForTimeout(50)
  const flipMetrics = await page.evaluate(() => {
    const card2 = document.querySelector('[data-asset-card-id="2"]')
    const placeholder = document.querySelector('.cs-drop-placeholder')
    const anims = card2 ? card2.getAnimations().map(a => ({
      duration: Number(a.effect?.getTiming?.().duration ?? 0),
      easing: String(a.effect?.getTiming?.().easing ?? ''),
      keyframes: a.effect?.getKeyframes?.() ?? []
    })) : []
    const col2 = card2?.getAttribute('data-col')
    const opacity2 = card2 ? Number(getComputedStyle(card2).opacity) : 0
    return { anims, col2, opacity2, hasPlaceholder: Boolean(placeholder) }
  })
  assert.equal(flipMetrics.hasPlaceholder, true, 'Drop placeholder must appear immediately within <= 50ms')
  assert.ok(flipMetrics.anims.some(a => a.duration >= 220 && a.duration <= 260), 'Expected ~240ms WAAPI FLIP on displaced neighbor within <= 50ms: ' + JSON.stringify(flipMetrics))
  assert.equal(flipMetrics.opacity2, 1, 'Displaced neighbor must stay opacity 1 during drag')

  await page.mouse.up()
  await page.waitForTimeout(320)
  const dragIntegrity = await page.evaluate(() => {
    window.__stopDragObs?.()
    return window.__dragChecks
  })
  assert.deepEqual(dragIntegrity, { imgRecreated: 0, greyOpacityDip: 0, placeholderRevert: 0, domRemoved: 0 },
    'Dragging must cause ZERO sibling unmount, img recreation, grey opacity dip or placeholder revert: ' + JSON.stringify(dragIntegrity))

  // 3) Resolution-first editorial arrange (strict cap: colSpan<=2, rowSpan<=6, 2-col<=4 rows) + Undo
  const beforeArrangeRects = await page.evaluate(() => {
    const out = {}
    for (const c of document.querySelectorAll('.cs-gallery-card')) {
      const r = c.getBoundingClientRect()
      out[c.dataset.assetCardId] = { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) }
    }
    return out
  })

  // Open arrange popover & click "按分辨率智能重排（大图前置）"
  await page.getByRole('button', { name: '整理画廊' }).click()
  const smartBtn = page.getByRole('menuitem', { name: /按分辨率智能重排/ })
  await smartBtn.waitFor()
  await smartBtn.click()
  await page.waitForTimeout(420)

  const afterArrange = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.cs-gallery-card')].map(c => {
      const r = c.getBoundingClientRect()
      return { id: c.dataset.assetCardId, w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) }
    })
    const byId = Object.fromEntries(cards.map(c => [c.id, c]))
    const distinctWidths = new Set(cards.map(c => Math.round(c.w / 20) * 20)).size
    const distinctHeights = new Set(cards.map(c => Math.round(c.h / 20) * 20)).size
    const savedLayouts = [...window.savedPatches].reverse().find(p => p?.bentoLayoutsV2)?.bentoLayoutsV2?.sizes ?? {}
    return { byId, distinctWidths, distinctHeights, savedLayouts, undoVisible: Boolean(document.querySelector('.cs-gallery-arrange-toast button')) }
  })
  assert.equal(afterArrange.undoVisible, true, 'Undo toast must appear after resolution arrange')
  assert.ok(afterArrange.byId['4'].w > afterArrange.byId['1'].w * 1.6, '4K wide hero must become a 2-col wide card: ' + JSON.stringify(afterArrange.byId))
  assert.ok(afterArrange.byId['4'].top <= afterArrange.byId['10'].top, '4K hero must rank ahead of small 512x512 card: ' + JSON.stringify(afterArrange.byId))
  assert.ok(afterArrange.distinctWidths >= 2 && afterArrange.distinctHeights >= 3, 'Editorial arrange must create varied widths & heights: ' + JSON.stringify(afterArrange))
  assert.ok(afterArrange.byId['9'].h >= 120, 'Ultra-wide video card must preserve >= 120px height after arrange')
  for (const [id, sz] of Object.entries(afterArrange.savedLayouts)) {
    if (!sz) continue
    assert.ok(sz.colSpan <= 2 && sz.rowSpan <= 6 && !(sz.colSpan === 2 && sz.rowSpan >= 5),
      `Saved layout for card ${id} violated editorial cap: ${JSON.stringify(sz)}`)
  }
  assert.equal(afterArrange.savedLayouts['5']?.colSpan, 1, '3K portrait hero must stay 1-col tall (1x5 or 1x6)')
  assert.ok(afterArrange.savedLayouts['4']?.colSpan === 2 && afterArrange.savedLayouts['4']?.rowSpan <= 4,
    '4K wide hero must stay <= 2x4: ' + JSON.stringify(afterArrange.savedLayouts['4']))
  assert.ok(afterArrange.savedLayouts['6']?.colSpan === 2 && afterArrange.savedLayouts['6']?.rowSpan <= 4,
    '2.4K square hero must stay <= 2x4: ' + JSON.stringify(afterArrange.savedLayouts['6']))

  // Click Undo and verify sizes/positions restore cleanly
  await page.locator('.cs-gallery-arrange-toast button', { hasText: '撤销' }).click()
  await page.waitForTimeout(420)
  const afterUndoHeroW = await page.locator('[data-asset-card-id="4"]').evaluate(el => Math.round(el.getBoundingClientRect().width))
  assert.ok(Math.abs(afterUndoHeroW - beforeArrangeRects['4'].w) <= 6, `Undo must restore card #4 width (${afterUndoHeroW} vs ${beforeArrangeRects['4'].w})`)

  assert.deepEqual(errors, [])
  await page.close()
  console.log('DRAG_CALM_ZERO_FLICKER_AND_RESOLUTION_ARRANGE=PASS', JSON.stringify({ flipDuration: flipMetrics.anims[0]?.duration, dragIntegrity, afterArrangeSummary: { heroW: afterArrange.byId['4'].w, smallW: afterArrange.byId['1'].w, distinctWidths: afterArrange.distinctWidths, distinctHeights: afterArrange.distinctHeights } }))
}

function findLocalFfmpeg() {
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    const packages = join(localAppData, 'Microsoft', 'WinGet', 'Packages')
    if (existsSync(packages)) {
      for (const pkg of readdirSync(packages).filter(n => n.startsWith('Gyan.FFmpeg')).sort().reverse()) {
        const pkgDir = join(packages, pkg)
        for (const sub of readdirSync(pkgDir).filter(n => n.startsWith('ffmpeg-')).sort().reverse()) {
          const exe = join(pkgDir, sub, 'bin', 'ffmpeg.exe')
          if (existsSync(exe)) return exe
        }
      }
    }
  }
  return 'ffmpeg'
}

function buildSeekableMp4Fixture(scratchDir) {
  const outPath = resolve(scratchDir, 'hover-scrub-fixture.mp4')
  const ffmpeg = findLocalFfmpeg()
  execFileSync(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=3:size=160x120:rate=15',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-g', '15', '-movflags', '+faststart',
    outPath
  ], { timeout: 15_000 })
  return readFileSync(outPath)
}

async function verifyVideoGalleryStabilityAndLabels() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(14_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const base = server.resolvedUrls.local[0]

  const mp4Bytes = buildSeekableMp4Fixture(scratch)
  const rawVideoRequests = []
  await page.route(url => url.pathname === '/batch-one-browser', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.route('https://ir-media.local/**', route => {
    const url = new URL(route.request().url())
    if (!url.searchParams.has('thumb') && !url.searchParams.has('hd')) {
      rawVideoRequests.push(url.searchParams.get('path') ?? url.href)
      const rangeHeader = route.request().headers()['range']
      const total = mp4Bytes.length
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [sStr, eStr] = rangeHeader.slice(6).split('-', 2)
        const start = sStr ? Number(sStr) : Math.max(0, total - Number(eStr))
        const end = eStr ? Math.min(total - 1, Number(eStr)) : total - 1
        const slice = mp4Bytes.subarray(start, end + 1)
        return route.fulfill({
          status: 206,
          contentType: 'video/mp4',
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(slice.length),
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Access-Control-Allow-Origin': '*'
          },
          body: slice
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'video/mp4',
        headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(total), 'Access-Control-Allow-Origin': '*' },
        body: mp4Bytes
      })
    }
    return route.fulfill(image)
  })

  await page.addInitScript(() => {
    window.__IR_INITIAL_VIEW = 'video'
    const assets = [
      { id: 101, path: 'X:/Videos/phone_1080x2400.mp4', name: 'phone_1080x2400.mp4', kind: 'video', extension: '.mp4', width: 1080, height: 2400, sizeBytes: 120_000_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000100000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=vid_101&thumb=420&v=1' },
      { id: 102, path: 'X:/Videos/phone_4k_portrait.mp4', name: 'phone_4k_portrait.mp4', kind: 'video', extension: '.mp4', width: 2160, height: 3840, sizeBytes: 164_000_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000099000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=vid_102&thumb=420&v=1' },
      { id: 103, path: 'X:/Videos/screen_1440p.mp4', name: 'screen_1440p.mp4', kind: 'video', extension: '.mp4', width: 1440, height: 2560, sizeBytes: 85_000_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000098000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=vid_103&thumb=420&v=1' },
      { id: 104, path: 'X:/Videos/clip_720p.mp4', name: 'clip_720p.mp4', kind: 'video', extension: '.mp4', width: 720, height: 1280, sizeBytes: 24_000_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000097000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=vid_104&thumb=420&v=1' },
      { id: 105, path: 'X:/Videos/clip_4k_land.mp4', name: 'clip_4k_land.mp4', kind: 'video', extension: '.mp4', width: 3840, height: 2160, sizeBytes: 150_000_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000096000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=vid_105&thumb=420&v=1' },
      { id: 106, path: 'X:/Videos/clip_1080p_land.mp4', name: 'clip_1080p_land.mp4', kind: 'video', extension: '.mp4', width: 1920, height: 1080, sizeBytes: 45_000_000, folderId: 1, favorite: false, hidden: false, modifiedAt: 1700000095000, timeCalibrated: true, tags: [], thumbUrl: 'https://ir-media.local/asset?path=vid_106&thumb=420&v=1' }
    ]
    const folders = [{ id: 1, name: 'Videos', icon: 'folder', color: '#d99b43', linkedFolderId: 1, count: assets.length, rootPath: 'X:/Videos' }]
    const handlers = []
    const reply = (id, result) => queueMicrotask(() => handlers.forEach(l => l({ data: { id, result } })))
    window.chrome.webview = {
      addEventListener(_, listener) { handlers.push(listener) },
      postMessage({ id, method }) {
        if (!id) return
        const result = method === 'getSnapshot' ? {
          assets, folders, subfolders: [],
          promptGroups: [], prompts: [], models: [], workflows: [], comfyAssetPaths: [], recentAssetPaths: [],
          counts: { all: assets.length, image: 0, video: assets.length, audio: 0, favorite: 0, trash: 0, untagged: assets.length },
          theme: 'dark', uiPreferences: { leftSidebarWidth: 196, rightInspectorWidth: 256, thumbnailSize: 200 }
        } : method === 'getUiSettings' ? {} : null
        reply(id, result)
      }
    }
  })

  await page.goto(base + 'batch-one-browser?view=gallery', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('.cs-gallery-card')]
    return cards.length === 6 && cards.every(c => c.querySelector('img[data-thumb-ready="1"]')?.naturalWidth > 0)
  })
  await page.waitForTimeout(360)

  // 1) Static video gallery must mount ZERO <video> nodes and issue ZERO raw video stream requests
  const staticCheck = await page.evaluate(() => ({
    videoCount: document.querySelectorAll('.cs-masonry-stage video').length,
    docVideoCount: document.querySelectorAll('video').length,
    badge101: document.querySelector('[data-asset-card-id="101"] .cs-card-badges .cs-badge')?.textContent?.trim() ?? null,
    badge102: document.querySelector('[data-asset-card-id="102"] .cs-card-badges .cs-badge')?.textContent?.trim() ?? null,
    badge103: document.querySelector('[data-asset-card-id="103"] .cs-card-badges .cs-badge')?.textContent?.trim() ?? null,
    badge104: document.querySelector('[data-asset-card-id="104"] .cs-card-badges .cs-badge')?.textContent?.trim() ?? null,
    badge105: document.querySelector('[data-asset-card-id="105"] .cs-card-badges .cs-badge')?.textContent?.trim() ?? null
  }))
  assert.equal(staticCheck.videoCount, 0, 'Static video gallery must have 0 <video> elements: ' + JSON.stringify(staticCheck))
  assert.equal(staticCheck.docVideoCount, 0, 'Document must have 0 idle <video> elements: ' + JSON.stringify(staticCheck))
  assert.equal(rawVideoRequests.length, 0, 'Idle video gallery must make 0 raw video requests')
  // 2) Short-edge resolution badge verification: 1080x2400 must be 1080p, NOT 1440p
  assert.equal(staticCheck.badge101, '1080p', '1080x2400 portrait recording must be labeled 1080p, not 1440p')
  assert.equal(staticCheck.badge102, '4K')
  assert.equal(staticCheck.badge103, '1440p')
  assert.equal(staticCheck.badge104, '720p')
  assert.equal(staticCheck.badge105, '4K')

  // Observe max simultaneous <video> count across rapid sweeps & hover handoffs
  await page.evaluate(() => {
    window.__maxGalleryVideos = 0
    const stage = document.querySelector('.cs-masonry-stage')
    const obs = new MutationObserver(() => {
      window.__maxGalleryVideos = Math.max(window.__maxGalleryVideos, stage.querySelectorAll('video').length)
    })
    obs.observe(stage, { subtree: true, childList: true })
    window.__stopVideoObs = () => obs.disconnect()
  })

  // 3) Rapid sweep across 4 video cards (< 180ms each) must NOT mount any <video>
  for (const id of [101, 102, 103, 104]) {
    const box = await page.locator(`[data-asset-card-id="${id}"]`).boundingBox()
    assert.ok(box)
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 2 })
    await page.waitForTimeout(65)
  }
  await page.mouse.move(10, 10)
  await page.waitForTimeout(60)
  const afterRapidSweep = await page.evaluate(() => ({
    current: document.querySelectorAll('.cs-masonry-stage video').length,
    maxSeen: window.__maxGalleryVideos
  }))
  assert.equal(afterRapidSweep.current, 0, 'Rapid sweep (<180ms) must mount 0 <video> nodes')
  assert.equal(afterRapidSweep.maxSeen, 0, 'Rapid sweep (<180ms) must never spawn transient <video> nodes')
  assert.equal(rawVideoRequests.length, 0, 'Rapid sweep (<180ms) must trigger 0 video stream requests')

  // 4) Hovering >= 180ms mounts strictly 1 active <video> that reaches readyState >= 2, becomes visible & plays
  const card1 = page.locator('[data-asset-card-id="101"]')
  const box1 = await card1.boundingBox()
  const box2 = await page.locator('[data-asset-card-id="102"]').boundingBox()
  assert.ok(box1 && box2)
  await page.mouse.move(box1.x + box1.width * 0.5, box1.y + box1.height * 0.45)
  await page.waitForTimeout(230)
  await page.waitForFunction(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    return Boolean(v && v.readyState >= 2 && v.dataset.ready === 'true' && getComputedStyle(v).visibility === 'visible' && Number(getComputedStyle(v).opacity) >= 0.95 && !v.paused)
  }, { timeout: 6_000 })
  const hoverPlayState = await page.evaluate(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    const media = v?.closest('.cs-card-media')
    const img = media?.querySelector('img')
    return {
      count: document.querySelectorAll('.cs-masonry-stage video').length,
      readyState: v?.readyState ?? 0,
      readyAttr: v?.dataset.ready ?? null,
      visibility: v ? getComputedStyle(v).visibility : null,
      opacity: v ? Number(getComputedStyle(v).opacity) : 0,
      videoZ: v ? Number(getComputedStyle(v).zIndex) || 0 : 0,
      imgZ: img ? Number(getComputedStyle(img).zIndex) || 0 : 0,
      paused: Boolean(v?.paused),
      duration: Number(v?.duration ?? 0)
    }
  })
  assert.equal(hoverPlayState.count, 1)
  assert.ok(hoverPlayState.videoZ > hoverPlayState.imgZ && hoverPlayState.opacity > 0.9,
    'Hover preview video must render above static thumbnail with opacity 1: ' + JSON.stringify(hoverPlayState))
  assert.ok(hoverPlayState.readyState >= 2 && hoverPlayState.visibility === 'visible' && !hoverPlayState.paused && hoverPlayState.duration >= 2.5,
    'Hover preview video must become visible and actively play: ' + JSON.stringify(hoverPlayState))

  // 5) Scrubbing along bottom progress rail (25% -> 65%) seeks preview <video>.currentTime accurately
  const scrubZone = card1.locator('.cs-card-scrub-zone')
  const scrubBox = await scrubZone.boundingBox()
  assert.ok(scrubBox && scrubBox.width > 20)

  await page.mouse.move(scrubBox.x + scrubBox.width * 0.25, scrubBox.y + scrubBox.height * 0.5, { steps: 3 })
  await page.waitForFunction(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    return Boolean(v && !v.seeking && v.duration > 0 && Math.abs(v.currentTime - v.duration * 0.25) < 0.35)
  }, { timeout: 5_000 })
  const scrubAt25 = await page.evaluate(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    const timecode = document.querySelector('[data-asset-card-id="101"] .cs-scrub-timecode')?.textContent?.trim() ?? ''
    return { currentTime: Number(v?.currentTime ?? -1), visibility: v ? getComputedStyle(v).visibility : null, timecode }
  })

  await page.mouse.move(scrubBox.x + scrubBox.width * 0.65, scrubBox.y + scrubBox.height * 0.5, { steps: 3 })
  await page.waitForFunction(prevTime => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    return Boolean(v && !v.seeking && v.duration > 0 && v.currentTime > prevTime + 0.5 && Math.abs(v.currentTime - v.duration * 0.65) < 0.35)
  }, scrubAt25.currentTime, { timeout: 5_000 })
  const scrubAt65 = await page.evaluate(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    const timecode = document.querySelector('[data-asset-card-id="101"] .cs-scrub-timecode')?.textContent?.trim() ?? ''
    return { currentTime: Number(v?.currentTime ?? -1), visibility: v ? getComputedStyle(v).visibility : null, timecode }
  })
  assert.equal(scrubAt25.visibility, 'visible')
  assert.equal(scrubAt65.visibility, 'visible')
  assert.ok(scrubAt65.currentTime > scrubAt25.currentTime + 0.5,
    `Scrubbing 25% -> 65% must advance currentTime (${scrubAt25.currentTime} -> ${scrubAt65.currentTime})`)

  // Rapid burst scrub across 10 positions ending at 80% must converge cleanly on 80% without decoder backlog
  const rapidStart = Date.now()
  for (const r of [0.15, 0.3, 0.45, 0.2, 0.55, 0.72, 0.35, 0.62, 0.76, 0.8]) {
    await page.mouse.move(scrubBox.x + scrubBox.width * r, scrubBox.y + scrubBox.height * 0.5)
  }
  await page.waitForFunction(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    return Boolean(v && !v.seeking && v.duration > 0 && Math.abs(v.currentTime - v.duration * 0.8) < 0.35)
  }, { timeout: 5_000 })
  const rapidScrubMs = Date.now() - rapidStart
  assert.ok(rapidScrubMs < 2500, `Rapid 10-point scrub burst should settle promptly, took ${rapidScrubMs}ms`)

  // Moving back from bottom rail to card body resumes hover preview playback
  await page.mouse.move(box1.x + box1.width * 0.5, box1.y + box1.height * 0.4)
  await page.waitForFunction(() => {
    const v = document.querySelector('.cs-masonry-stage video[data-hover-preview-video="1"]')
    return Boolean(v && !v.paused)
  }, { timeout: 4_000 })

  // 6) Switching to card #2 keeps max simultaneous <video> <= 1; leaving destroys immediately
  await page.mouse.move(box2.x + box2.width * 0.5, box2.y + box2.height * 0.5)
  await page.waitForTimeout(240)
  const countOnCard2 = await page.locator('.cs-masonry-stage video[data-hover-preview-video="1"]').count()
  assert.equal(countOnCard2, 1, 'Hovering next card >= 300ms must keep strictly 1 active <video>')

  // Leave card -> immediate release & destroy
  await page.mouse.move(8, 8)
  await page.waitForTimeout(45)
  const afterLeave = await page.evaluate(() => {
    window.__stopVideoObs?.()
    return {
      remaining: document.querySelectorAll('.cs-masonry-stage video').length,
      maxActive: window.__maxGalleryVideos
    }
  })
  assert.equal(afterLeave.remaining, 0, 'Leaving video card must immediately destroy & release <video>')
  assert.ok(afterLeave.maxActive <= 1, 'Global concurrent gallery <video> count must NEVER exceed 1, got ' + afterLeave.maxActive)

  // 7) Floating pill volume persistence across reload (adjust -> saveUiSettings -> reload -> restore 0.35)
  const savedHostSettings = { current: {} }
  await page.exposeFunction('__persistMockUiSettings', patch => {
    savedHostSettings.current = { ...savedHostSettings.current, ...patch }
  })
  await page.exposeFunction('__readMockUiSettings', () => savedHostSettings.current)
  await page.addInitScript(() => {
    const orig = window.chrome?.webview?.postMessage
    if (!orig) return
    const handlers = []
    const origAdd = window.chrome.webview.addEventListener.bind(window.chrome.webview)
    window.chrome.webview.addEventListener = (type, listener) => {
      handlers.push(listener)
      return origAdd(type, listener)
    }
    window.chrome.webview.postMessage = msg => {
      if (msg?.method === 'saveUiSettings' && msg.args) {
        void window.__persistMockUiSettings(msg.args).then(() => {
          handlers.forEach(l => l({ data: { id: msg.id, result: true } }))
        })
        return
      }
      if (msg?.method === 'getUiSettings') {
        void window.__readMockUiSettings().then(saved => {
          handlers.forEach(l => l({ data: { id: msg.id, result: saved } }))
        })
        return
      }
      return orig.call(window.chrome.webview, msg)
    }
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 6)
  // Click bottom scrub zone of video card to launch inline video + FloatingPillMediaPlayer
  await page.locator('[data-asset-card-id="101"] .cs-card-scrub-zone').click()
  const volSlider = page.locator('input.cs-mini-volume')
  await volSlider.waitFor({ state: 'visible', timeout: 6_000 })
  await volSlider.fill('0.35')
  await page.waitForTimeout(450)
  assert.equal(savedHostSettings.current?.mediaPlayer?.volume, 0.35,
    'Adjusting pill volume must persist mediaPlayer.volume=0.35 via saveUiSettings')
  assert.equal(savedHostSettings.current?.mediaPlayer?.muted, false)
  // Reload and relaunch inline video -> slider & <video>.volume must restore 0.35
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 6)
  await page.waitForTimeout(200)
  await page.locator('[data-asset-card-id="101"] .cs-card-scrub-zone').click()
  await volSlider.waitFor({ state: 'visible', timeout: 6_000 })
  const restoredVol = await page.evaluate(() => {
    const slider = document.querySelector('input.cs-mini-volume')
    const vid = document.querySelector('.cs-masonry-stage video')
    return { sliderVal: Number(slider?.value ?? -1), videoVol: Number(vid?.volume ?? -1), videoMuted: Boolean(vid?.muted) }
  })
  assert.ok(Math.abs(restoredVol.sliderVal - 0.35) < 0.005, 'Restored slider must equal 0.35: ' + JSON.stringify(restoredVol))
  assert.ok(Math.abs(restoredVol.videoVol - 0.35) < 0.005 && !restoredVol.videoMuted,
    'Restored media element volume must equal 0.35: ' + JSON.stringify(restoredVol))

  assert.deepEqual(errors, [])
  await page.close()
  console.log('VIDEO_GALLERY_STABILITY_AND_LABELS=PASS', JSON.stringify({ staticCheck, hoverPlayState, scrubAt25, scrubAt65, afterLeave, restoredVol, rawRequestCount: rawVideoRequests.length }))
}
