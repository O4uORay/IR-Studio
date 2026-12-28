import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const [playwrightModule, port] = process.argv.slice(2)
if (!playwrightModule || !/^\d+$/.test(port ?? '')) throw new Error('Pass Playwright module and the isolated WebView2 port')
const { chromium } = await import(pathToFileURL(playwrightModule).href)
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
const page = browser.contexts()[0].pages()[0]
page.setDefaultTimeout(30_000)
const errors = []
page.on('pageerror', error => errors.push(error.message))

try {
  const card = page.locator('.cs-gallery-card').first()
  await card.waitFor({ state: 'attached', timeout: 30_000 })
  await page.getByRole('button', { name: '切换左侧抽屉' }).evaluate(button => {
    if (!document.querySelector('.cs-drawer-shell.left').classList.contains('open')) button.click()
  })
  const clickEntry = label => page.getByText(label, { exact: true }).filter({ visible: true }).first()
    .evaluate(element => element.click())
  await clickEntry('warmup')
  await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 6)
  await page.evaluate(() => {
    window.batchTwoScrollEvents = 0
    document.addEventListener('scroll', event => {
      if (event.target instanceof HTMLElement && event.target.matches('.cs-canvas-scroll'))
        window.batchTwoScrollEvents++
    }, true)
  })

  const measureFirstScreen = () => page.evaluate(() => {
    const scroll = document.querySelector('.cs-canvas-scroll')
    const viewport = scroll.getBoundingClientRect()
    const visible = [...scroll.querySelectorAll('.cs-gallery-card')].filter(tile => {
      const rect = tile.getBoundingClientRect()
      return rect.bottom > viewport.top && rect.top < viewport.bottom
    })
    const ready = visible.map(tile => tile.querySelector('img[data-thumb-ready="1"]')).filter(img => img?.naturalWidth)
    return { visible: visible.length, ready: ready.length, scrollTop: scroll.scrollTop,
      scrollEvents: window.batchTwoScrollEvents, mapped: ready.filter(img => img.src.includes('ir-thumbnails-')).length }
  })

  for (const label of ['图像', '全部素材']) {
    await clickEntry('warmup')
    await page.waitForFunction(() => document.querySelectorAll('.cs-gallery-card').length === 6)
    const entered = Date.now()
    await clickEntry(label)
    await page.waitForFunction(() => {
      const scroll = document.querySelector('.cs-canvas-scroll')
      if (!scroll || scroll.scrollHeight < 100_000) return false
      const viewport = scroll.getBoundingClientRect()
      const cards = [...scroll.querySelectorAll('.cs-gallery-card')].filter(tile => {
        const rect = tile.getBoundingClientRect()
        return rect.bottom > viewport.top && rect.top < viewport.bottom
      })
      return cards.length > 6 && cards.every(tile => tile.querySelector('img[data-thumb-ready="1"]')?.naturalWidth)
    })
    const observed = await measureFirstScreen()
    assert.equal(observed.scrollEvents, 0)
    assert.equal(observed.scrollTop, 0)
    assert.equal(observed.ready, observed.visible)
    assert.ok(observed.mapped > 0)
    console.log('BATCH_TWO_FIRST_SCREEN', label, Date.now() - entered, observed)
  }

  await card.evaluate(element => element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, button: 2, clientX: innerWidth - 3, clientY: innerHeight - 3
  })))
  const menu = page.locator('.cs-context-menu').first()
  await menu.waitFor()
  await page.waitForTimeout(240)
  const menuBox = await menu.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom, right: rect.right, width: innerWidth, height: innerHeight,
      origin: element.style.transformOrigin }
  })
  console.log('BATCH_TWO_MENU', menuBox)
  assert.ok(menuBox.bottom <= menuBox.height && menuBox.right <= menuBox.width && menuBox.top >= 0)
  assert.ok(menuBox.origin.includes('bottom') && menuBox.top < menuBox.height - 40)

  const device = await page.context().newCDPSession(page)
  const inspector = page.getByRole('button', { name: '切换检查抽屉' })
  await inspector.evaluate(button => { if (!button.classList.contains('active')) button.click() })
  await device.send('Emulation.setDeviceMetricsOverride', { width: 590, height: 540, deviceScaleFactor: 1, mobile: false })
  await page.waitForTimeout(450)
  const toolbar = await page.locator('.cs-bar-add-btn').evaluate(button => {
    const rect = button.getBoundingClientRect()
    const element = button.closest('.cs-floating-bar')
    const bar = element.getBoundingClientRect()
    return { buttonWidth: rect.width, right: rect.right, barRight: bar.right, windowWidth: innerWidth,
      buttonText: button.textContent, labelWidth: button.querySelector('span').getBoundingClientRect().width,
      barClasses: element.className }
  })
  console.log('BATCH_TWO_TOOLBAR', toolbar)
  assert.ok(toolbar.buttonWidth > 0 && toolbar.labelWidth > 0 && toolbar.right <= toolbar.barRight + 1 && toolbar.right <= toolbar.windowWidth + 1)
  await device.send('Emulation.clearDeviceMetricsOverride')
  const scrollSample = await page.evaluate(async () => {
    const scroll = document.querySelector('.cs-canvas-scroll')
    const times = []
    for (let i = 0; i <= 120; i++) {
      const time = await new Promise(requestAnimationFrame)
      times.push(time)
      scroll.scrollTop += 36
    }
    const durations = times.slice(1).map((time,i) => time-times[i]).sort((a,b) => a-b)
    return { frames:durations.length, averageFps:120000/(times.at(-1)-times[0]),
      p95Ms:durations[Math.ceil(durations.length*0.95)-1], distance:scroll.scrollTop }
  })
  assert.ok(scrollSample.distance > 4000)
  console.log('PACKAGE_SCROLL',scrollSample)
  await page.locator('.cs-canvas-scroll').evaluate(el=>{el.scrollTop=0})
  assert.deepEqual(errors, [])
  console.log('BATCH_TWO_PACKAGE=PASS')
} finally {
  await browser.close()
}
