import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const percentile = (values, ratio) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)] ?? 0
}

export async function verifyDrawerPerformance(page, requireCache = true) {
  const scroller = page.locator('.cs-canvas-scroll')
  await page.waitForFunction(() => document.querySelector('.cs-canvas-scroll')?.scrollHeight > 400000)
  const configs = ['left', 'right', 'left', 'right']
  const buttons = {
    left: '.cs-floating-bar button[aria-label="切换左侧抽屉"]',
    right: '.cs-floating-bar button[aria-label="切换检查抽屉"]'
  }
  const initial = await page.evaluate(buttons => {
    window.drawerBenchmarkNodes = ['.cs-sidebar', '.cs-inspector', '.cs-sidebar .cs-collapse-wrap',
      '.cs-inspector .cs-inspector-head'].map(selector => document.querySelector(selector))
    if (!window.drawerBenchmarkNodes.every(Boolean)) throw Error('Drawer content nodes are missing')
    for (const side of ['left', 'right']) {
      if (document.querySelector('.cs-drawer-shell.' + side).classList.contains('open'))
        document.querySelector(buttons[side]).click()
    }
    return document.querySelector('.cs-canvas-scroll').scrollHeight
  }, buttons)
  assert.ok(initial > 400000)
  if (requireCache) await page.waitForFunction(() =>
    performance.getEntriesByName('ir.drawer.layout.warm').length >= 1)
  await page.waitForTimeout(320)
  const samples = []
  for (const side of [...configs, ...configs]) {
    samples.push(await page.evaluate(async ({ side, button }) => {
      const workspace = document.querySelector('.cs-workspace')
      const stage = document.querySelector('.cs-masonry-stage')
      const scroller = document.querySelector('.cs-canvas-scroll')
      const widths = new Set()
      const delays = []
      const panel = document.querySelector('.cs-drawer-shell.' + side).firstElementChild
      let peakClipGap = 0
      const start = performance.now()
      document.querySelector(button).click()
      let previous = start
      do {
        await new Promise(resolve => requestAnimationFrame(resolve))
        const now = performance.now()
        delays.push(now - previous)
        previous = now
        widths.add(scroller.clientWidth)
        const outer = workspace.getBoundingClientRect()
        const clip = scroller.getBoundingClientRect()
        const edge = panel.getBoundingClientRect()
        peakClipGap = Math.max(peakClipGap, side === 'right'
          ? Math.min(outer.right, edge.left) - clip.right
          : clip.left - Math.max(outer.left, edge.right))
      } while (previous - start < 330)
      const left = document.querySelector('.cs-drawer-shell.left')
      const right = document.querySelector('.cs-drawer-shell.right')
      const visibleCards = [...stage.querySelectorAll('.cs-gallery-card')].filter(card => {
        const rect = card.getBoundingClientRect()
        const view = scroller.getBoundingClientRect()
        return rect.top < view.bottom && rect.bottom > view.top
      })
      const bound = workspace.getBoundingClientRect()
      const leftBound = left.classList.contains('open') ? left.getBoundingClientRect().right : bound.left
      const rightBound = right.classList.contains('open') ? right.getBoundingClientRect().left : bound.right
      const lookup = performance.getEntriesByName('ir.drawer.layout.hit').findLast(entry => entry.startTime >= start)
      const miss = performance.getEntriesByName('ir.drawer.layout.miss').findLast(entry => entry.startTime >= start)
      const nodes = ['.cs-sidebar', '.cs-inspector', '.cs-sidebar .cs-collapse-wrap',
        '.cs-inspector .cs-inspector-head'].map(selector => document.querySelector(selector))
      return {
        side, peakClipGap, firstFrame: delays[0], frameIntervals: delays.slice(1), widths: [...widths],
        state: Number(left.classList.contains('open')) + 2 * Number(right.classList.contains('open')),
        lookupMs: lookup?.duration ?? null, miss: Boolean(miss),
        sameNodes: nodes.every((node, i) => node === window.drawerBenchmarkNodes[i]),
        clear: visibleCards.length > 0 && visibleCards.every(card => {
          const r = card.getBoundingClientRect()
          return r.left >= leftBound - 1 && r.right <= rightBound + 1
        })
      }
    }, { side, button: buttons[side] }))
  }
  assert.equal(new Set(samples.map(sample => sample.state)).size, 4)
  assert.equal(new Set(samples.flatMap(sample => sample.widths)).size, 4)
  assert.ok(samples.every(sample => sample.sameNodes))
  const hits = samples.filter(sample => sample.lookupMs !== null)
  const report = {
    hitCount: hits.length, switches: samples.length,
    lookupMaxMs: Math.max(0, ...hits.map(sample => sample.lookupMs)),
    firstFrameMedianMs: percentile(samples.map(sample => sample.firstFrame), .5),
    firstFrameP95Ms: percentile(samples.map(sample => sample.firstFrame), .95),
    travelFrameP95Ms: percentile(samples.flatMap(sample => sample.frameIntervals), .95),
    inFlightWidths: samples.map(sample => sample.widths.length),
    clear: samples.every(sample => sample.clear)
  }
  console.log(requireCache ? 'DRAWERS_OPTIMIZED' : 'DRAWERS_BASELINE', JSON.stringify(report))
  if (requireCache) {
    assert.ok(samples.every(s => s.peakClipGap <= 1), 'Drawer exposed a clipped strip: ' + JSON.stringify(samples.map(s => s.peakClipGap)))
    // The first left switch can be cold. Right toggles and the entire
    // second sweep must reuse the four visited combinations.
    assert.ok(samples.filter((sample,i)=>i>=configs.length || sample.side==='right').every(sample=>sample.lookupMs!==null && !sample.miss))
    assert.ok(samples.every(sample => sample.widths.length === 1 && sample.clear), JSON.stringify(samples))
    assert.ok(report.lookupMaxMs < 2, JSON.stringify(report))
  }
  await scroller.evaluate(el => { if (el.scrollTop !== 0) throw Error('Drawer switches must preserve initial scroll anchor') })
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [playwrightModule, port, mode] = process.argv.slice(2)
  const { chromium } = await import(pathToFileURL(playwrightModule).href)
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
  try {
    const page = browser.contexts()[0].pages()[0]
    page.setDefaultTimeout(20000)
    await verifyDrawerPerformance(page, mode !== 'baseline')
  } finally { await browser.close() }
}
