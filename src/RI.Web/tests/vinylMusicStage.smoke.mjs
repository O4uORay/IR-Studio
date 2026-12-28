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
if (!scratch.toLowerCase().startsWith((scratchRoot + '\\').toLowerCase())) throw Error('Use a fresh project .tmp-test subdirectory')
await mkdir(scratch, { recursive: true })

function readdirSyncSafe(dir) {
  try { return readdirSync(dir) } catch { return [] }
}

function findFfmpeg() {
  const localApp = process.env.LOCALAPPDATA ?? ''
  const packages = join(localApp, 'Microsoft', 'WinGet', 'Packages')
  try {
    if (existsSync(packages)) {
      for (const pkg of readdirSyncSafe(packages).filter(n => n.startsWith('Gyan.FFmpeg'))) {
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
if (!ffmpegPath) throw new Error('FFmpeg not found for generating synthetic audio fixture')
const sampleAudioPath = join(scratch, 'synthetic-song.mp3')
execFileSync(ffmpegPath, [
  '-nostdin', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
  '-c:a', 'libmp3lame', '-b:a', '128k',
  sampleAudioPath
], { stdio: 'ignore' })
const sampleAudioBuffer = await readFile(sampleAudioPath)

// Minimal warm-toned 2x2 PNG cover
const sampleCoverPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DwHwwABQAB/3K3bAAAAABJRU5ErkJggg==',
  'base64'
)

const { chromium } = await import(pathToFileURL(playwrightModule).href)
let server, browser, page

try {
  server = await createServer({
    configFile: false,
    cacheDir: join(scratch, 'vite-cache'),
    logLevel: 'error',
    oxc: { jsx: { runtime: 'automatic' } },
    server: { host: '127.0.0.1', port: 17731, open: false }
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const profile = join(scratch, 'edge-profile')
  browser = await chromium.launchPersistentContext(profile, {
    timeout: 20000,
    executablePath: edgePath,
    headless: true,
    chromiumSandbox: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
    viewport: { width: 1400, height: 840 },
    env: { ...process.env, TEMP: scratch, TMP: scratch }
  })
  page = await browser.newPage()
  // Exercise the exact embedded production bundle when supplied by the release checks.
  const bundle = process.env.IR_SMOKE_WEB_HTML
  if (bundle) await page.route(url + '**', route => route.request().isNavigationRequest()
    ? route.fulfill({ path: bundle, contentType: 'text/html; charset=utf-8' })
    : route.continue())
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => console.error('Vinyl page error', error.message))

  await page.addInitScript(() => {
    if (localStorage.getItem('test-host-ui') === null) {
      localStorage.setItem('test-host-ui', JSON.stringify({
        mediaPlayer: { volume: 0.7, muted: false, playMode: 'order' }
      }))
    }

    const assets = [
      {
        id: 101,
        path: 'X:\\Music\\01. Ryuichi Sakamoto - Rain.mp3',
        name: '01. Ryuichi Sakamoto - Rain.mp3',
        kind: 'audio',
        extension: '.mp3',
        sizeBytes: 240000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000001000,
        thumbUrl: 'https://ir-media.local/asset?path=audio101&thumb=420'
      },
      {
        id: 102,
        path: 'X:\\Music\\02. Ryuichi Sakamoto - Bibo no Aozora.mp3',
        name: '02. Ryuichi Sakamoto - Bibo no Aozora.mp3',
        kind: 'audio',
        extension: '.mp3',
        sizeBytes: 260000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000002000,
        thumbUrl: 'https://ir-media.local/asset?path=audio102&thumb=420'
      },
      {
        id: 103,
        path: 'X:\\Music\\Aimer - Polaris.mp3',
        name: 'Aimer - Polaris.mp3',
        kind: 'audio',
        extension: '.mp3',
        sizeBytes: 250000,
        folderId: 1,
        tags: [],
        timeCalibrated: true,
        hasAi: false,
        favorite: false,
        hidden: false,
        modifiedAt: 1700000003000,
        thumbUrl: 'https://ir-media.local/asset?path=audio103&thumb=420'
      }
    ]

    const metadataById = {
      '101': { title: 'Rain', artist: 'Ryuichi Sakamoto', album: '1996', durationSec: 12 },
      '102': { title: 'Bibo no Aozora', artist: 'Ryuichi Sakamoto', album: '1996', durationSec: 12 },
      '103': { title: 'Polaris', artist: 'Aimer', album: 'Midnight Sun', durationSec: 12 }
    }

    const lyricsById = {
      101: '[00:00.50]Rain falls over the wooden eaves\n[00:00.50]细雨滑落木质屋檐\n[00:04.20]A warm turntable keeps spinning\n[00:04.20]黑胶唱盘温柔旋转\n[00:08.50]Quiet midnight lingers\n[00:08.50]静谧午夜余韵悠长',
      102: '',
      103: '[00:01.00]Starlight guides the way\n[00:01.00]星光指引归途'
    }

    window.__TEST_UI_PATCHES__ = []
    window.__TEST_LYRICS_REQUESTS__ = []
    window.__TEST_SAVED_LYRICS__ = []
    window.__TEST_META_BATCHES__ = 0
    window.__TEST_WINDOW_DRAGS__ = 0
    window.__TEST_AUDIO_META_UPDATES__ = []
    const handlers = []
    const assertLyricsRequest = payload => {
      if (!Number.isInteger(payload?.assetId) || !payload.requestId) {
        throw new Error('Missing asset ID or cancellable lyrics request ID')
      }
    }
    window.chrome = {
      webview: {
        addEventListener(_, fn) { handlers.push(fn) },
        postMessage({ id, method, args: payload }) {
          let result = null
          let error = null
          if (method === 'setWindowFullscreen') {
            result = { fullscreen: payload.fullscreen, canResize: !payload.fullscreen, isMaximized: false }
          } else if (method === 'getSnapshot' || method === 'refreshSnapshot') {
            result = {
              assets: [...assets],
              folders: [{ id: 1, path: 'X:\\Music', name: 'Music', count: assets.length, linkedFolderId: 1 }],
              subfolders: [],
              promptGroups: [],
              prompts: [],
              models: [],
              workflows: [],
              comfyAssetPaths: [],
              recentAssetPaths: [],
              recentViews: [],
              counts: { all: assets.length, image: 0, video: 0, audio: assets.length, favorite: 0, trash: 0, untagged: assets.length },
              theme: 'dark',
              uiPreferences: { thumbnailSize: 190 }
            }
          } else if (method === 'getAsset') {
            const a = assets.find(x => x.path === payload?.path)
            const m = a ? metadataById[String(a.id)] : null
            result = a ? {
              ...a,
              audioTitle: m?.title,
              artist: m?.artist,
              album: m?.album,
              durationSec: m?.durationSec,
              previewUrl: `https://ir-media.local/audio/${a.id}.mp3`
            } : null
          } else if (method === 'getAudioMetadataBatch') {
            window.__TEST_META_BATCHES__++
            const items = {}
            for (const aid of (payload?.assetIds ?? [])) {
              if (metadataById[String(aid)]) items[String(aid)] = metadataById[String(aid)]
            }
            result = items
          } else if (method === 'getAudioLyrics') {
            const text = lyricsById[payload?.assetId] ?? ''
            result = { text, source: text ? 'sidecar' : 'none' }
          } else if (method === 'resolveAudioLyrics') {
            assertLyricsRequest(payload)
            const requests = window.__TEST_LYRICS_REQUESTS__
            requests.push(payload)
            const previousAttempts = requests.filter(request => request.assetId === payload.assetId).length - 1
            const text = previousAttempts > 0 ? lyricsById[payload.assetId] : ''
            result = text ? { status: 'matched', text } : { status: 'notFound' }
          } else if (method === 'cancelAudioLyrics') {
            result = true
          } else if (method === 'saveAudioLyrics') {
            window.__TEST_SAVED_LYRICS__.push(payload)
            lyricsById[payload.assetId] = payload.text ?? ''
            result = true
          } else if (method === 'getAudioCover') {
            result = { url: payload?.assetId === 103 ? null : `https://ir-media.local/cover/${payload?.assetId}.png` }
          } else if (method === 'getUiSettings') {
            result = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
          } else if (method === 'saveUiSettings') {
            const cur = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
            const merged = { ...cur, ...payload }
            localStorage.setItem('test-host-ui', JSON.stringify(merged))
            window.__TEST_UI_PATCHES__.push(payload)
            result = true
          } else if (method === 'recordView') {
            result = { lastViewedAt: Date.now() }
          } else if (method === 'startWindowDrag') {
            window.__TEST_WINDOW_DRAGS__ += 1
            result = true
          } else if (method === 'pickCoverImage') {
            result = { path:'X:/Music/cover.jpg',url:'https://ir-media.local/cover/cover.jpg' }
          } else if (method === 'updateAudioMetadata' && payload.coverPath !== undefined) {
            metadataById[payload.assetId] = {...metadataById[payload.assetId], ...payload,coverUrl:payload.coverPath ? 'https://ir-media.local/cover/cover.jpg' : null}
            window.__TEST_AUDIO_META_UPDATES__.push({...payload})
            result = true
          } else if (method === 'updateAudioMetadata') {
            window.__TEST_AUDIO_META_UPDATES__.push(payload)
            error = '未知操作：updateAudioMetadata'
          }
          queueMicrotask(() => {
            for (const fn of handlers) fn({ data: error ? { id, ok: false, error } : { id, ok: true, result } })
          })
        }
      }
    }
  })

  await page.route('https://ir-media.local/**', async route => {
    const reqUrl = route.request().url()
    const isCover = reqUrl.includes('/cover/') || reqUrl.includes('thumb=')
    if (!isCover) {
      const range = route.request().headers()['range']
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range)
        const start = m ? Number(m[1]) : 0
        const end = m && m[2] ? Math.min(Number(m[2]), sampleAudioBuffer.length - 1) : sampleAudioBuffer.length - 1
        const chunk = sampleAudioBuffer.subarray(start, end + 1)
        await route.fulfill({
          status: 206,
          contentType: 'audio/mpeg',
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${sampleAudioBuffer.length}`,
            'Content-Length': String(chunk.length)
          },
          body: chunk
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'audio/mpeg',
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(sampleAudioBuffer.length)
        },
        body: sampleAudioBuffer
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: sampleCoverPng
    })
  })

  await page.goto(url, { waitUntil: 'networkidle' })

  const sidebar = page.locator('.cs-sidebar')
  const side = label => sidebar.getByText(label, { exact: true })
  const galleryCard = id => page.locator(`.cs-gallery-card[data-asset-card-id="${id}"]`)
  const contextAction = label => page.locator('.cs-context-menu').getByText(label, { exact: true })
  const dialog = page.locator('.cs-anchored-modal')
  const audioView = '音频'
  const musicView = '音乐'
  const albumName = '电影配乐'
  const artistName = '坂本龙一'
  const revisedAlbum = '电影配乐精选'
  const revisedArtist = '坂本龙一精选'

  async function expectTracks(ids) {
    for (const id of ids) await galleryCard(id).waitFor({ state: 'visible' })
    await page.waitForFunction(expected => {
      const cards = [...document.querySelectorAll('.cs-gallery-card[data-asset-card-id]')]
      const actual = cards.map(card => Number(card.dataset.assetCardId)).sort((a, b) => a - b)
      return actual.length === expected.length && actual.every((id, index) => id === expected[index])
    }, [...ids].sort((a, b) => a - b))
  }

  async function assignTrack(id, entry, group) {
    const card = galleryCard(id)
    await card.hover()
    await card.evaluate(el => Promise.allSettled(el.getAnimations().filter(a =>
      Number.isFinite(a.effect?.getTiming().iterations)).map(a => a.finished)))
    await card.click({ button: 'right', position: { x: 48, y: 44 } })
    if (process.env.IR_MENU_TRACE) console.log(id, await page.locator('.cs-context-menu').allInnerTexts())
    const action = contextAction(entry)
    if (!await action.count()) await contextAction('添加到').hover()
    if (group) {
      await action.hover()
      await contextAction(group).click()
    } else {
      await action.click()
    }
  }

  async function createGroup(kind, name) {
    await sidebar.getByRole('button', { name: `新建${kind}`, exact: true }).click()
    await dialog.getByRole('textbox', { name: `${kind}名称` }).fill(name)
    await dialog.getByRole('button', { name: `创建${kind}`, exact: true }).click()
    await side(name).waitFor({ state: 'visible' })
  }

  async function renameGroup(kind, name, revised) {
    await side(name).click({ button: 'right' })
    await contextAction(`重命名${kind}`).click()
    await dialog.getByRole('textbox', { name: `${kind}名称` }).fill(revised)
    await dialog.getByRole('button', { name: '保存名称', exact: true }).click()
    await side(revised).waitFor({ state: 'visible' })
    await side(name).waitFor({ state: 'hidden' })
  }

  // 1) Audio remains the full library. Both single and batch actions create music references.
  await side(audioView).click()
  await expectTracks([101, 102, 103])
  assert.equal(await page.locator('.cs-audio-view-bar').count(), 0, 'Audio has no hard-coded collection tabs')
  await assignTrack(103, '归入音乐')
  await galleryCard(101).click({ modifiers: ['Control'] })
  // The first selection opens Inspector and changes the gallery column count.
  await page.locator('.cs-drawer-shell.right.open').waitFor({ state: 'visible' })
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter(a => Number.isFinite(a.effect?.getTiming().iterations)).map(a => a.finished)))
  await galleryCard(102).click({ modifiers: ['Control'] })
  await assignTrack(101, '归入音乐')
  await expectTracks([101, 102, 103])
  await side('Music').click()
  await expectTracks([101, 102, 103])
  await side(musicView).click()
  await expectTracks([101, 102, 103])

  // 2) Custom albums and artists act as independent references, and survive host hydration.
  await createGroup('专辑', albumName)
  await createGroup('歌手', artistName)
  await renameGroup('专辑', albumName, revisedAlbum)
  await renameGroup('歌手', artistName, revisedArtist)
  await side(musicView).click()
  await assignTrack(101, '添加到专辑', revisedAlbum)
  await assignTrack(102, '添加到专辑', revisedAlbum)
  await assignTrack(101, '添加到歌手', revisedArtist)
  await assignTrack(103, '添加到歌手', revisedArtist)
  await side(revisedArtist).click()
  await expectTracks([101, 103])
  await assignTrack(101, '从此歌手移除')
  await expectTracks([103])
  await side(revisedAlbum).click()
  await expectTracks([101, 102])
  await assignTrack(102, '从此专辑移除')
  await expectTracks([101])
  await side(musicView).click()
  await expectTracks([101, 102, 103])
  await assignTrack(102, '添加到专辑', revisedAlbum)
  await assignTrack(103, '从音乐移除')
  await expectTracks([101, 102])
  await side(revisedArtist).click()
  await expectTracks([])
  await side(musicView).click()
  await assignTrack(101, '添加到歌手', revisedArtist)
  await side(audioView).click()
  await expectTracks([101, 102, 103])
  await side('Music').click()
  await expectTracks([101, 102, 103])

  await page.waitForFunction(() => {
    const settings = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
    const serialized = JSON.stringify(settings)
    return serialized.includes('电影配乐精选') && serialized.includes('坂本龙一精选')
  })
  // Discard client-side fallbacks. Mock host state is the only persisted source on restart.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key !== 'test-host-ui') localStorage.removeItem(key)
    }
  })
  await page.reload({ waitUntil: 'networkidle' })
  await sidebar.getByLabel('手动音乐分组').click()
  await side(musicView).click()
  await expectTracks([101, 102])
  await side(revisedArtist).click()
  await expectTracks([101])
  await side(revisedAlbum).click()
  await expectTracks([101, 102])
  await realMouseClickCenter(galleryCard(101))

  // Wait for GlobalAudioDock to appear and underlying <audio> to start playing
  await page.locator('.cs-floating-pill-player').waitFor({ state: 'visible' })
  await page.waitForFunction(() => {
    const el = document.querySelector('audio')
    return Boolean(el && !el.paused && el.readyState >= 2)
  })

  // Tag the underlying <audio> DOM node to assert it is NEVER unmounted or recreated when opening/closing stage
  await page.evaluate(() => {
    const el = document.querySelector('audio')
    if (el) el.__irStableAudioToken = 'stable-audio-instance-v2b'
  })

  // Helper: real pointer coordinate click (move -> down -> up), never synthetic el.click()
  async function realMouseClickCenter(locator) {
    await locator.waitFor({ state: 'visible' })
    const box = await locator.boundingBox()
    assert.ok(box && box.width > 4 && box.height > 4, 'Target element has valid visible boundingBox')
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down({ button: 'left' })
    await page.mouse.up({ button: 'left' })
    return { cx, cy }
  }

  async function realMouseDblClickCenter(locator) {
    await locator.waitFor({ state: 'visible' })
    const box = await locator.boundingBox()
    assert.ok(box && box.width > 4 && box.height > 4, 'DblClick target has valid visible boundingBox')
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.dblclick(cx, cy, { button: 'left' })
    return { cx, cy }
  }

  // Helper: assert VinylMusicStage is portaled to document.body, covers viewport, opacity > 0.9, and elementFromPoint hits stage
  async function assertStageVisuallyOnTop(label) {
    const stage = page.locator('.cs-vms-overlay')
    await stage.waitFor({ state: 'visible' })
    await page.waitForFunction(() => {
      const el = document.querySelector('.cs-vms-overlay')
      if (!el) return false
      const r = el.getBoundingClientRect()
      return Number(getComputedStyle(el).opacity) > 0.98 && Math.abs(r.width - window.innerWidth) <= 1 && Math.abs(r.height - window.innerHeight) <= 1
    })
    const metrics = await page.evaluate(() => {
      const el = document.querySelector('.cs-vms-overlay')
      if (!el) return null
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      const cx = Math.floor(window.innerWidth / 2)
      const cy = Math.floor(window.innerHeight / 2)
      const hit = document.elementFromPoint(cx, cy)
      return {
        isBodyChild: el.parentElement === document.body,
        width: r.width,
        height: r.height,
        vw: window.innerWidth,
        vh: window.innerHeight,
        opacity: Number(cs.opacity),
        zIndex: Number(cs.zIndex),
        hitInsideStage: Boolean(hit && el.contains(hit))
      }
    })
    assert.ok(metrics, `${label}: stage overlay exists`)
    assert.equal(metrics.isBodyChild, true, `${label}: mounted via Portal directly under document.body`)
    assert.ok(metrics.width >= metrics.vw - 2 && metrics.height >= metrics.vh - 2, `${label}: covers viewport`)
    assert.ok(metrics.opacity > 0.9, `${label}: opacity > 0.9 (actual=${metrics.opacity})`)
    assert.ok(metrics.zIndex >= 2000, `${label}: high top-layer z-index (actual=${metrics.zIndex})`)
    assert.equal(metrics.hitInsideStage, true, `${label}: elementFromPoint(center) hits stage, not underlying gallery`)
    return stage
  }

  // 3) Expand 3D Vinyl Music Stage via REAL mouse click on GlobalAudioDock "展开音乐台" button
  await realMouseClickCenter(page.locator('.cs-floating-pill-player button[aria-label="展开音乐台"]'))
  const stage = await assertStageVisuallyOnTop('dock-button-playing')
  const lyricsStatus = stage.getByRole('status').filter({ hasText: /未找到|已缓存/ })
  await lyricsStatus.filter({ hasText: '未找到' }).waitFor({ state: 'visible' })


  const audioAfterOpen = await page.evaluate(() => {
    const el = document.querySelector('audio')
    return { token: el?.__irStableAudioToken, paused: el?.paused }
  })
  assert.equal(audioAfterOpen.token, 'stable-audio-instance-v2b', 'Opening stage preserves exact <audio> instance')
  assert.equal(audioAfterOpen.paused, false, 'Opening stage keeps audio playing uninterrupted')

  // 4) Verify vinyl spin + tonearm engaged while playing, enlarged cover ratio (>= 60%), exact stylus groove contact, and stops on pause
  assert.equal(await stage.locator('.cs-vms-vinyl-rotor.is-playing').count(), 1, 'Vinyl rotor spins when playing')
  assert.equal(await stage.locator('.cs-vms-tonearm.is-playing').count(), 1, 'Tonearm engaged when playing')
  await page.waitForTimeout(560)
  const turntableGeoPlaying = await stage.evaluate(() => {
    const vinylEl = document.querySelector('.cs-vms-vinyl')
    const coverEl = document.querySelector('.cs-vms-center-label')
    const stylusEl = document.querySelector('[data-stylus-tip="true"]')
    const vinyl = vinylEl?.getBoundingClientRect()
    const stylus = stylusEl?.getBoundingClientRect()
    if (!vinylEl || !coverEl || !vinyl || !stylus || vinylEl.offsetWidth <= 0) return null
    const cx = vinyl.left + vinyl.width / 2
    const cy = vinyl.top + vinyl.height / 2
    const sx = stylus.left + stylus.width / 2
    const sy = stylus.top + stylus.height / 2
    // Use unrotated layout diameters (offsetWidth) because the inner rotor spins continuously
    const vinylR = vinylEl.offsetWidth / 2
    const coverR = coverEl.offsetWidth / 2
    const dist = Math.hypot(sx - cx, sy - cy)
    return { coverRatio: coverEl.offsetWidth / vinylEl.offsetWidth, vinylR, coverR, dist, normDist: dist / vinylR }
  })
  assert.ok(turntableGeoPlaying, 'Turntable geometry metrics computed')
  assert.ok(turntableGeoPlaying.coverRatio >= 0.59 && turntableGeoPlaying.coverRatio <= 0.68, `Album cover diameter ratio must be 60%-66% of vinyl disc (actual=${turntableGeoPlaying.coverRatio.toFixed(3)})`)
  assert.ok(
    turntableGeoPlaying.dist > turntableGeoPlaying.coverR + 4 && turntableGeoPlaying.dist < turntableGeoPlaying.vinylR - 4,
    `Playing stylus tip must land strictly in black vinyl groove outside 64% cover (coverR=${turntableGeoPlaying.coverR.toFixed(1)}, dist=${turntableGeoPlaying.dist.toFixed(1)}, vinylR=${turntableGeoPlaying.vinylR.toFixed(1)}, ratio=${turntableGeoPlaying.normDist.toFixed(3)})`
  )

  // Verify subtle 3D mouse tilt on right lyrics stage
  const lyricsBox = await stage.locator('.cs-vms-lyrics-tilt-host').boundingBox()
  assert.ok(lyricsBox, 'Lyrics tilt host exists')
  await page.mouse.move(lyricsBox.x + lyricsBox.width * 0.85, lyricsBox.y + lyricsBox.height * 0.2)
  await page.waitForTimeout(80)
  const lyricsTiltVal = await stage.locator('[data-vms-lyrics-tilt="true"]').evaluate(el => el.style.getPropertyValue('--lyrics-tilt'))
  assert.ok(lyricsTiltVal.includes('rotateX(') && lyricsTiltVal.includes('rotateY(') && !lyricsTiltVal.includes('rotateY(0deg)'), `Lyrics stage responds with subtle 3D tilt (actual=${lyricsTiltVal})`)
  await page.mouse.move(4, 4)
  await page.waitForTimeout(80)

  const armRead = () => stage.evaluate(() => {
    const arm = document.querySelector('.cs-vms-tonearm')
    const style = getComputedStyle(arm)
    const m = new DOMMatrix(style.transform)
    const angle = Math.atan2(m.b,m.a)*180/Math.PI
    const head = arm.querySelector('rect[x="-2.15"]')
    const center = document.querySelector('.cs-vms-center-label')
    const box = center.getBoundingClientRect()
    const mat = head.getScreenCTM()
    const pt = new DOMPoint(box.x+box.width/2,box.y+box.height/2).matrixTransform(mat.inverse())
    const gap = (Math.hypot(Math.max(0,Math.abs(pt.x)-1.05),Math.max(0,Math.abs(pt.y+0.3)-2.7))-1.325)*Math.hypot(mat.a,mat.b)-parseFloat(getComputedStyle(center).width)/2
    return {angle, gap, motion:style.animationName, period:style.animationDuration, target:parseFloat(style.getPropertyValue('--tonearm-angle')), duration:style.transitionDuration, deck:arm.offsetWidth}
  })
  const rail = await stage.locator('.cs-vms-seek-track').boundingBox()
  const scrub = r => page.mouse.move(rail.x + rail.width*r,rail.y+rail.height/2)
  await scrub(.05)
  await page.mouse.down()
  await page.waitForTimeout(650)
  const outer = await armRead()
  await scrub(.9)
  await page.waitForTimeout(70)
  const halfway = await armRead()
  await page.waitForTimeout(650)
  const inner = await armRead()
  await scrub(1)
  await page.waitForTimeout(650)
  const endArm = await armRead()
  console.log('ARM',JSON.stringify({outer,inner,endArm}))
  assert.equal(outer.duration, '0.23s')
  assert.equal(outer.motion, 'cs-vms-follow-groove')
  assert.equal(outer.period, await stage.locator('.cs-vms-vinyl-rotor').evaluate(el => getComputedStyle(el).animationDuration))
  assert.ok(halfway.angle > outer.angle && halfway.angle < inner.angle, JSON.stringify(halfway))
  assert.ok(inner.angle - outer.angle > 7.2)
  for (const [sample, ratio] of [[outer,.05],[inner,.9],[endArm,1]]) {
    assert.ok(Math.abs(sample.target - (1.5 + 9.05*ratio)) < .04)
    assert.ok(Math.abs(sample.angle - sample.target) <= .201 && sample.gap >= 3)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const still = await armRead()
  assert.equal(still.motion, 'none')
  assert.ok(still.gap >= 3 && Math.abs(still.angle-10.55) < .04)
  await page.setViewportSize({width:980,height:640})
  await page.waitForTimeout(350)
  const small = await armRead()
  console.log('ARM_LIMITS', JSON.stringify({still,small}))
  assert.ok(small.gap >= 3 && Math.abs(small.angle-10.55) < .04)
  await page.setViewportSize({width:1400,height:840})
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForTimeout(300)
  await scrub(.1)
  await page.mouse.up()
  await page.waitForTimeout(600)
  const timeA = await armRead()
  await page.waitForTimeout(750)
  const timeB = await armRead()
  console.log('ARM_LIVE',timeA.angle,timeB.angle)
  assert.ok(timeB.angle > timeA.angle && timeB.gap >= 3)

  // 4b) Interactive draggable tonearm physics:
  //     - Drag inward in groove -> shows frosted time pill without scrubbing audio mid-drag, seeks on release
  //     - Drag off outer rim (< 0.5deg) -> pill shows "松手暂停", pauses playback & parks at -11deg on release
  //     - Drag from parked rest into groove -> seeks & starts playback immediately on release
  //     - Short click (< 4px) on tonearm -> toggles pause/play cleanly
  const tonearmHandle = stage.locator('[data-tonearm-handle="true"]')
  await tonearmHandle.waitFor({ state: 'visible' })

  const getTonearmPoints = async (targetDeg) => stage.evaluate((_el, deg) => {
    const surface = document.querySelector('.cs-vms-deck-surface')?.getBoundingClientRect()
    const stylus = document.querySelector('[data-stylus-tip="true"]')?.getBoundingClientRect()
    if (!surface || !stylus) return null
    const rad = (deg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const bx = -2
    const by = 46
    const tx = 91 + (bx * cos - by * sin)
    const ty = 16 + (bx * sin + by * cos)
    return {
      stylusX: stylus.left + stylus.width / 2,
      stylusY: stylus.top + stylus.height / 2,
      targetX: surface.left + (tx / 100) * surface.width,
      targetY: surface.top + (ty / 100) * surface.height
    }
  }, targetDeg)

  // (i) Playing -> drag tonearm inward (~8deg, ~72% progress) -> verify preview pill & zero mid-drag scrub -> seek on drop
  const timeBeforeTonearmDrag = await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0)
  const dragToGroovePts = await getTonearmPoints(1.5 + 9.05 * 0.72)
  assert.ok(dragToGroovePts)
  await page.mouse.move(dragToGroovePts.stylusX, dragToGroovePts.stylusY)
  const handleCursor = await tonearmHandle.evaluate(el => getComputedStyle(el).cursor)
  assert.equal(handleCursor, 'grab', 'Tonearm grab hotzone exposes grab cursor')
  await page.mouse.down()
  await page.mouse.move(dragToGroovePts.targetX, dragToGroovePts.targetY, { steps: 10 })
  await stage.locator('[data-tonearm-preview="true"]').waitFor({ state: 'visible' })
  const dragMidState = await stage.evaluate(() => {
    const arm = document.querySelector('.cs-vms-tonearm')
    const pill = document.querySelector('[data-tonearm-preview="true"]')
    const audio = document.querySelector('audio')
    return {
      state: arm?.getAttribute('data-tonearm-state'),
      isDraggingClass: Boolean(arm?.classList.contains('is-dragging')),
      transitionDuration: arm ? getComputedStyle(arm).transitionDuration : '',
      pillText: pill?.textContent?.trim() ?? '',
      audioTime: audio?.currentTime ?? 0,
      audioPaused: Boolean(audio?.paused)
    }
  })
  assert.equal((await armRead()).motion, 'none')
  assert.equal(dragMidState.state, 'dragging', 'Tonearm enters dragging state while held')
  assert.equal(dragMidState.isDraggingClass, true, 'Tonearm disables CSS transition during active drag')
  assert.equal(dragMidState.transitionDuration, '0s', 'Tonearm tracks pointer at 60fps with 0s transition')
  assert.match(dragMidState.pillText, /\d{2}:\d{2}\s*\/\s*\d{2}:\d{2}/, `Time preview pill shows mm:ss / mm:ss (got "${dragMidState.pillText}")`)
  assert.ok(
    Math.abs(dragMidState.audioTime - timeBeforeTonearmDrag) < 2.2,
    `Dragging tonearm must NOT scrub audio.currentTime mid-drag (before=${timeBeforeTonearmDrag.toFixed(2)}, during=${dragMidState.audioTime.toFixed(2)})`
  )
  await page.mouse.up()
  await stage.locator('[data-tonearm-preview="true"]').waitFor({ state: 'hidden' })
  const afterGrooveDrop = await page.evaluate(() => {
    const audio = document.querySelector('audio')
    return { time: audio?.currentTime ?? 0, duration: audio?.duration ?? 0, paused: Boolean(audio?.paused) }
  })
  assert.equal(afterGrooveDrop.paused, false, 'Dropping tonearm inside groove while playing keeps audio playing')
  assert.ok(
    afterGrooveDrop.duration > 0 && afterGrooveDrop.time / afterGrooveDrop.duration > 0.55,
    `Dropping tonearm near inner groove seeks audio to corresponding progress (time=${afterGrooveDrop.time.toFixed(2)}/${afterGrooveDrop.duration.toFixed(2)})`
  )

  // (ii) Playing -> drag tonearm outside outer vinyl rim (-9deg < 0.5deg) -> pill shows "松手暂停" -> release pauses & parks
  const dragOffPts = await getTonearmPoints(-9)
  assert.ok(dragOffPts)
  await page.mouse.move(dragOffPts.stylusX, dragOffPts.stylusY)
  await page.mouse.down()
  await page.mouse.move(dragOffPts.targetX, dragOffPts.targetY, { steps: 10 })
  const pausePillText = await stage.locator('[data-tonearm-preview="true"]').innerText()
  assert.equal(pausePillText.trim(), '松手暂停', 'Dragging tonearm off vinyl outer rim previews pause action')
  await page.mouse.up()
  await page.waitForFunction(() => Boolean(document.querySelector('audio')?.paused))
  assert.equal(await stage.locator('.cs-vms-tonearm').getAttribute('data-tonearm-state'), 'parked', 'Releasing off outer rim parks tonearm')

  // (iii) Paused -> drag tonearm from parked rest back onto vinyl groove (~8.5deg) -> seeks & starts playback immediately!
  await page.waitForTimeout(560)
  const dragBackPts = await getTonearmPoints(8.5)
  assert.ok(dragBackPts)
  await page.mouse.move(dragBackPts.stylusX, dragBackPts.stylusY)
  await page.mouse.down()
  await page.mouse.move(dragBackPts.targetX, dragBackPts.targetY, { steps: 10 })
  await stage.locator('[data-tonearm-preview="true"]').waitFor({ state: 'visible' })
  await page.mouse.up()
  await page.waitForFunction(() => {
    const el = document.querySelector('audio')
    return Boolean(el && !el.paused)
  })
  assert.equal(await stage.locator('.cs-vms-tonearm').getAttribute('data-tonearm-state'), 'engaged', 'Dragging parked tonearm into groove engages and starts playback')

  // (iv) Short click (< 4px) on tonearm toggles pause and then resumes cleanly
  await page.waitForTimeout(160)
  const clickPts = await getTonearmPoints(8.5)
  assert.ok(clickPts)
  await page.mouse.move(clickPts.stylusX, clickPts.stylusY)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForFunction(() => Boolean(document.querySelector('audio')?.paused))
  await page.waitForTimeout(560)
  const resumeClickPts = await getTonearmPoints(-11)
  assert.ok(resumeClickPts)
  await page.mouse.move(resumeClickPts.stylusX, resumeClickPts.stylusY)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForFunction(() => {
    const el = document.querySelector('audio')
    return Boolean(el && !el.paused)
  })
  console.log('TONEARM_DRAG_PHYSICS_AND_CLICK_TOGGLE_PASS')

  await realMouseClickCenter(stage.locator('.cs-vms-main-play'))
  await page.waitForFunction(() => Boolean(document.querySelector('audio')?.paused))
  assert.equal(await stage.locator('.cs-vms-vinyl-rotor.is-playing').count(), 0, 'Vinyl rotor pauses cleanly')
  assert.equal(await stage.locator('.cs-vms-tonearm.is-playing').count(), 0, 'Tonearm retracts on pause')
  await page.waitForTimeout(560)
  const turntableGeoParked = await stage.evaluate(() => {
    const vinyl = document.querySelector('.cs-vms-vinyl')?.getBoundingClientRect()
    const stylus = document.querySelector('[data-stylus-tip="true"]')?.getBoundingClientRect()
    if (!vinyl || !stylus || vinyl.width <= 0) return null
    const cx = vinyl.left + vinyl.width / 2
    const cy = vinyl.top + vinyl.height / 2
    const sx = stylus.left + stylus.width / 2
    const sy = stylus.top + stylus.height / 2
    return { vinylR: vinyl.width / 2, dist: Math.hypot(sx - cx, sy - cy) }
  })
  assert.ok(
    turntableGeoParked && turntableGeoParked.dist > turntableGeoParked.vinylR,
    `Paused tonearm stylus must swing completely off vinyl disc (dist=${turntableGeoParked?.dist.toFixed(1)}, vinylR=${turntableGeoParked?.vinylR.toFixed(1)})`
  )

  await stage.getByRole('button', { name: '当前播放队列', exact: true }).click()
  const queue = stage.getByRole('complementary', { name: '当前播放队列' })
  await queue.waitFor({ state: 'visible' })
  assert.equal(await queue.locator('.cs-vms-queue-item').count(), 2, 'Playback queue is the custom album')
  await queue.getByText(/Bibo no Aozora/).waitFor({ state: 'visible' })
  await queue.getByRole('button', { name: '关闭播放队列' }).click()
  await queue.waitFor({ state: 'hidden' })

  await page.waitForFunction(() => window.__TEST_LYRICS_REQUESTS__.some(request => request.assetId === 101 && !request.refresh))
  const controls = stage.locator('.cs-vms-window-controls button[data-vms-no-drag]')
  assert.equal(await controls.count(), 4)
  assert.ok(await controls.evaluateAll(nodes => nodes.every(n => getComputedStyle(n).webkitAppRegion === 'no-drag')))
  await stage.getByTitle('真全屏', {exact:true}).click()
  await stage.getByTitle('退出真全屏').waitFor()
  await page.keyboard.press('Escape')
  await stage.getByTitle('真全屏', {exact:true}).waitFor()
  assert.ok(await stage.isVisible())
  await page.keyboard.press('F11')
  await stage.getByTitle('退出真全屏').waitFor()
  await page.keyboard.press('F11')
  await stage.getByTitle('真全屏',{exact:true}).waitFor()
  assert.equal(await stage.locator('.cs-vms-lyrics-toolbar').count(), 0)
  await stage.locator('.cs-vms-seek-track').hover()
  await stage.locator('.cs-vms-time').filter({hasText:/\d+:\d+/}).waitFor()
  const openTools = () => stage.getByRole('button', { name:'歌词', exact:true }).click()
  const tools = page.locator('.cs-vms-tools')
  await openTools()
  await tools.getByRole('button', { name: '自动匹配歌词', exact: true }).click()
  await page.getByRole('button',{name:'允许本次查询'}).click()
  await page.waitForFunction(() => window.__TEST_LYRICS_REQUESTS__.some(request => request.assetId === 101 && request.refresh))
  await lyricsStatus.filter({ hasText: '已缓存' }).waitFor({ state: 'visible' })
  await lyricsStatus.waitFor({ state:'hidden', timeout:3800 })
  await openTools()
  await tools.getByRole('button', { name: '重新匹配歌词', exact: true }).waitFor({ state: 'visible' })

  // Manual lyrics correction must keep the current asset and send both edited keywords.
  await tools.getByRole('button', { name: '手动搜词', exact: true }).click()
  const manualSearch = stage.getByRole('form', { name: '手动搜词' })
  const manualTitle = manualSearch.getByRole('textbox', { name: '歌名' })
  await manualTitle.fill('Corrected fixture title')
  const manualBox = await manualTitle.boundingBox()
  assert.ok(manualBox)
  await page.mouse.move(manualBox.x + 85, manualBox.y + manualBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(8, 160, { steps: 8 })
  await page.mouse.up()
  assert.ok(await manualSearch.isVisible(), 'Selection drag from manual search into the backdrop preserves the popover')
  await manualSearch.getByRole('textbox', { name: '歌手' }).fill('Fixture vocalist')
  await manualSearch.getByRole('button', { name: '搜索歌词' }).click()
  await manualSearch.waitFor({ state: 'hidden' })
  await page.getByRole('button',{name:'允许本次查询'}).click()
  await page.waitForFunction(() => window.__TEST_LYRICS_REQUESTS__.some(request =>
    request.assetId === 101 && request.refresh && request.title === 'Corrected fixture title' && request.artist === 'Fixture vocalist'))
  await lyricsStatus.filter({ hasText: '已缓存' }).waitFor({ state: 'visible' })

  // 5) Clicking a bilingual lyric seeks in place, preserving both paused and playing states.
  const lyricLines = stage.locator('.cs-vms-lyric-line')
  await lyricLines.nth(1).waitFor({ state: 'visible' })
  assert.equal(await lyricLines.count(), 3, 'Three bilingual lyric lines rendered')
  const secondTranslation = await lyricLines.nth(1).locator('.cs-vms-lyric-translation').textContent()
  assert.equal(secondTranslation?.trim(), '黑胶唱盘温柔旋转', 'Bilingual translation paired accurately')

  await realMouseClickCenter(lyricLines.nth(1).locator('.cs-vms-lyric-translation'))
  await page.waitForFunction(() => {
    const el = document.querySelector('audio')
    return Boolean(el && el.paused && Math.abs(el.currentTime - 4.2) < 0.1)
  })
  assert.equal(await stage.locator('.cs-vms-vinyl-rotor.is-playing').count(), 0, 'Paused lyric seek keeps the stage paused')
  assert.equal(await lyricLines.nth(1).getAttribute('aria-current'), 'true')
  await realMouseClickCenter(stage.locator('.cs-vms-main-play'))
  await page.waitForFunction(() => document.querySelector('audio')?.paused === false)
  await realMouseClickCenter(lyricLines.nth(1))
  await page.waitForFunction(() => {
    const el = document.querySelector('audio')
    return Boolean(el && !el.paused && el.currentTime >= 4.0 && el.currentTime <= 6.5)
  })
  assert.equal(await stage.locator('.cs-vms-vinyl-rotor.is-playing').count(), 1, 'Playing lyric seek keeps the vinyl spinning')

  await page.waitForTimeout(320)
  const lyricArm = await armRead()
  assert.ok(lyricArm.angle > 4.2 && lyricArm.angle < 6.5 && lyricArm.gap >= 3, JSON.stringify(lyricArm))
  console.log('ARM_LYRIC', lyricArm.angle)
  // 5b) Verify independent '添加翻译' modal binds plain Chinese lines onto existing timed lyrics & persists via saveAudioLyrics
  await openTools()
  await tools.locator('[data-vms-add-translation="true"]').click()
  await stage.locator('.cs-vms-translation-modal').waitFor({ state: 'visible' })
  await stage.locator('[data-vms-translation-input="true"]').fill('自定义第一句译文\n自定义第二句译文\n自定义第三句译文')
  await stage.locator('[data-vms-save-translation="true"]').click()
  await stage.locator('.cs-vms-translation-modal').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.__TEST_SAVED_LYRICS__.length === 1)
  const updatedSecondTranslation = await lyricLines.nth(1).locator('.cs-vms-lyric-translation').textContent()
  assert.equal(updatedSecondTranslation?.trim(), '自定义第二句译文', 'Custom translation immediately renders as bilingual line')

  // A pasted bilingual block includes credits, spacing and a lightly edited original anchor.
  await openTools()
  await tools.locator('[data-vms-add-translation="true"]').click()
  await stage.locator('[data-vms-translation-input="true"]').fill([
    '词曲：Fixture',
    '',
    'Rain falls over the wooden eaves!',
    '校准后的屋檐译文',
    'Composer: Fixture',
    'A warm turntable keeps spinning.',
    '校准后的唱盘译文',
    'Quiet midnight lingers',
    '校准后的午夜译文'
  ].join('\n'))
  await stage.getByText('已按原文锚点校准 3/3 句译文', { exact: true }).waitFor({ state: 'visible' })
  await stage.locator('[data-vms-save-translation="true"]').click()
  await stage.locator('.cs-vms-translation-modal').waitFor({ state: 'hidden' })
  assert.equal(await lyricLines.nth(1).locator('.cs-vms-lyric-translation').textContent(), '校准后的唱盘译文')
  const finalSave = await page.evaluate(() => window.__TEST_SAVED_LYRICS__.at(-1))
  assert.ok(finalSave.text.includes('[00:04.20]A warm turntable keeps spinning\n[00:04.20]校准后的唱盘译文'))
  assert.ok(!finalSave.text.includes('Composer: Fixture'))

  // 6) Verify VinylMusicStage topbar supports dragging main window + manual audio metadata edit with immediate sync & lyrics rematch
  const dragTopbar = stage.locator('[data-vms-drag-topbar="true"]')
  // Let Chromium commit the hit-test tree after removing the translation modal.
  await dragTopbar.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  assert.ok(await dragTopbar.evaluate(bar => {
    const r = bar.getBoundingClientRect()
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === bar
  }), 'The topbar centre must receive the native drag after modal dismissal')
  const topbarBox = await dragTopbar.boundingBox()
  assert.ok(topbarBox)
  await page.mouse.move(topbarBox.x + topbarBox.width * 0.5, topbarBox.y + topbarBox.height * 0.5)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForFunction(() => window.__TEST_WINDOW_DRAGS__ >= 1)
  const topbarHitPoints = await dragTopbar.evaluate(bar => {
    const rect = bar.getBoundingClientRect()
    const badge = bar.querySelector('.cs-vms-top-meta')
    const badgeRect = badge.getBoundingClientRect()
    const y = rect.y + rect.height / 2
    const clear = [0.12, 0.24, 0.38, 0.62, 0.76, 0.88].map(ratio => rect.x + rect.width * ratio)
      .filter(x => document.elementFromPoint(x, y) === bar)
    return { clear, y, badgeX: badgeRect.x + badgeRect.width / 2, badgePointerEvents: getComputedStyle(badge).pointerEvents }
  })
  assert.equal(topbarHitPoints.badgePointerEvents, 'none')
  assert.ok(topbarHitPoints.clear.length >= 2)
  const previousDrags = await page.evaluate(() => window.__TEST_WINDOW_DRAGS__)
  for (const x of [topbarHitPoints.clear[0], topbarHitPoints.badgeX, topbarHitPoints.clear.at(-1)]) {
    await page.mouse.move(x, topbarHitPoints.y)
    await page.mouse.down()
    await page.mouse.up()
  }
  await page.waitForFunction(previous => window.__TEST_WINDOW_DRAGS__ >= previous + 3, previousDrags)

  const lyricsBeforeMetaEdit = await page.evaluate(() => window.__TEST_LYRICS_REQUESTS__.length)
  await stage.locator('[data-vms-edit-meta="true"]').click()
  const metaModal = stage.locator('[data-vms-meta-modal="true"]')
  await metaModal.waitFor({ state: 'visible' })
  const metaTitle = metaModal.locator('input[aria-label="歌曲名称"]')
  await metaTitle.fill('晴天')
  const inputBox = await metaTitle.boundingBox()
  assert.ok(inputBox)
  await page.mouse.move(inputBox.x + 46, inputBox.y + inputBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(12, 135, { steps: 9 })
  await page.mouse.up()
  assert.ok(await metaModal.isVisible(), 'Dragging text from inside the editor into the overlay does not close it')
  // The browser targets the nearest common ancestor with the click when a selection exits the form.
  await metaTitle.dispatchEvent('pointerdown', { pointerId: 1, button: 0, isPrimary: true })
  await stage.getByRole('dialog', { name: '编辑歌曲信息' }).dispatchEvent('click', { button: 0 })
  assert.ok(await metaModal.isVisible(), 'Retargeted backdrop click must still require a backdrop pointerdown')
  const footer = await metaModal.locator('.cs-vms-translation-footer button').evaluateAll(buttons =>
    buttons.map(button => {
      const style = getComputedStyle(button)
      const text = document.createRange()
      text.selectNodeContents(button)
      return { whiteSpace: style.whiteSpace, shrink: style.flexShrink,
        buttonWidth: button.clientWidth, textWidth: text.getBoundingClientRect().width, lines: text.getClientRects().length }
    }))
  assert.ok(footer.every(button => button.whiteSpace === 'nowrap' && button.shrink === '0'
    && button.lines === 1 && button.buttonWidth >= button.textWidth), 'Editor action labels stay in one line without clipping')
  await page.mouse.click(12, 135)
  await metaModal.waitFor({ state: 'hidden' })
  await stage.locator('[data-vms-edit-meta="true"]').click()
  await metaTitle.fill('晴天')
  await metaModal.locator('input[aria-label="歌手名称"]').fill('周杰伦')
  await metaModal.locator('input[aria-label="专辑名称"]').fill('叶惠美')
  await metaModal.locator('[data-vms-meta-save="true"]').click()
  await metaModal.waitFor({ state: 'hidden' })
  await stage.locator('.cs-vms-track-heading h1', { hasText: '晴天' }).waitFor({ state: 'visible' })
  await stage.locator('.cs-vms-track-sub', { hasText: '周杰伦 · 叶惠美' }).waitFor({ state: 'visible' })
  await stage.locator('.cs-vms-top-meta', { hasText: '叶惠美 · MP3' }).waitFor({ state: 'visible' })
  await page.waitForFunction(prev => window.__TEST_LYRICS_REQUESTS__.length > prev, lyricsBeforeMetaEdit)
  const latestLyricsReq = await page.evaluate(() => window.__TEST_LYRICS_REQUESTS__.at(-1))
  assert.equal(latestLyricsReq.title, '晴天', 'Saving edited audio metadata auto-triggers lyrics rematch with new title')
  assert.equal(latestLyricsReq.artist, '周杰伦', 'Saving edited audio metadata auto-triggers lyrics rematch with new artist')
  assert.equal(await page.evaluate(() => window.__TEST_AUDIO_META_UPDATES__.length), 1, 'Frontend invokes reserved updateAudioMetadata bridge and gracefully falls back on host error')

  // 6b) Cycle play mode (order -> single -> shuffle) and verify persisted via saveUiSettings
  const modeBtn = stage.locator('button[aria-label^="播放模式"]')
  await realMouseClickCenter(modeBtn) // single
  await realMouseClickCenter(modeBtn) // shuffle
  await page.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('test-host-ui') ?? '{}')
    return saved?.mediaPlayer?.playMode === 'shuffle'
  })

  // 7) Press Escape to collapse stage -> verify smooth closing animation phase, overlay unmounts, and audio STILL playing on same element
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => {
    const el = document.querySelector('.cs-vms-overlay')
    return !el || el.getAttribute('data-vms-phase') === 'closing'
  })
  await stage.waitFor({ state: 'hidden' })
  const audioAfterClose = await page.evaluate(() => {
    const el = document.querySelector('audio')
    return { token: el?.__irStableAudioToken, paused: el?.paused }
  })
  assert.equal(audioAfterClose.token, 'stable-audio-instance-v2b', 'Closing stage preserves exact <audio> instance')
  assert.equal(audioAfterClose.paused, false, 'Closing stage via Escape keeps music playing seamlessly')

  // 7b) Switch into Notebook view while audio plays -> verify GlobalAudioDock stays portaled on document.body, opaque (>=0.9), anchored in lower viewport (NEVER drifts to top-left!)
  await page.locator('[data-notebook-category-id="cat-quick-notes"]').click()
  await page.locator('[data-notebook-workspace="true"]').waitFor({ state: 'visible' })
  await page.waitForTimeout(160)
  const dockMetricsInNotebook = await page.evaluate(() => {
    const el = document.querySelector('[data-global-audio-dock="true"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return {
      isBodyChild: el.parentElement === document.body,
      position: cs.position,
      opacity: Number(cs.opacity),
      zIndex: Number(cs.zIndex),
      top: r.top,
      left: r.left,
      bottom: r.bottom,
      width: r.width,
      vw: window.innerWidth,
      vh: window.innerHeight
    }
  })
  assert.ok(dockMetricsInNotebook, 'GlobalAudioDock remains mounted in Notebook view')
  assert.equal(dockMetricsInNotebook.isBodyChild, true, 'GlobalAudioDock is portaled directly under document.body')
  assert.equal(dockMetricsInNotebook.position, 'fixed', 'GlobalAudioDock uses fixed viewport positioning')
  assert.ok(dockMetricsInNotebook.opacity >= 0.9, `GlobalAudioDock stays crisp & opaque in Notebook (opacity=${dockMetricsInNotebook.opacity})`)
  assert.ok(dockMetricsInNotebook.zIndex >= 2300, `GlobalAudioDock stays above Notebook workspace (zIndex=${dockMetricsInNotebook.zIndex})`)
  assert.ok(dockMetricsInNotebook.top > dockMetricsInNotebook.vh * 0.5, `GlobalAudioDock stays in lower viewport half (top=${dockMetricsInNotebook.top}, vh=${dockMetricsInNotebook.vh})`)
  assert.equal(dockMetricsInNotebook.top < 120 && dockMetricsInNotebook.left < 120, false, 'GlobalAudioDock NEVER drifts to top-left corner')

  // Switch back to Audio view for remaining entry checks
  await page.locator('button.cs-side-item').filter({ has: page.getByText('音频', { exact: true }) }).first().click()
  await expectTracks([101, 102, 103])

  // 8) REAL mouse click on GlobalAudioDock LEFT cover/title trigger (.cs-pill-left) -> must NOT be swallowed by drag capture!
  await realMouseClickCenter(page.locator('.cs-floating-pill-player .cs-pill-left.cs-pill-stage-trigger'))
  await assertStageVisuallyOnTop('dock-left-cover-trigger')
  await page.keyboard.press('Escape')
  await stage.waitFor({ state: 'hidden' })

  // 9) Pause audio on dock -> REAL mouse click "展开音乐台" while PAUSED -> must still open!
  await realMouseClickCenter(page.locator('.cs-floating-pill-player .cs-pill-play-btn'))
  await page.waitForFunction(() => Boolean(document.querySelector('audio')?.paused))
  await realMouseClickCenter(page.locator('.cs-floating-pill-player button[aria-label="展开音乐台"]'))
  await assertStageVisuallyOnTop('dock-button-paused')
  assert.equal(await stage.locator('.cs-vms-vinyl-rotor.is-playing').count(), 0, 'Stage opens in paused state cleanly')
  await page.keyboard.press('Escape')
  await stage.waitFor({ state: 'hidden' })

  const dockRect = () => page.locator('.cs-floating-pill-player').boundingBox()
  const expandedRect = await dockRect()
  // 10) Switch dock to COMPACT mode -> wait for width transition -> REAL mouse click compact "展开音乐台" button -> must open!
  await realMouseClickCenter(page.locator('.cs-floating-pill-player button[aria-label="缩小播放器"]'))
  await page.locator('.cs-floating-pill-player.is-compact').waitFor({ state: 'visible' })
  await page.waitForFunction(() => {
    const el = document.querySelector('.cs-floating-pill-player.is-compact')
    return Boolean(el && el.getBoundingClientRect().width <= 210)
  })
  await page.waitForTimeout(60)
  async function checkCorner() {
    await page.waitForFunction(() => {
      const box = document.querySelector('.cs-floating-pill-player.is-compact')?.getBoundingClientRect()
      return box && Math.abs(innerWidth-box.right-16)<1 && Math.abs(innerHeight-box.bottom-16)<1
    })
    console.log('CORNER', await dockRect())
  }
  await checkCorner()
  const beforeResize = page.viewportSize()
  await page.setViewportSize({width:980,height:640})
  await checkCorner()
  await page.setViewportSize(beforeResize)
  await checkCorner()
  await realMouseClickCenter(page.locator('.cs-pill-expand-target'))
  await page.waitForFunction(old => {
    const box = document.querySelector('.cs-floating-pill-player:not(.is-compact)')?.getBoundingClientRect()
    return box && Math.abs(old.x-box.x)<1 && Math.abs(old.y-box.y)<1 && Math.abs(old.width-box.width)<1
  }, expandedRect)
  await realMouseClickCenter(page.locator('.cs-floating-pill-player button[aria-label="缩小播放器"]'))
  await checkCorner()
  await realMouseClickCenter(page.locator('.cs-floating-pill-player.is-compact button[aria-label="展开音乐台"]'))
  await assertStageVisuallyOnTop('dock-compact-stage-button')
  await page.locator('.cs-island-spectrum[data-spectrum-source="idle"]').waitFor({state:'attached'})
  await page.keyboard.press('Escape')
  await stage.waitFor({ state: 'hidden' })

  // 11) REAL mouse DOUBLE-CLICK a regular audio card -> plays and opens 3D Vinyl Music Stage!
  const firstAudioCard = page.locator('.cs-gallery-card[data-media-kind="audio"]').first()
  await firstAudioCard.waitFor({ state: 'visible' })
  await realMouseDblClickCenter(firstAudioCard)
  await assertStageVisuallyOnTop('gallery-audio-card-dblclick')
  await scrub(.7)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForFunction(() => Number(document.querySelector('.cs-vms-tonearm').dataset.tonearmAngle) > 7)
  const priorSource = await page.locator('audio').first().evaluate(el => el.currentSrc)
  await stage.locator('button[aria-label="下一首"]').click()
  await page.waitForFunction(previous => {
    const audio = document.querySelector('audio')
    return audio.currentSrc && audio.currentSrc !== previous && audio.readyState >= 2 && !audio.paused
  }, priorSource)
  await page.waitForTimeout(360)
  const switched = await armRead()
  assert.ok(switched.angle > 1.2 && switched.angle < 3 && switched.gap >= 3, JSON.stringify(switched))
  console.log('ARM_NEXT', switched.angle)
  await page.waitForFunction(() => {
    const el = document.querySelector('audio')
    return Boolean(el && !el.paused)
  })
  await page.keyboard.press('Escape')
  await stage.waitFor({ state: 'hidden' })

  await side('歌手与专辑').click()
  const wall = page.locator('.ir-music')
  await wall.getByText('精选专辑',{exact:false}).waitFor()
  await wall.getByText('单曲 / Singles',{exact:false}).waitFor()
  const batches = await page.evaluate(()=>window.__TEST_META_BATCHES__)
  await side(musicView).click()
  await expectTracks([101,102])
  await side('歌手与专辑').click()
  await wall.getByText('单曲 / Singles',{exact:false}).waitFor()
  assert.equal(await page.evaluate(()=>window.__TEST_META_BATCHES__),batches,'Immediate reopen reuses metadata')
  await wall.getByRole('button',{name:'歌手',exact:true}).click()
  await wall.locator('.artist').first().waitFor()
  await wall.getByRole('button',{name:/待整理/}).click()
  await wall.locator('.ir-return').click()
  await wall.getByRole('button',{name:'专辑',exact:true}).click()
  await wall.getByRole('button',{name:'单曲',exact:true}).click()
  assert.equal(await wall.getByText('精选专辑',{exact:false}).count(),0)
  await wall.getByRole('button',{name:'全部',exact:true}).click()
  await page.screenshot({path: join(scratch,'collections.png')})
  await page.locator('.cs-titlebar-theme-btn').click()
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light')
  await page.screenshot({path:join(scratch,'collections-light.png')})
  await wall.locator('.album').filter({hasText:revisedAlbum}).click()
  assert.equal(await wall.locator('.ir-track').count(),2)
  await wall.locator('.ir-track').filter({hasText:'晴天'}).getByRole('button',{name:'编辑歌曲信息'}).click()
  await page.getByRole('button',{name:'本地文件',exact:true}).click()
  await page.getByText('cover.jpg',{exact:true}).waitFor()
  await page.locator('[data-vms-meta-save]').click()
  await wall.locator('.ir-track img[src*="cover.jpg"]').first().waitFor({state:'attached'})
  await wall.locator('.ir-track').filter({hasText:'晴天'}).getByRole('button',{name:'编辑歌曲信息'}).click()
  await page.getByRole('button',{name:'恢复默认封面'}).click()
  await page.getByText('将恢复默认封面',{exact:true}).waitFor()
  await page.getByLabel('专辑名称').fill('')
  await page.locator('[data-vms-meta-save]').click()
  await page.locator('[data-vms-meta-save]').waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.__TEST_AUDIO_META_UPDATES__.at(-1).assetId),101)
  await wall.locator('.ir-track img[src*="cover.jpg"]').first().waitFor({state:'detached'})
  await wall.locator('.ir-return').click()
  await wall.getByRole('button',{name:'待整理 (1 首)'}).click()
  await wall.locator('.ir-track').filter({hasText:'晴天'}).getByRole('button',{name:'编辑歌曲信息'}).click()
  await page.getByLabel('专辑名称').fill('叶惠美')
  await page.getByRole('button',{name:'本地文件',exact:true}).click()
  await page.locator('[data-vms-meta-save]').click()
  await wall.getByText('暂无曲目').waitFor()
  await wall.locator('.ir-return').click()
  await wall.getByRole('button',{name:'待整理 (0 首)'}).waitFor()
  await wall.locator('.album').filter({hasText:revisedAlbum}).click()
  await wall.getByRole('button',{name:'播放全部'}).click()
  await wall.getByRole('button',{name:'展开音乐台'}).click()
  await stage.waitFor()
  await stage.locator('.cs-vms-track-heading h1',{hasText:'晴天'}).waitFor()
  await page.waitForFunction(()=>!document.querySelector('audio').paused)
  await page.waitForTimeout(400)
  await page.screenshot({path:join(scratch,'stage.png')})
  await stage.locator('.window-close').hover()
  assert.equal(await stage.locator('.window-close').getAttribute('title'),'关闭窗口')
  await stage.getByRole('button',{name:'当前播放队列'}).click()
  assert.equal(await stage.locator('.cs-vms-queue-item').count(),2)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await stage.waitFor({state:'hidden'})
  await side(musicView).click()

  // Removing either custom group leaves the music and file-browser references independent.
  for (const [kind, name] of [['专辑', revisedAlbum], ['歌手', revisedArtist]]) {
    await side(name).click({ button: 'right' })
    await contextAction(`删除${kind}`).click()
    await dialog.getByRole('button', { name: `删除${kind}`, exact: true }).click()
    await side(name).waitFor({ state: 'hidden' })
  }
  await side(musicView).click()
  await expectTracks([101, 102])
  await side(audioView).click()
  await expectTracks([101, 102, 103])

  console.log('PASS vinylMusicStage.smoke.mjs (real-mouse dock button, left cover trigger, paused mode, compact mode, gallery dblclick, portal top-layer, host lyrics match and bilingual click-to-seek, playMode persistence, independent music library and persistent album/artist references)')
} finally {
  await browser?.close()
  await server?.close()
}
