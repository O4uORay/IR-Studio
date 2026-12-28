import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const [playwrightModule, edgePath, scratchArg] = process.argv.slice(2)
const scratch = resolve(scratchArg)
const scratchRoot = resolve('../../.tmp-test')
if (!scratch.startsWith(scratchRoot + '\\')) throw Error('Use a fresh project .tmp-test subdirectory')
await mkdir(scratch, { recursive: true })

function readdirSyncSafe(dir) {
  try { return readdirSync(dir) } catch { return [] }
}

function findFfmpeg() {
  const localApp = process.env.LOCALAPPDATA ?? ''
  const packages = join(localApp, 'Microsoft', 'WinGet', 'Packages')
  try {
    if (existsSync(packages)) {
      const pkgs = readdirSyncSafe(packages).filter(n => n.startsWith('Gyan.FFmpeg'))
      for (const pkg of pkgs) {
        const sub = join(packages, pkg)
        for (const inst of readdirSyncSafe(sub).filter(n => n.startsWith('ffmpeg-'))) {
          const exe = join(sub, inst, 'bin', 'ffmpeg.exe')
          if (existsSync(exe)) return exe
        }
      }
    }
  } catch { /* ignore */ }
  return null
}

const ffmpegPath = findFfmpeg()
const sampleMp4Path = join(scratch, 'synthetic-ep.mp4')
const samplePortraitMp4Path = join(scratch, 'synthetic-portrait.mp4')
if (!ffmpegPath) throw new Error('FFmpeg not found for generating synthetic MP4 fixture')
execFileSync(ffmpegPath, [
  '-nostdin', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'testsrc=duration=6:size=320x180:rate=24',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
  sampleMp4Path
], { stdio: 'ignore' })
execFileSync(ffmpegPath, [
  '-nostdin', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'testsrc=duration=4:size=180x320:rate=24',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
  samplePortraitMp4Path
], { stdio: 'ignore' })
const sampleMp4Buffer = await readFile(sampleMp4Path)
const samplePortraitMp4Buffer = await readFile(samplePortraitMp4Path)

// Minimal valid 1x1 GIF89a bytes
const sampleGifBuffer = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

const { chromium } = await import(pathToFileURL(playwrightModule).href)
let server, browser, page

try {
  server = await createServer({
    configFile: false,
    cacheDir: join(scratch, 'vite-cache'),
    logLevel: 'error',
    oxc: { jsx: { runtime: 'automatic' } },
    server: { host: '127.0.0.1', port: 0, open: false }
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const profile = join(scratch, 'edge-profile')
  browser = await chromium.launchPersistentContext(profile, {
    timeout: 20000,
    executablePath: edgePath,
    headless: true,
    chromiumSandbox: true,
    viewport: { width: 1400, height: 820 },
    env: { ...process.env, TEMP: scratch, TMP: scratch }
  })
  page = await browser.newPage()
  // Exercise the exact embedded production bundle when supplied by the release checks.
  const bundle = process.env.IR_SMOKE_WEB_HTML
  if (bundle) await page.route(url + '**', route => route.request().isNavigationRequest()
    ? route.fulfill({ path: bundle, contentType: 'text/html; charset=utf-8' })
    : route.continue())
  page.setDefaultTimeout(10000)

  await page.addInitScript(() => {
    // Seed persisted shared mediaPlayer volume (0.42) before launch
    localStorage.setItem('test-host-ui', JSON.stringify({
      mediaPlayer: { volume: 0.42, muted: false }
    }))

    // Generate 514 episodes total (ep01..ep514) to verify 500+ episode instant jump without smooth scroll chase
    const extraEpisodes = Array.from({ length: 512 }, (_, idx) => {
      const num = idx + 3
      const ep = String(num).padStart(3, '0')
      return {
        id: 20 + idx,
        path: `X:\\Media\\Anime.S01E${ep}.mp4`,
        name: `Anime.S01E${ep}.mp4`,
        kind: 'video',
        extension: '.mp4',
        width: 320,
        height: 180,
        sizeBytes: 500000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000000000 - idx,
        thumbUrl: `https://ir-media.local/asset?path=ep${ep}&thumb=420`
      }
    })

    const assets = [
      {
        id: 1,
        path: 'X:\\Media\\photo.png',
        name: 'photo.png',
        kind: 'image',
        extension: '.png',
        width: 800,
        height: 600,
        sizeBytes: 120000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000001000,
        thumbUrl: 'https://ir-media.local/asset?path=photo&thumb=420'
      },
      {
        id: 2,
        path: 'X:\\Media\\no-cover-song.mp3',
        name: 'no-cover-song.mp3',
        kind: 'audio',
        extension: '.mp3',
        sizeBytes: 3400000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000002000
      },
      {
        id: 3,
        path: 'X:\\Media\\loop-meme.gif',
        name: 'loop-meme.gif',
        kind: 'image',
        extension: '.gif',
        width: 240,
        height: 240,
        sizeBytes: 180000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000003000,
        thumbUrl: 'https://ir-media.local/asset?path=loopgif&thumb=420&v=1'
      },
      {
        id: 4,
        path: 'X:\\Media\\Anime.S01E01.mp4',
        name: 'Anime.S01E01.mp4',
        kind: 'video',
        extension: '.mp4',
        width: 320,
        height: 180,
        sizeBytes: 500000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000004000,
        thumbUrl: 'https://ir-media.local/asset?path=ep01&thumb=420'
      },
      {
        id: 5,
        path: 'X:\\Media\\Anime.S01E02.mp4',
        name: 'Anime.S01E02.mp4',
        kind: 'video',
        extension: '.mp4',
        width: 320,
        height: 180,
        sizeBytes: 505000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000005000,
        thumbUrl: 'https://ir-media.local/asset?path=ep02&thumb=420'
      },
      {
        id: 6,
        path: 'X:\\Media\\Portrait.S01E01.mp4',
        name: 'Portrait.S01E01.mp4',
        kind: 'video',
        extension: '.mp4',
        width: 180,
        height: 320,
        sizeBytes: 420000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000006000,
        thumbUrl: 'https://ir-media.local/asset?path=portrait01&thumb=420'
      },
      ...extraEpisodes
    ]
    const makeSnapshot = () => ({
      assets: [...assets],
      folders: [{ id: 1, path: 'X:\\Media', name: 'Media', count: assets.length, linkedFolderId: 1 }],
      subfolders: [],
      promptGroups: [],
      prompts: [],
      models: [],
      workflows: [],
      comfyAssetPaths: [],
      recentAssetPaths: [],
      recentViews: [],
      counts: {
        all: assets.length,
        image: assets.filter(a => a.kind === 'image').length,
        video: assets.filter(a => a.kind === 'video').length,
        audio: assets.filter(a => a.kind === 'audio').length,
        favorite: 0,
        trash: 0,
        untagged: assets.length
      },
      theme: 'dark',
      uiPreferences: { thumbnailSize: 190 }
    })
    window.__TEST_CALLS__ = {
      screenshots: [],
      gifExports: [],
      uiPatches: [],
      standaloneViewerOpens: [],
      subtitleLookups: [],
      fullscreen: [],
      work: [],
      windowDrags: 0
    }
    const handlers = []
    let hostWork = false
    let hostFullscreen = false
    window.dismissTestViewer = () => handlers.forEach(fn => fn({ data: { event: 'viewerClosed' } }))
    window.chrome = {
      webview: {
        addEventListener(_, fn) { handlers.push(fn) },
        postMessage({ id, method, args: payload }) {
          const asset = assets.find(a => a.path === payload?.path)
          let result = null
          let error = null
          if (method === 'getSnapshot' || method === 'refreshSnapshot') result = makeSnapshot()
          else if (method === 'desktopWidgets') result = {hidden:false,items:[]}
          else if (method === 'videoOutput' && payload.action === 'list') result = []
          else if (method === 'getAsset' && asset) {
            result = {
              ...asset,
              previewUrl: asset.kind === 'video' ? `https://ir-media.local/video/${asset.id}.mp4` : asset.thumbUrl
            }
          } else if (method === 'openMediaViewer') {
            window.__TEST_CALLS__.standaloneViewerOpens.push(payload)
            result = true
          } else if (method === 'viewerWorkArea') {
            hostWork = payload.fullscreen
            hostFullscreen = false
            window.__TEST_CALLS__.work.push(hostWork)
            result = { fullscreen: false, isMaximized: hostWork, canResize: !hostWork }
          } else if (method === 'windowGetState') {
            result = { fullscreen: hostFullscreen, isMaximized: hostFullscreen || hostWork, canResize: !hostFullscreen && !hostWork }
          } else if (method === 'setWindowFullscreen') {
            hostFullscreen = payload.fullscreen
            window.__TEST_CALLS__.fullscreen.push(hostFullscreen)
            result = { fullscreen: hostFullscreen, isMaximized: hostFullscreen || hostWork, canResize: !hostFullscreen && !hostWork }
          } else if (method === 'startWindowDrag') {
            window.__TEST_CALLS__.windowDrags++
            hostFullscreen = false
            queueMicrotask(() => handlers.forEach(fn => fn({ data: { event: 'windowStateChanged',
              fullscreen: false, isMaximized: false, canResize: true } })))
            result = true
          } else if (method === 'detectVideoSubtitle') {
            window.__TEST_CALLS__.subtitleLookups.push(payload.assetId)
            if (payload.assetId === 4) {
              result = {
                fileName: 'Anime.S01E01.chs.ass',
                text: '[Events]\nDialogue: 0,0:00:00.00,0:00:30.00,Default,,0,0,0,,同目录自动字幕'
              }
              if (window.location.search.includes('subtitle-delay')) {
                window.releaseSubtitleLookup = () => handlers.forEach(fn => fn({ data: { id, result } }))
                return
              }
            }
          } else if (method === 'recordView') {
            result = { lastViewedAt: Date.now() }
          } else if (method === 'videoCardMetadata') {
            result = { width: 320, height: 180, durationSec: 6 }
          } else if (method === 'getUiSettings') {
            result = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
          } else if (method === 'saveUiSettings') {
            const cur = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
            const merged = { ...cur, ...payload }
            localStorage.setItem('test-host-ui', JSON.stringify(merged))
            window.__TEST_CALLS__.uiPatches.push(payload)
            result = true
          } else if (method === 'getExportDefaults') {
            result = {
              screenshotDir: 'C:\\IR-Fixtures\\Exports\\Screenshots',
              gifDir: 'C:\\IR-Fixtures\\Exports\\GIF'
            }
          } else if (method === 'captureVideoScreenshot') {
            window.__TEST_CALLS__.screenshots.push({
              assetId: payload.assetId,
              timeSec: payload.timeSec,
              isPng: typeof payload.dataUrl === 'string' && payload.dataUrl.startsWith('data:image/png;base64,')
            })
            const newId = 99
            if (!assets.some(a => a.id === newId)) {
              assets.push({
                id: newId,
                path: 'C:\\IRData\\Exports\\Screenshots\\Anime.S01E01_00-01_000.png',
                name: 'Anime.S01E01_00-01_000.png',
                kind: 'image',
                extension: '.png',
                width: 320,
                height: 180,
                sizeBytes: 12000,
                folderId: 1,
                tags: [],
                timeCalibrated: true,
                hasAi: false,
                favorite: false,
                hidden: false,
                modifiedAt: 1700000099000,
                thumbUrl: 'https://ir-media.local/asset?path=shot99&thumb=420'
              })
            }
            result = {
              path: 'C:\\IRData\\Exports\\Screenshots\\Anime.S01E01_00-01_000.png',
              fileName: 'Anime.S01E01_00-01_000.png',
              directory: 'C:\\IRData\\Exports\\Screenshots',
              assetId: newId
            }
          } else if (method === 'exportVideoGif') {
            window.__TEST_CALLS__.gifExports.push(payload)
            const newId = 100
            if (!assets.some(a => a.id === newId)) {
              assets.push({
                id: newId,
                path: 'C:\\IRData\\Exports\\GIF\\Anime.S01E01_00m00s-00m04s.gif',
                name: 'Anime.S01E01_00m00s-00m04s.gif',
                kind: 'image',
                extension: '.gif',
                width: 320,
                height: 180,
                sizeBytes: 24576,
                folderId: 1,
                tags: [],
                timeCalibrated: true,
                hasAi: false,
                favorite: false,
                hidden: false,
                modifiedAt: 1700000100000,
                thumbUrl: 'https://ir-media.local/asset?path=gif100&thumb=420'
              })
            }
            result = {
              path: 'C:\\IRData\\Exports\\GIF\\Anime.S01E01_00m00s-00m04s.gif',
              fileName: 'Anime.S01E01_00m00s-00m04s.gif',
              directory: 'C:\\IRData\\Exports\\GIF',
              assetId: newId,
              sizeBytes: 24576,
              durationSec: Number((payload.endSec - payload.startSec).toFixed(2))
            }
          } else if (method === 'cancelVideoGifExport' || method === 'setTaskbarPlayback') {
            result = true
          } else if (method === 'getSystemFonts') {
            result = ['Segoe UI']
          }
          if (id) {
            queueMicrotask(() => {
              handlers.forEach(fn => fn({ data: error ? { id, error } : { id, result } }))
            })
          }
        }
      }
    }
  })

  await page.route('https://ir-media.local/**', route => {
    const reqUrl = route.request().url()
    if (reqUrl.includes('/video/6.mp4') || reqUrl.includes('compat=hover')) {
      if (reqUrl.includes('/video/6.mp4')) {
        return route.fulfill({
          status: 200,
          contentType: 'video/mp4',
          headers: { 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' },
          body: samplePortraitMp4Buffer
        })
      }
    }
    if (reqUrl.includes('/video/') || reqUrl.includes('compat=hover')) {
      return route.fulfill({
        status: 200,
        contentType: 'video/mp4',
        headers: { 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' },
        body: sampleMp4Buffer
      })
    }
    if (reqUrl.includes('loopgif') || reqUrl.includes('gif100')) {
      return route.fulfill({
        status: 200,
        contentType: 'image/gif',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: sampleGifBuffer
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#3a506b"/></svg>'
    })
  })

  await page.goto(url, { timeout: 15000, waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length >= 5)

  // 1. Verify GIF card renders native animated source (no thumb= parameter)
  const gifImg = page.locator('.cs-gallery-card[data-asset-path$="loop-meme.gif"] img[data-gif-animated="1"]').first()
  await gifImg.waitFor({ state: 'visible' })
  const gifSrc = await gifImg.getAttribute('src')
  assert.ok(gifSrc && !gifSrc.includes('thumb='), `GIF card must load raw animated source without thumb=, got ${gifSrc}`)
  console.log('GALLERY_ANIMATED_GIF_PASS')

  // 2. Verify 0ms instant hover captions & per-type defaults (image=OFF, video=ON, audio=ON) + media badges switch
  assert.equal(await page.locator('.cs-gallery-card[data-asset-path$="photo.png"] .cs-card-hover-caption').count(), 0, 'Image hover info defaults OFF')
  assert.equal(await page.locator('.cs-gallery-card[data-asset-path$="Anime.S01E01.mp4"] .cs-card-badges').count(), 1, 'Video media badge defaults ON')

  for (const suffix of ['no-cover-song.mp3', 'Anime.S01E01.mp4']) {
    const cardLoc = page.locator(`.cs-gallery-card[data-asset-path$="${suffix}"]`)
    await page.mouse.move(4, 4)
    await page.waitForTimeout(160)
    const restOp = await cardLoc.locator('.cs-card-hover-caption').evaluate(el => Number.parseFloat(getComputedStyle(el).opacity))
    assert.equal(restOp, 0, `${suffix} must be hidden at rest`)

    // Instant 0ms delay -> visible within 220ms!
    await cardLoc.hover({ position: { x: 40, y: 35 } })
    await page.waitForTimeout(220)
    const hoverOp = await cardLoc.locator('.cs-card-hover-caption').evaluate(el => Number.parseFloat(getComputedStyle(el).opacity))
    assert.ok(hoverOp >= 0.9, `${suffix} 0ms hover info should appear immediately (got ${hoverOp})`)
    await page.mouse.move(4, 4)
  }

  for (const suffix of ['photo.png', 'Anime.S01E01.mp4']) {
    const card = page.locator(`.cs-gallery-card[data-asset-path$="${suffix}"]`)
    await card.dblclick({ position: { x: 24, y: 24 } })
    await page.waitForFunction(name => window.__TEST_CALLS__.standaloneViewerOpens.at(-1)?.asset.path.endsWith(name), suffix)
    assert.equal(await page.locator('[data-viewer-frame]').count(), 0)
  }
  assert.equal(await page.evaluate(() => window.__TEST_CALLS__.standaloneViewerOpens.length), 2)
  await page.evaluate(() => window.dismissTestViewer())
  const startOpens = await page.evaluate(() => window.__TEST_CALLS__.standaloneViewerOpens.length)
  // Toggle switches in Settings modal (Image hover ON, Media badges OFF)
  const drawerToggle = page.getByRole('button', { name: '切换左侧抽屉' })
  if (!(await page.locator('.cs-drawer-shell.left.open').count())) await drawerToggle.click()
  await page.locator('.cs-sidebar-bottom button[aria-label="偏好设置"]').click()
  const imgSwitch = page.getByRole('switch', { name: '悬停显示图片卡片信息' })
  const badgeSwitch = page.getByRole('switch', { name: '视频音频左上角常驻格式角标' })
  await imgSwitch.waitFor({ state: 'visible' })
  assert.equal(await imgSwitch.getAttribute('aria-checked'), 'false')
  assert.equal(await badgeSwitch.getAttribute('aria-checked'), 'true')
  assert.equal(await page.getByRole('button', { name: '独立窗口（默认）' }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: '主窗口内查看' }).click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('test-host-ui')).viewerPreferences?.target === 'embedded')
  await imgSwitch.click()
  await badgeSwitch.click()
  await page.keyboard.press('Escape')
  await imgSwitch.waitFor({ state: 'hidden' })
  await page.waitForTimeout(200)

  // Verify settings applied immediately on gallery cards
  assert.equal(await page.locator('.cs-gallery-card[data-asset-path$="photo.png"] .cs-card-hover-caption').count(), 1)
  await page.locator('.cs-gallery-card[data-asset-path$="photo.png"]').hover({ position: { x: 40, y: 35 } })
  await page.waitForTimeout(220)
  const imgHoverOp = await page.locator('.cs-gallery-card[data-asset-path$="photo.png"] .cs-card-hover-caption').evaluate(el => Number.parseFloat(getComputedStyle(el).opacity))
  assert.ok(imgHoverOp >= 0.9, `Enabled image hover info should appear immediately (got ${imgHoverOp})`)
  assert.equal(await page.locator('.cs-gallery-card[data-asset-path$="Anime.S01E01.mp4"] .cs-card-badges').count(), 0, 'Video media badge should hide when switch OFF')
  assert.equal(await page.locator('.cs-gallery-card[data-asset-path$="no-cover-song.mp3"] .cs-card-badges').count(), 0, 'Audio media badge should hide when switch OFF')
  console.log('CARD_DISPLAY_SWITCHES_AND_INSTANT_HOVER_PASS')

  // 3. Double-click Anime.S01E01.mp4 -> opens PotPlayer-style unobstructed docked ViewerLightbox directly (0ms)
  await page.locator('.cs-gallery-card[data-asset-path$="Anime.S01E01.mp4"]').dblclick({ position: { x: 24, y: 24 } })
  const videoEl = page.locator('.cs-sv-video')
  await videoEl.waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.querySelector('.cs-viewer-shade')?.getAttribute('data-viewer-phase') === 'open')
  assert.equal(await page.evaluate(() => window.__TEST_CALLS__.standaloneViewerOpens.length) - startOpens, 0, 'Embedded preference double-click opens in-window docked lightbox without launching standalone window')
  // Strict zero-overlap geometry verification: topbar ABOVE viewport, bottom bar BELOW viewport, z-index > GlobalAudioDock (2350)
  const dockGeo = await page.evaluate(() => {
    const shade = document.querySelector('.cs-viewer-shade')
    const topbar = document.querySelector('[data-viewer-topbar="true"]')?.getBoundingClientRect()
    const viewport = document.querySelector('[data-viewer-media-viewport="true"]')?.getBoundingClientRect()
    const bottomBar = document.querySelector('[data-video-dock-bar="true"]')?.getBoundingClientRect()
    const frame = document.querySelector('[data-viewer-frame="true"]')?.getBoundingClientRect()
    return {
      shadeZ: shade ? Number(getComputedStyle(shade).zIndex) : 0,
      topbarBottom: topbar?.bottom ?? -1,
      viewportTop: viewport?.top ?? -1,
      viewportBottom: viewport?.bottom ?? -1,
      bottomBarTop: bottomBar?.top ?? -1,
      frameWidth: frame?.width ?? 0
    }
  })
  assert.ok(dockGeo.shadeZ > 2350 && dockGeo.shadeZ < 2500, `ViewerLightbox z-index (${dockGeo.shadeZ}) must sit above GlobalAudioDock (2350) and below VinylMusicStage (2500)`)
  assert.ok(dockGeo.topbarBottom <= dockGeo.viewportTop + 1, `Topbar must NEVER overlap media viewport (topbarBottom=${dockGeo.topbarBottom}, viewportTop=${dockGeo.viewportTop})`)
  assert.ok(dockGeo.bottomBarTop >= dockGeo.viewportBottom - 1, `Video bottom bar must NEVER overlap media viewport (bottomBarTop=${dockGeo.bottomBarTop}, viewportBottom=${dockGeo.viewportBottom})`)
  const landscapeFrameWidth = dockGeo.frameWidth

  // Real pointer drag on topbar moves theater frame, and double-clicking topbar maximizes/restores cleanly
  const topbarLoc = page.locator('[data-viewer-topbar="true"]')
  const frameLoc = page.locator('[data-viewer-frame="true"]')
  const beforeDrag = await frameLoc.boundingBox()
  const topbarBox = await topbarLoc.boundingBox()
  assert.ok(beforeDrag && topbarBox, 'Frame and topbar bounding boxes exist')
  const dragStartX = topbarBox.x + 80
  const dragStartY = topbarBox.y + topbarBox.height / 2
  await page.mouse.move(dragStartX, dragStartY)
  await page.mouse.down({ button: 'left' })
  await page.mouse.move(dragStartX + 90, dragStartY + 32, { steps: 6 })
  await page.mouse.up({ button: 'left' })
  await page.waitForTimeout(80)
  const afterDrag = await frameLoc.boundingBox()
  assert.ok(afterDrag && afterDrag.x > beforeDrag.x + 60 && afterDrag.y > beforeDrag.y + 20, `Dragging topbar must translate theater frame (before=${beforeDrag.x},${beforeDrag.y} after=${afterDrag?.x},${afterDrag?.y})`)

  await page.mouse.dblclick(afterDrag.x + 80, afterDrag.y + 18)
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-viewer-frame="true"]')
    if (!el || el.getAttribute('data-viewer-maximized') !== 'true') return false
    const r = el.getBoundingClientRect()
    return r.width >= 1396 && r.height >= 816
  })
  assert.equal(await page.evaluate(() => window.__TEST_CALLS__.fullscreen.length), 0, 'Embedded work mode leaves the OS window untouched')
  await page.keyboard.press('F11')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === true)
  assert.equal(await page.evaluate(() => window.__TEST_CALLS__.fullscreen.at(-1)), true, 'F11 requests real host fullscreen')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === false)
  assert.equal(await frameLoc.getAttribute('data-viewer-maximized'), 'true')
  const maxBox = await frameLoc.boundingBox()
  assert.ok(maxBox && maxBox.width >= 1396 && maxBox.height >= 816, `Double-clicking topbar maximizes frame to viewport (got ${maxBox?.width}x${maxBox?.height})`)
  await page.mouse.dblclick(maxBox.x + 80, maxBox.y + 18)
  await page.waitForFunction(() => document.querySelector('[data-viewer-frame="true"]')?.getAttribute('data-viewer-maximized') === 'false')
  await page.waitForTimeout(220)
  assert.equal(await page.evaluate(() => window.__TEST_CALLS__.fullscreen.at(-1)), false, 'Second double-click restores normal; host remains out of fullscreen')
  const videoFullscreen = page.locator('[data-video-dock-bar="true"] button[data-tip="真全屏"]')
  const videoPureBtn = page.locator('[data-viewer-topbar="true"] button[data-viewer-pure="true"]')
  await videoPureBtn.click()
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-viewer-frame="true"]')
    return el?.getAttribute('data-viewer-pure-mode') === 'true' && el?.getAttribute('data-viewer-maximized') === 'true'
  })
  await page.keyboard.press('F11')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === true)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === false)
  assert.equal(await frameLoc.getAttribute('data-viewer-pure-mode'), 'true', 'Escape from true fullscreen returns to pure-screen window-fullscreen')
  await page.keyboard.press('Escape')
  await page.locator('[data-viewer-frame][data-viewer-pure-mode="false"][data-viewer-maximized="false"]').waitFor()
  await videoFullscreen.click()
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === true)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === false)
  assert.equal(await frameLoc.getAttribute('data-viewer-maximized'), 'false')
  assert.equal(await videoEl.isVisible(), true, 'Escape exits fullscreen while keeping the viewer open')
  await videoFullscreen.click()
  await page.waitForFunction(() => document.querySelector('[data-viewer-frame="true"]')?.getAttribute('data-viewer-maximized') === 'true')
  // Move mouse to reveal floating topbar before dragging out of fullscreen
  const frameBox = await frameLoc.boundingBox()
  assert.ok(frameBox)
  await page.mouse.move(frameBox.x + 80, frameBox.y + 18)
  await page.waitForFunction(() => document.querySelector('[data-viewer-topbar="true"]')?.classList.contains('visible'))
  const fullscreenBar = await topbarLoc.boundingBox()
  assert.ok(fullscreenBar)
  await page.mouse.move(fullscreenBar.x + 80, fullscreenBar.y + 18)
  await page.mouse.down()
  await page.mouse.move(fullscreenBar.x + 120, fullscreenBar.y + 27, { steps: 4 })
  await page.mouse.up()
  await page.waitForFunction(() => window.__TEST_CALLS__.windowDrags === 1 &&
    document.querySelector('[data-viewer-frame="true"]')?.getAttribute('data-viewer-maximized') === 'false')
  console.log('POTPLAYER_DOCKED_GEOMETRY_AND_TOPBAR_DRAG_PASS')

  // Episode drawer is lazily unmounted while closed (0 pre-rendered episode DOM nodes)
  assert.equal(await page.locator('.cs-ep-drawer .cs-ep-item').count(), 0, 'Closed episode drawer must not pre-mount episode DOM nodes')
  await page.waitForFunction(() => {
    const v = document.querySelector('.cs-sv-video')
    return v && v.readyState >= 2 && v.videoWidth > 0 && !v.paused
  })

  // Play/pause button icon matches real playing state inside redesigned frosted video capsule
  await page.locator('[data-video-control-capsule="true"]').waitFor({ state: 'visible' })
  const playToggleBtn = page.locator('[data-video-control-capsule="true"] .cs-vid-play-pill').first()
  assert.equal(await playToggleBtn.getAttribute('data-tip'), '暂停 · Space')

  // Verify frameless dark seekbar preview (ZERO white box, 0px padding)
  const seekWrap = page.locator('[data-video-dock-bar="true"] .cs-pot-seek-wrap')
  const seekBox = await seekWrap.boundingBox()
  assert.ok(seekBox, 'Video seekbar boundingBox exists')
  await page.mouse.move(seekBox.x + seekBox.width * 0.45, seekBox.y + seekBox.height * 0.5)
  const seekPreviewLoc = page.locator('[data-seek-preview="true"]')
  await seekPreviewLoc.waitFor({ state: 'visible' })
  const seekPreviewStyle = await seekPreviewLoc.evaluate(el => {
    const cs = getComputedStyle(el)
    return {
      paddingTop: cs.paddingTop,
      paddingLeft: cs.paddingLeft,
      backgroundColor: cs.backgroundColor
    }
  })
  assert.equal(seekPreviewStyle.paddingTop, '0px', `Seek preview must have 0px top padding (got ${seekPreviewStyle.paddingTop})`)
  assert.equal(seekPreviewStyle.paddingLeft, '0px', `Seek preview must have 0px left padding (got ${seekPreviewStyle.paddingLeft})`)
  assert.ok(!seekPreviewStyle.backgroundColor.includes('255, 255, 255'), `Seek preview must not render white border background (got ${seekPreviewStyle.backgroundColor})`)
  await page.mouse.move(4, 4)
  console.log('SEEK_PREVIEW_FRAMELESS_DARK_PASS')

  await topbarLoc.hover({ position: { x: 82, y: 20 } })

  // The docked viewer chrome and media remain non-selectable, while interactive controls signal pointer.
  const viewerCursor = selector => page.locator(selector).first().evaluate(el => {
    const styles = getComputedStyle(el)
    return { cursor: styles.cursor, select: styles.userSelect }
  })
  for (const selector of ['[data-viewer-frame="true"]', '[data-viewer-topbar="true"]',
    '[data-viewer-media-viewport="true"]', '[data-video-dock-bar="true"]', '.cs-sv-video']) {
    const style = await viewerCursor(selector)
    assert.equal(style.select, 'none', selector + ' is non-selectable')
    assert.notEqual(style.cursor, 'text', selector + ' has no I-beam cursor')
  }
  assert.equal((await viewerCursor('[data-video-subtitle-btn="true"]')).cursor, 'pointer')
  assert.equal((await viewerCursor('[data-video-dock-bar="true"] .cs-pot-seek-wrap')).cursor, 'pointer')

  const autoOverlay = page.locator('[data-video-subtitle-overlay="true"]')
  await autoOverlay.getByText('同目录自动字幕', { exact: true }).waitFor()
  assert.equal((await viewerCursor('.cs-video-subtitle-line')).select, 'none')
  assert.notEqual((await viewerCursor('.cs-video-subtitle-line')).cursor, 'text')
  assert.ok(await page.evaluate(() => window.__TEST_CALLS__.subtitleLookups.includes(4)))

  // Verify detaching the automatic subtitle and loading another file manually.
  await page.locator('[data-video-subtitle-btn="true"]').click()
  await page.locator('.cs-vid-subtitle-popover').waitFor({ state: 'visible' })
  await page.locator('.cs-vid-subtitle-popover').getByRole('button', { name: '已开启' }).click()
  await autoOverlay.waitFor({ state: 'hidden' })
  const srtPath = join(scratch, 'demo-sub.srt')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(srtPath, '1\n00:00:00,000 --> 00:00:10,000\n外置字幕实时同步测试\n', 'utf8')
  await page.locator('[data-subtitle-file-input="true"]').setInputFiles(srtPath)
  const subOverlay = page.locator('[data-video-subtitle-overlay="true"]')
  await subOverlay.waitFor({ state: 'visible' })
  assert.ok((await subOverlay.innerText()).includes('外置字幕实时同步测试'), 'External SRT cue renders on video stage')
  await page.locator('.cs-vid-subtitle-popover button', { hasText: '大' }).click()
  assert.equal(await subOverlay.getAttribute('data-subtitle-size'), 'lg', 'Subtitle font size switches to lg')
  await page.locator('.cs-vid-subtitle-popover button', { hasText: '+0.5s' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.cs-vid-subtitle-popover').waitFor({ state: 'hidden' })
  console.log('FRAMELESS_INSTANT_OPEN_AND_SUBTITLE_PASS')

  // Verify unified Player Settings popover (loop mode + playback rate)
  await page.locator('[data-video-more]').click()
  await page.getByRole('menuitem',{name:'播放设置',exact:true}).hover()
  await page.getByRole('menuitem',{name:'倍速与音量',exact:true}).click()
  await page.locator('.cs-vid-settings-popover').waitFor({ state: 'visible' })
  await page.locator('.cs-vid-settings-popover button', { hasText: '1.25x' }).click()
  assert.equal(await videoEl.evaluate(v => Number(v.playbackRate.toFixed(2))), 1.25, 'Settings popover sets playbackRate to 1.25x')
  await page.locator('.cs-vid-settings-popover button', { hasText: '单集循环' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.cs-vid-settings-popover').waitFor({ state: 'hidden' })

  // Verify quick speed picker still works inside redesigned video capsule
  await page.locator('[data-video-control-capsule="true"] button[aria-label="倍速选择"]').click()
  await page.locator('.cs-speed-popover button', { hasText: '1.5x' }).click()
  assert.equal(await videoEl.evaluate(v => Number(v.playbackRate.toFixed(2))), 1.5, 'Speed picker switches video playbackRate to 1.5x')

  // Inherited volume strictly equals persisted mediaPlayer volume (0.42)
  const inheritedVol = await videoEl.evaluate(v => Number(v.volume.toFixed(2)))
  assert.equal(inheritedVol, 0.42, `Player must inherit mediaPlayer volume 0.42, got ${inheritedVol}`)

  // Pause & verify icon strictly flips to 播放 · Space
  await playToggleBtn.click()
  await page.waitForFunction(() => document.querySelector('.cs-sv-video')?.paused === true)
  assert.equal(await playToggleBtn.getAttribute('data-tip'), '播放 · Space')
  console.log('AUTOPLAY_ICON_SYNC_AND_VOLUME_INHERIT_PASS')

  // Open episode drawer & verify strict external right-side docking (drawer.left >= viewport.right) + wheel scroll isolation
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await page.locator('.cs-ep-drawer.open').waitFor()
  assert.equal((await viewerCursor('.cs-ep-drawer.open')).select, 'none')
  assert.notEqual((await viewerCursor('.cs-ep-drawer.open')).cursor, 'text')
  assert.equal((await viewerCursor('.cs-ep-drawer.open .cs-ep-item')).cursor, 'pointer')
  const epDockGeo = await page.evaluate(() => {
    const viewport = document.querySelector('[data-viewer-media-viewport="true"]')?.getBoundingClientRect()
    const drawer = document.querySelector('.cs-ep-drawer.open')?.getBoundingClientRect()
    return {
      viewportRight: viewport?.right ?? -1,
      drawerLeft: drawer?.left ?? -1
    }
  })
  assert.ok(epDockGeo.drawerLeft >= epDockGeo.viewportRight - 1, `Episode drawer must dock strictly OUTSIDE right of media viewport (drawerLeft=${epDockGeo.drawerLeft}, viewportRight=${epDockGeo.viewportRight})`)
  const epList = page.locator('.cs-ep-drawer .cs-ep-list')
  const epListBox = await epList.boundingBox()
  assert.ok(epListBox, 'Episode list must have bounding box')
  const scrollMetricsBefore = await epList.evaluate(el => ({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
  assert.ok(scrollMetricsBefore.scrollHeight > scrollMetricsBefore.clientHeight, 'Episode list must overflow to test wheel scroll')
  await page.mouse.move(epListBox.x + epListBox.width * 0.5, epListBox.y + epListBox.height * 0.5)
  await page.mouse.wheel(0, 240)
  await page.waitForTimeout(180)
  const scrollAfter = await epList.evaluate(el => el.scrollTop)
  const volAfterDrawerWheel = await videoEl.evaluate(v => Number(v.volume.toFixed(2)))
  assert.ok(scrollAfter > 0, `Wheel over episode drawer must scroll list (scrollTop=${scrollAfter})`)
  assert.equal(volAfterDrawerWheel, 0.42, `Wheel over episode drawer must NOT alter video volume (got ${volAfterDrawerWheel})`)
  await page.getByRole('button', { name: '收起剧集列表', exact: true }).click()
  console.log('EPISODE_DRAWER_WHEEL_SCROLL_PASS')

  // Press S key for screenshot -> auto-adds to '视频截图' album
  await page.keyboard.press('s')
  await page.locator('.cs-shot-toast').waitFor({ state: 'visible' })
  await page.waitForFunction(() => window.__TEST_CALLS__.screenshots.length === 1)

  // Open '导出 GIF' clip bar -> verify clean copy (ZERO '表情包' text) -> export -> auto-adds to '导出 GIF' album
  await page.locator('[data-video-more]').click()
  await page.getByRole('menuitem',{name:'播放工具',exact:true}).hover()
  await page.getByRole('menuitem',{name:'导出 GIF',exact:true}).click()
  await page.locator('.cs-gif-clip-bar').waitFor({ state: 'visible' })
  const hudText = await page.locator('.cs-viewer-bottom-hud').innerText()
  assert.ok(!hudText.includes('表情包'), `Player HUD must not contain '表情包', got: ${hudText}`)
  assert.ok(!hudText.includes('bqb'), `Player HUD must not show hardcoded 'bqb', got: ${hudText}`)
  await page.locator('.cs-gif-clip-bar').getByRole('button', { name: '导出 GIF', exact: true }).click()
  await page.waitForFunction(() => window.__TEST_CALLS__.gifExports.length === 1)

  // Close viewer & verify immediate exit + decoder released + both auto category albums ('视频截图' & '导出 GIF') created in sidebar
  await page.getByRole('button', { name: '关闭查看器', exact: true }).click()
  await page.mouse.move(4, 4)
  await page.waitForFunction(() => !document.querySelector('.iv-embedded'))
  const viewerVideos = await page.evaluate(() =>
    [...document.querySelectorAll('.cs-viewer-shade video')].map(v => ({
      src: v.getAttribute('src'),
      paused: v.paused
    }))
  )
  assert.ok(viewerVideos.every(v => !v.src && v.paused))

  // Verify portrait video:
  // 1) Frame 0 opens directly at final portrait width (ZERO wide-to-narrow shrink transition)
  // 2) Toggling episode drawer keeps main video viewport left & width stationary (ZERO horizontal yank)
  // 3) Switching to episode #499 out of 514 and reopening drawer lands instantaneously at #499 with ZERO smooth scroll chase
  await page.locator('.cs-gallery-card[data-asset-path$="Portrait.S01E01.mp4"]').dblclick({ position: { x: 24, y: 24 } })
  const frame0Width = await page.evaluate(() => {
    const el = document.querySelector('[data-viewer-frame="true"]')
    return el ? el.getBoundingClientRect().width : 0
  })
  await page.waitForFunction(() => document.querySelector('.cs-viewer-shade')?.getAttribute('data-viewer-phase') === 'open')
  await page.waitForFunction(() => document.querySelector('[data-viewer-frame="true"]')?.getAttribute('data-viewer-portrait') === 'true')
  const portraitTransitionProp = await frameLoc.evaluate(el => getComputedStyle(el).transitionProperty)
  assert.ok(!portraitTransitionProp.includes('width'), `Viewer frame must NOT animate width (got ${portraitTransitionProp})`)
  await page.waitForTimeout(200)
  const portraitClosedMetrics = await page.evaluate(() => {
    const frame = document.querySelector('[data-viewer-frame="true"]')?.getBoundingClientRect()
    const viewport = document.querySelector('[data-viewer-media-viewport="true"]')?.getBoundingClientRect()
    return {
      frameWidth: frame?.width ?? 0,
      viewportLeft: viewport?.left ?? 0,
      viewportWidth: viewport?.width ?? 0
    }
  })
  assert.ok(portraitClosedMetrics.frameWidth < landscapeFrameWidth - 200, `Portrait video frame (${portraitClosedMetrics.frameWidth}) must be significantly narrower than landscape (${landscapeFrameWidth})`)
  assert.ok(Math.abs(frame0Width - portraitClosedMetrics.frameWidth) <= 1, `Portrait frame must open at exact target width on frame 0 (frame0=${frame0Width}, settled=${portraitClosedMetrics.frameWidth})`)

  // Verify portrait dock bar has ZERO overlap between time label and speed button + non-button areas use default cursor (never pointer!)
  const portraitDockAudit = await page.evaluate(() => {
    const timeEl = document.querySelector('.cs-video-dock-bar .cs-pot-time')
    const speedBtn = document.querySelector('.cs-video-dock-bar button[aria-label^="倍速"]')
    const shade = document.querySelector('.cs-viewer-shade')
    const frame = document.querySelector('[data-viewer-frame="true"]')
    const video = document.querySelector('.cs-sv-video')
    const dockBar = document.querySelector('.cs-video-dock-bar')
    const timeRect = timeEl?.getBoundingClientRect()
    const speedRect = speedBtn?.getBoundingClientRect()
    const overlaps = Boolean(
      timeRect && speedRect &&
      timeRect.right > speedRect.left + 1 &&
      timeRect.left < speedRect.right - 1 &&
      timeRect.bottom > speedRect.top + 1 &&
      timeRect.top < speedRect.bottom - 1
    )
    return {
      overlaps,
      timeRect: timeRect ? { left: Math.round(timeRect.left), right: Math.round(timeRect.right), top: Math.round(timeRect.top), bottom: Math.round(timeRect.bottom) } : null,
      speedRect: speedRect ? { left: Math.round(speedRect.left), right: Math.round(speedRect.right), top: Math.round(speedRect.top), bottom: Math.round(speedRect.bottom) } : null,
      shadeCursor: shade ? getComputedStyle(shade).cursor : '',
      frameCursor: frame ? getComputedStyle(frame).cursor : '',
      videoCursor: video ? getComputedStyle(video).cursor : '',
      dockCursor: dockBar ? getComputedStyle(dockBar).cursor : '',
      speedBtnCursor: speedBtn ? getComputedStyle(speedBtn).cursor : ''
    }
  })
  assert.equal(portraitDockAudit.overlaps, false, `Portrait time label must NEVER overlap speed button (${JSON.stringify(portraitDockAudit)})`)
  assert.equal(portraitDockAudit.shadeCursor, 'default', 'Viewer backdrop uses default cursor')
  assert.equal(portraitDockAudit.frameCursor, 'default', 'Viewer frame uses default cursor')
  assert.equal(portraitDockAudit.videoCursor, 'default', 'Video viewport uses default cursor (no full-screen pointer hand)')
  assert.equal(portraitDockAudit.dockCursor, 'default', 'Dock empty area uses default cursor')
  assert.equal(portraitDockAudit.speedBtnCursor, 'pointer', 'Interactive dock buttons preserve pointer cursor')

  await page.getByRole('button', { name: '选集', exact: true }).click()
  await page.locator('.cs-ep-drawer.open').waitFor()
  const portraitExpanded = await page.evaluate(() => {
    const frame = document.querySelector('[data-viewer-frame="true"]')?.getBoundingClientRect()
    const viewport = document.querySelector('[data-viewer-media-viewport="true"]')?.getBoundingClientRect()
    const drawer = document.querySelector('.cs-ep-drawer.open')?.getBoundingClientRect()
    return {
      frameWidth: frame?.width ?? 0,
      viewportLeft: viewport?.left ?? 0,
      viewportWidth: viewport?.width ?? 0,
      viewportRight: viewport?.right ?? 0,
      drawerLeft: drawer?.left ?? 0
    }
  })
  assert.ok(portraitExpanded.frameWidth > portraitClosedMetrics.frameWidth + 200, `Portrait frame must expand outward when opening episode list (${portraitClosedMetrics.frameWidth} -> ${portraitExpanded.frameWidth})`)
  assert.ok(Math.abs(portraitExpanded.viewportLeft - portraitClosedMetrics.viewportLeft) <= 1, `Main video left edge must stay locked when opening drawer (${portraitClosedMetrics.viewportLeft} -> ${portraitExpanded.viewportLeft})`)
  assert.ok(Math.abs(portraitExpanded.viewportWidth - portraitClosedMetrics.viewportWidth) <= 1, `Main video width must stay locked when opening drawer (${portraitClosedMetrics.viewportWidth} -> ${portraitExpanded.viewportWidth})`)
  assert.ok(portraitExpanded.drawerLeft >= portraitExpanded.viewportRight - 1, 'Portrait episode drawer docks strictly outside video canvas')

  // Close drawer -> verify main video still does NOT shift left/right
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await page.locator('.cs-ep-drawer.open').waitFor({ state: 'hidden' })
  const portraitAfterClose = await page.evaluate(() => {
    const viewport = document.querySelector('[data-viewer-media-viewport="true"]')?.getBoundingClientRect()
    return { viewportLeft: viewport?.left ?? 0, viewportWidth: viewport?.width ?? 0 }
  })
  assert.ok(Math.abs(portraitAfterClose.viewportLeft - portraitClosedMetrics.viewportLeft) <= 1, 'Main video left edge stays locked when closing drawer')
  await page.getByRole('button', { name: '关闭查看器', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.iv-embedded'))
  console.log('PORTRAIT_ZERO_SHRINK_AND_LOCKED_DRAWER_PASS')

  // Verify 500+ episode instant landing on episode #499 (ZERO smooth scroll chase, virtualized DOM count)
  await page.locator('.cs-gallery-card[data-asset-path$="Anime.S01E01.mp4"]').dblclick({ position: { x: 24, y: 24 } })
  await page.waitForFunction(() => document.querySelector('.cs-viewer-shade')?.getAttribute('data-viewer-phase') === 'open')
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await page.locator('.cs-ep-drawer.open').waitFor()
  // Scroll episode list down near the end (ep #499) and click it, then close & reopen drawer to test instant jump
  await page.evaluate(() => {
    const list = document.querySelector('.cs-ep-drawer .cs-ep-list')
    if (list) list.scrollTop = 498 * 72
  })
  const ep499Btn = page.locator('.cs-ep-drawer .cs-ep-item', { hasText: '499' }).first()
  await ep499Btn.waitFor({ state: 'visible' })
  await ep499Btn.click()
  await page.waitForFunction(() => document.querySelector('[data-viewer-topbar="true"]')?.textContent?.includes('E499'))
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await page.locator('.cs-ep-drawer.open').waitFor({ state: 'hidden' })
  // Reopen drawer -> frame 0 must already land at episode #499 without scrolling!
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await page.locator('.cs-ep-drawer.open').waitFor()
  const jumpImmediate = await page.evaluate(() => {
    const list = document.querySelector('.cs-ep-drawer .cs-ep-list')
    const active = list?.querySelector('.cs-ep-item[aria-current="true"]')
    const listRect = list?.getBoundingClientRect()
    const activeRect = active?.getBoundingClientRect()
    return {
      renderedItems: list ? list.querySelectorAll('.cs-ep-item').length : 0,
      scrollTop: list ? Math.round(list.scrollTop) : -1,
      activeVisible: Boolean(listRect && activeRect && activeRect.top >= listRect.top - 4 && activeRect.bottom <= listRect.bottom + 4)
    }
  })
  await page.waitForTimeout(220)
  const scrollTopLater = await page.locator('.cs-ep-drawer .cs-ep-list').evaluate(el => Math.round(el.scrollTop))
  assert.equal(jumpImmediate.activeVisible, true, 'Episode #499 must be immediately visible in drawer viewport on frame 0')
  assert.ok(jumpImmediate.scrollTop > 10000, `Drawer must jump directly to deep episode #499 scrollTop (got ${jumpImmediate.scrollTop})`)
  assert.equal(scrollTopLater, jumpImmediate.scrollTop, `Drawer scrollTop must stay completely still with ZERO smooth scroll chase (${jumpImmediate.scrollTop} -> ${scrollTopLater})`)
  assert.ok(jumpImmediate.renderedItems > 0 && jumpImmediate.renderedItems < 80, `Virtualized episode drawer keeps DOM tiny for 514+ episodes (got ${jumpImmediate.renderedItems})`)
  await page.getByRole('button', { name: '关闭查看器', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.iv-embedded'))
  console.log('EPISODE_514_INSTANT_JUMP_ZERO_CHASE_PASS')

  // Verify topbar '独立窗口' button pops out to standalone window on demand
  await page.locator('.cs-gallery-card[data-asset-path$="photo.png"]').dblclick({ position: { x: 24, y: 24 } })
  await page.waitForFunction(() => document.querySelector('.cs-viewer-shade')?.getAttribute('data-viewer-phase') === 'open')
  await page.getByRole('button', { name: '真全屏', exact: true }).click()
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === true)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === false)
  await page.locator('[data-viewer-popout="true"]').click()
  await page.waitForFunction(start => window.__TEST_CALLS__.standaloneViewerOpens.length === start + 1, startOpens)
  console.log('STANDALONE_POPOUT_BUTTON_PASS')

  const shotAlbum = page.locator('button.cs-side-item').filter({ has: page.getByText('视频截图', { exact: true }) })
  const gifAlbum = page.locator('button.cs-side-item').filter({ has: page.getByText('导出 GIF', { exact: true }) })
  await shotAlbum.waitFor({ state: 'visible' })
  await gifAlbum.waitFor({ state: 'visible' })
  assert.equal(await shotAlbum.locator('.cs-side-count').innerText(), '1')
  assert.equal(await gifAlbum.locator('.cs-side-count').innerText(), '1')
  console.log('EXPORT_COPY_AND_AUTO_ALBUMS_PASS')

  // Verify List View visual polish: selected row stays opaque (NO transparent hole!)
  await page.locator('button.cs-side-item').filter({ has: page.getByText('全部素材', { exact: true }) }).first().click()
  await page.locator('button[aria-label="更多工具操作"]').click()
  await page.getByRole('menuitem', { name: '切到列表视图', exact: true }).click()
  const firstListRow = page.locator('.cs-list-row').first()
  await firstListRow.waitFor({ state: 'visible' })
  await firstListRow.click()
  await page.locator('.cs-list-row.selected').first().waitFor({ state: 'visible' })
  const listRowBg = await page.locator('.cs-list-row.selected').first().evaluate(async el => {
    // Measure the settled selection, including modern color-mix() serialization.
    await Promise.allSettled(el.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
    const bg = getComputedStyle(el).backgroundColor
    const context = document.createElement('canvas').getContext('2d')
    context.fillStyle = 'transparent'
    context.fillStyle = bg
    context.fillRect(0,0,1,1)
    return { bg, alpha:context.getImageData(0,0,1,1).data[3]/255 }
  })
  assert.ok(listRowBg.alpha >= 0.85, `Selected list row must stay opaque frosted surface (alpha=${listRowBg.alpha}, bg=${listRowBg.bg})`)
  console.log('LIST_VIEW_OPAQUE_SELECTED_SURFACE_PASS')

  // Start the independent viewer with a deliberately delayed detection and choose a different SRT first.
  await page.addInitScript(() => {
    window.__IR_WINDOW_MODE__ = 'viewer'
    window.__IR_VIEWER_INIT__ = {
      asset: {
        id: 4, kind: 'video', path: 'X:\\Media\\Anime.S01E01.mp4',
        name: 'Anime.S01E01.mp4', extension: '.mp4',
        previewUrl: 'https://ir-media.local/video/4.mp4', width: 320, height: 180,
        thumbUrl: 'https://ir-media.local/asset?path=ep01&thumb=420', tags: []
      }
    }
  })
  await page.goto(url + '?subtitle-delay=1')
  await page.waitForFunction(() => typeof window.releaseSubtitleLookup === 'function')
  const standaloneStage = await viewerCursor('.cs-sv-stage')
  assert.equal(standaloneStage.select, 'none')
  assert.notEqual(standaloneStage.cursor, 'text')
  await page.locator('[data-subtitle-file-input="true"]').setInputFiles(srtPath)
  await page.locator('.cs-video-subtitle-line', { hasText: '外置字幕实时同步测试' }).waitFor()
  await page.evaluate(() => new Promise(resolve => {
    window.releaseSubtitleLookup()
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  }))
  assert.equal(await page.locator('.cs-video-subtitle-line').innerText(), '外置字幕实时同步测试',
    'A delayed automatic result must never replace a manually selected subtitle')
  const standaloneTopbar = page.locator('[data-viewer-topbar="true"]')
  // Verify 8-direction resize edges exist with accurate cursors in normal mode
  const resizeCheckNormal = await page.evaluate(() => {
    const edges = [...document.querySelectorAll('[data-viewer-resize-edges="true"] [data-resize-direction]')]
    return Object.fromEntries(edges.map(el => [el.getAttribute('data-resize-direction'), getComputedStyle(el).cursor]))
  })
  assert.deepEqual(resizeCheckNormal, {
    left: 'ew-resize', right: 'ew-resize', top: 'ns-resize', bottom: 'ns-resize',
    topLeft: 'nwse-resize', topRight: 'nesw-resize', bottomLeft: 'nesw-resize', bottomRight: 'nwse-resize'
  }, 'Standalone viewer renders all 8 resize edges with accurate cursors')

  // Double-click topbar toggles regular maximize (rcWork) and restore
  await standaloneTopbar.dblclick({ position: { x: 82, y: 18 } })
  await standaloneTopbar.getByRole('button', { name: '还原', exact: true }).waitFor()
  await standaloneTopbar.dblclick({ position: { x: 82, y: 18 } })
  await standaloneTopbar.getByRole('button', { name: '最大化', exact: true }).waitFor()

  // Click '窗口全屏' -> enters pure-screen (0-UI) mode WITHOUT resizing/maximizing OS window
  const workBeforePure = await page.evaluate(() => window.__TEST_CALLS__.work.length)
  await standaloneTopbar.locator('[data-viewer-pure="true"]').click()
  await page.waitForFunction(() => document.querySelector('.cs-sv-root')?.getAttribute('data-viewer-pure-mode') === 'true')
  assert.equal(await page.evaluate(() => window.__TEST_CALLS__.work.length), workBeforePure, 'Pure-screen window-fullscreen must NOT call viewerWorkArea to resize window')
  await page.locator('.cs-sv-stage').waitFor({state:'visible'})
  assert.equal(await page.locator('.cs-sv-stage').evaluate(el=>getComputedStyle(el).transform),'none')
  const pureLayout = await page.evaluate(() => {
    const stage = document.querySelector('.cs-sv-stage')?.getBoundingClientRect()
    const topbar = document.querySelector('[data-viewer-topbar="true"]')
    const dock = document.querySelector('[data-video-dock-bar="true"]')
    const dragStrip = document.querySelector('[data-viewer-pure-drag="true"]')
    const resizeEdges = document.querySelectorAll('[data-viewer-resize-edges="true"] [data-resize-direction]').length
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      stageW: stage?.width ?? 0,
      stageH: stage?.height ?? 0,
      topbarPos: topbar ? getComputedStyle(topbar).position : '',
      dockPos: dock ? getComputedStyle(dock).position : '',
      hasPureDragStrip: Boolean(dragStrip),
      resizeEdges
    }
  })
  assert.ok(Math.abs(pureLayout.stageW - pureLayout.vw) <= 1 && Math.abs(pureLayout.stageH - pureLayout.vh) <= 1, `Pure-screen stage must fill 100% of current window (${JSON.stringify(pureLayout)})`)
  assert.equal(pureLayout.topbarPos, 'absolute', 'Topbar floats out of flow in pure-screen mode')
  assert.equal(pureLayout.dockPos, 'absolute', 'Bottom bar floats out of flow in pure-screen mode')
  assert.equal(pureLayout.hasPureDragStrip, true, 'Invisible top drag strip active in pure-screen mode')
  assert.equal(pureLayout.resizeEdges, 8, 'All 8 resize edges remain active in pure-screen mode')

  // Pure-screen -> Alt+Enter true fullscreen -> Escape back to Pure-screen -> Escape back to Normal
  await page.keyboard.press('Alt+Enter')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === true)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__TEST_CALLS__.fullscreen.at(-1) === false)
  assert.equal(await page.locator('.cs-sv-root').getAttribute('data-viewer-pure-mode'), 'true', 'Escape from true fullscreen returns to pure-screen mode')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('.cs-sv-root')?.getAttribute('data-viewer-pure-mode') === 'false')
  assert.equal(await page.locator('.cs-sv-stage').isVisible(), true, 'Independent viewer stays open after Escape exits pure-screen mode')

  // Verify standalone image zoom NEVER shows a centered zoom-percentage overlay (e.g. "390%")
  await page.addInitScript(() => {
    window.__IR_WINDOW_MODE__ = 'viewer'
    window.__IR_VIEWER_INIT__ = {
      asset: {
        id: 77, kind: 'image', path: 'X:\\Media\\Sample.png',
        name: 'Sample.png', extension: '.png',
        previewUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAAFElEQVR4nGP8z8DAwMDAxEAjAAD4AgEBO8c8WQAAAABJRU5ErkJggg==',
        width: 1600, height: 1200, tags: []
      }
    }
  })
  await page.goto(url)
  await page.locator('.cs-sv-img').waitFor({ state: 'visible' })
  const imgBox = await page.locator('.cs-sv-img').boundingBox()
  await page.mouse.move(imgBox.x + imgBox.width / 2, imgBox.y + imgBox.height / 2)
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -180)
  }
  await page.waitForTimeout(80)
  const zoomAudit = await page.evaluate(() => {
    const img = document.querySelector('.cs-sv-img')
    const notice = document.querySelector('.cs-viewer-notice')
    return {
      transform: img ? img.style.transform : '',
      noticeText: notice ? notice.textContent?.trim() ?? '' : ''
    }
  })
  assert.ok(/scale\(([2-9]|\d{2,})/.test(zoomAudit.transform), `Image should zoom smoothly via wheel (${zoomAudit.transform})`)
  assert.equal(zoomAudit.noticeText, '', `Image wheel zoom must NOT show centered percentage badge (got "${zoomAudit.noticeText}")`)
  console.log('VIEWER_NO_CENTER_ZOOM_BADGE_PASS')
  console.log('VIEWER_CURSOR_AND_AUTOMATIC_SUBTITLE_PASS')
} finally {
  await browser?.close()
  await server?.close()
}
