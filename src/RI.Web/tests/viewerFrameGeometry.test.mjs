import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clampViewerDragOffset,
  computeViewerFramePlacement,
  computeViewerFrameSize
} from '../src/utils/viewerFrameGeometry.ts'

test('computeViewerFrameSize fits portrait videos tightly and expands outward for side panel', () => {
  const landscape = computeViewerFrameSize({
    viewportWidth: 1400,
    viewportHeight: 820,
    mediaWidth: 1920,
    mediaHeight: 1080,
    isVideo: true,
    isAudio: false,
    sidePanelWidth: 0,
    maximized: false
  })
  const portraitClosed = computeViewerFrameSize({
    viewportWidth: 1400,
    viewportHeight: 820,
    mediaWidth: 1080,
    mediaHeight: 1920,
    isVideo: true,
    isAudio: false,
    sidePanelWidth: 0,
    maximized: false
  })
  const portraitWithDrawer = computeViewerFrameSize({
    viewportWidth: 1400,
    viewportHeight: 820,
    mediaWidth: 1080,
    mediaHeight: 1920,
    isVideo: true,
    isAudio: false,
    sidePanelWidth: 296,
    maximized: false
  })

  assert.equal(landscape.isPortrait, false)
  assert.equal(portraitClosed.isPortrait, true)
  assert.ok(portraitClosed.width < landscape.width - 300, `Portrait width ${portraitClosed.width} should be much narrower than landscape ${landscape.width}`)
  assert.equal(portraitWithDrawer.width, portraitClosed.width + 296, 'Opening side panel expands portrait theater outward without shrinking media column')
  assert.equal(portraitWithDrawer.mainWidth, portraitClosed.mainWidth)
})

test('clampViewerDragOffset keeps viewer titlebar strictly reachable inside viewport', () => {
  const clamped = clampViewerDragOffset(
    { x: 3000, y: -2000 },
    900,
    680,
    1400,
    820
  )
  const baseLeft = (1400 - 900) / 2
  const baseTop = (820 - 680) / 2
  const finalLeft = baseLeft + clamped.x
  const finalTop = baseTop + clamped.y

  assert.ok(finalTop >= 8, `Topbar must stay >= 8px from top edge (got ${finalTop})`)
  assert.ok(finalLeft <= 1400 - 180, `At least 180px of titlebar must stay inside right edge (got ${finalLeft})`)

  const clampedBottom = clampViewerDragOffset(
    { x: -3000, y: 3000 },
    900,
    680,
    1400,
    820
  )
  assert.ok(baseTop + clampedBottom.y <= 820 - 48, 'Topbar must stay >= 48px above bottom edge')
  assert.ok(baseLeft + clampedBottom.x + 900 >= 180, 'At least 180px of titlebar must stay inside left edge')
})

test('computeViewerFramePlacement locks main video left edge when opening episode drawer and only clamps if near right viewport edge', () => {
  const closed = computeViewerFramePlacement({
    viewportWidth: 1400,
    viewportHeight: 820,
    mediaWidth: 1080,
    mediaHeight: 1920,
    isVideo: true,
    isAudio: false,
    sidePanelWidth: 0,
    maximized: false
  }, { x: 0, y: 0 })

  const opened = computeViewerFramePlacement({
    viewportWidth: 1400,
    viewportHeight: 820,
    mediaWidth: 1080,
    mediaHeight: 1920,
    isVideo: true,
    isAudio: false,
    sidePanelWidth: 296,
    maximized: false
  }, { x: 0, y: 0 })

  assert.equal(opened.left, closed.left, 'Main portrait video left edge stays completely stationary when drawer opens')
  assert.equal(opened.mainWidth, closed.mainWidth, 'Main portrait video width stays completely stationary when drawer opens')
  assert.equal(opened.width, closed.width + 296, 'Drawer grows strictly outward to the right')

  // When dragged near the right edge, opening the drawer applies minimum leftward clamp to prevent clipping
  const nearRight = computeViewerFramePlacement({
    viewportWidth: 1400,
    viewportHeight: 820,
    mediaWidth: 1080,
    mediaHeight: 1920,
    isVideo: true,
    isAudio: false,
    sidePanelWidth: 296,
    maximized: false
  }, { x: 380, y: 0 })
  assert.ok(nearRight.left + nearRight.width <= 1400 - 16, 'Right edge stays safely clamped inside viewport')
})
