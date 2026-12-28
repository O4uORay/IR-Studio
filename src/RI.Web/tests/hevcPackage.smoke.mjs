import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const [playwrightModule, port, mode] = process.argv.slice(2)
const { chromium } = await import(pathToFileURL(playwrightModule).href)
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
try {
  const page = browser.contexts()[0].pages()[0]
  page.setDefaultTimeout(45000)
  await page.locator('.cs-gallery-card').first().waitFor()
  await page.getByRole('button', { name: '切换左侧抽屉' }).evaluate(button => {
    if (!document.querySelector('.cs-drawer-shell.left').classList.contains('open')) button.click()
  })
  await page.getByText('视频', { exact: true }).filter({ visible: true }).first().evaluate(node => node.click())
  const fixtures = ['lv_0_20251202183239.mp4', 'lv_0_20250621201121.mp4', 'lv_0_20241206123517.mp4']
  const state = node => ({
    width: node.videoWidth, height: node.videoHeight, duration: node.duration, position: node.currentTime,
    frames: node.getVideoPlaybackQuality().totalVideoFrames, error: node.error?.code ?? null,
    paused: node.paused, compat: new URL(node.currentSrc || node.src).searchParams.get('compat'),
    hevc: node.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"')
  })
  for (const name of mode === 'baseline' ? fixtures.slice(0, 1) : fixtures) {
    const card = page.locator('.cs-gallery-card').filter({ has: page.locator('img[alt="' + name + '"]') }).first()
    const control = card.locator('.cs-card-center-play')
    const node = card.locator('video[data-asset-id]')
    await control.hover({ force: true })
    await control.click()
    await node.waitFor({ state: 'attached' })
    const id = await card.getAttribute('data-asset-card-id')
    if (mode === 'baseline') {
      await page.waitForFunction(id => {
        const video = document.querySelector('video[data-asset-id="' + id + '"]')
        return video && (video.currentTime > .25 || video.error)
      }, id, { timeout: 12000 })
      console.log('ORIGINAL_WEBVIEW2_HEVC', JSON.stringify(await node.evaluate(state)))
      assert.ok((await node.evaluate(state)).frames === 0, 'Expected the baseline to reproduce audio-only playback')
      continue
    }
    await page.waitForFunction(id => {
      const video = document.querySelector('video[data-asset-id="' + id + '"]')
      return video && video.currentTime > .1 && video.videoWidth > 0 &&
        video.getVideoPlaybackQuality().totalVideoFrames > 1 && !video.paused
    }, id, { timeout: 40000 })
    const observed = await node.evaluate(state)
    assert.equal(observed.compat, '1')
    await card.locator('img[data-thumb-ready="1"]').waitFor()
    assert.ok(await card.locator('img[data-thumb-ready="1"]').evaluate(image => image.naturalWidth > 0))
    await control.click()
    assert.equal(await node.evaluate(video => video.paused), true)
    console.log('HEVC_WEBVIEW2_VIDEO_AND_POSTER', name, JSON.stringify(observed))
  }
  if (mode !== 'baseline') {
    const card = page.locator('.cs-gallery-card').filter({ has: page.locator('img[alt="' + fixtures.at(-1) + '"]') }).first()
    await card.evaluate(element => element.click())
    const inspector = page.locator('.cs-inspector')
    await inspector.locator('.cs-insp-minimal-play').click()
    await page.waitForFunction(() => {
      const video = document.querySelector('.cs-inspector-video')
      return video && video.currentTime > .08 && video.getVideoPlaybackQuality().totalVideoFrames > 1
    })
    const [viewer] = await Promise.all([
      page.context().waitForEvent('page', { timeout: 10000 }),
      card.dblclick({ position: { x: 24, y: 30 } })
    ])
    await viewer.waitForFunction(() => {
      const video = document.querySelector('.cs-sv-video')
      return video && video.currentTime > .08 && video.getVideoPlaybackQuality().totalVideoFrames > 1
    })
    console.log('HEVC_COMPAT_PACKAGE=PASS (gallery, posters, inspector and standalone)')
  }
} finally { await browser.close() }
