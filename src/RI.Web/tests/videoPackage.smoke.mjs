import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const [playwrightModule, port] = process.argv.slice(2)
const { chromium } = await import(pathToFileURL(playwrightModule).href)
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
try {
  const page = browser.contexts()[0].pages()[0]
  page.setDefaultTimeout(12000)
  const nav = name => page.getByText(name, { exact: true }).filter({ visible: true }).first().evaluate(el => el.click())
  await page.locator('.cs-gallery-card').first().waitFor()
  await nav('视频')
  const card = page.locator('.cs-gallery-card').filter({ has: page.locator('.cs-card-center-play') }).first()
  const button = card.locator('.cs-card-center-play')
  const video = card.locator('video[data-asset-id]')
  await button.waitFor()
  assert.equal(await video.count(), 0)
  await button.hover({ force: true })
  await button.click()
  await page.waitForFunction(() => {
    const node = document.querySelector('.cs-gallery-card video[data-asset-id]')
    return node && !node.paused && node.currentTime > .1 && node.videoWidth === 320
  })
  assert.equal(await button.getAttribute('data-card-playing'), 'true')
  assert.equal(await page.locator('.cs-pill-play-btn').getAttribute('aria-label'), '暂停')
  await button.click()
  assert.equal(await video.evaluate(node => node.paused), true)
  assert.equal(await button.getAttribute('data-card-playing'), 'false')
  assert.equal(await page.locator('.cs-pill-play-btn').getAttribute('aria-label'), '播放')
  const pausedAt = await video.evaluate(node => node.currentTime)
  await nav('图像')
  await video.waitFor({ state: 'detached' })
  await nav('视频')
  await video.waitFor({ state: 'attached' })
  assert.deepEqual(await video.evaluate(node => [node.paused, node.autoplay, node.currentTime]), [true, false, pausedAt])
  await page.evaluate(() => {
    window.popoutClicks = []
    for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick']) {
      document.addEventListener(type, event => window.popoutClicks.push([
        event.type, event.detail, event.target?.className?.baseVal ?? event.target?.className,
        Boolean(event.target?.closest('.cs-gallery-card')),
        document.querySelector('.cs-masonry-stage')?.classList.contains('is-reflowing')
      ]), true)
    }
  })
  let viewer
  try {
    [viewer] = await Promise.all([
      page.context().waitForEvent('page', { timeout: 6500 }),
      card.dblclick({ position: { x: 24, y: 30 } })
    ])
  } catch (error) {
    console.error('POPOUT_CLICK_TRACE', await page.evaluate(() => window.popoutClicks))
    throw error
  }
  await viewer.locator('.cs-sv-video').waitFor({ state: 'attached' })
  await video.waitFor({ state: 'detached' })
  console.log('PACKAGED_WEBVIEW2_H264_PLAY_PAUSE_AND_POPOUT=PASS')
} finally { await browser.close() }
