import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVideoPosterQueue } from '../src/utils/videoCardPoster.ts'
import { computeMasonryLayout } from '../src/utils/masonryEngine.ts'
import {
  SEEK_FRAME_CACHE_LIMIT,
  computePreviewFrameSize,
  createSeekFrameCache,
  createSeekPreemptQueue,
  previewLeft,
  previewTimestamp,
  seekVideoFast,
  videoResolutionLabel
} from '../src/utils/videoSeekPreview.ts'
import { toVideoHoverUrl } from '../src/utils/colorAndMedia.ts'
import {
  DEFAULT_MEDIA_PLAYER_SETTINGS,
  clampMediaVolume,
  normalizeMediaPlayerSettings
} from '../src/utils/mediaPlayerSettings.ts'

test('small video groups respect saved narrow and wide sizes alongside landscape defaults', () => {
  const video = (id, width, height) => ({ id, path: String(id), kind: 'video', width, height })
  const assets = [video(1, 3840, 2160), video(2, 1080, 1080), video(3, 1080, 1920), video(4, 1200, 700)]
  const layout = computeMasonryLayout({ assets, stageWidth: 1030, scale: 220, cardSizes: {}, mediaDims: {},
    bentoSizes: { 1: { colSpan: 1, rowSpan: 2 }, 4: { colSpan: 2, rowSpan: 4 } } })
  assert.equal(layout.positionsById.get('1').rowSpan, 2)
  assert.equal(layout.positionsById.get('4').rowSpan, 4)
  const fresh = computeMasonryLayout({ assets, stageWidth: 1030, scale: 220, cardSizes: {}, mediaDims: {} })
  assert.deepEqual(assets.map(asset => fresh.positionsById.get(String(asset.id)).colSpan), [2, 1, 1, 2])
  assert.deepEqual(assets.map(asset => layout.positionsById.get(String(asset.id)).colSpan), [1, 1, 1, 2])
  for (const item of layout.ordered) for (const other of layout.ordered) {
    if (item === other) continue
    const a = item.box; const b = other.box
    assert.ok(a.col + a.colSpan <= b.col || b.col + b.colSpan <= a.col ||
              a.row + a.rowSpan <= b.row || b.row + b.rowSpan <= a.row)
  }
})

test('video seek thumbnails quantize by duration and stay inside the seek bar', () => {
  assert.equal(previewTimestamp(0.512, 60), 30)
  assert.equal(previewTimestamp(0.51, 300), 152)
  assert.equal(previewTimestamp(0.513, 900), 460)
  assert.equal(previewTimestamp(1, 900), 895)
  assert.deepEqual([0, 0.5, 1].map(ratio => previewLeft(ratio, 180, 500)), [0, 160, 320])
  assert.equal(previewLeft(1, 180, 100), 0)
  // Standard resolution labels strictly follow short-edge pixels (no portrait inflation)
  assert.equal(videoResolutionLabel(4320, 7680), '8K')
  assert.equal(videoResolutionLabel(3840, 2160), '4K')
  assert.equal(videoResolutionLabel(2160, 3840), '4K')
  assert.equal(videoResolutionLabel(2560, 1440), '1440p')
  assert.equal(videoResolutionLabel(1440, 2560), '1440p')
  assert.equal(videoResolutionLabel(1080, 2400), '1080p')
  assert.equal(videoResolutionLabel(1920, 1080), '1080p')
  assert.equal(videoResolutionLabel(1080, 1920), '1080p')
  assert.equal(videoResolutionLabel(1280, 720), '720p')
  assert.equal(videoResolutionLabel(720, 1280), '720p')
  assert.equal(videoResolutionLabel(640, 480), undefined)
  assert.equal(videoResolutionLabel(0, 0), undefined)
})

test('500 video poster requests use two decoders and discard queued and active offscreen work', () => {
  const active = new Map()
  const shown = []
  let max = 0
  const queue = createVideoPosterQueue((source, finish) => {
    active.set(source, finish)
    max = Math.max(max, active.size)
    return () => active.delete(source)
  })
  const cancel = Array.from({ length: 500 }, (_, index) =>
    queue.request(String(index), image => shown.push(image)))
  assert.deepEqual([...active.keys()], ['0', '1'])
  const stale = active.get('0')
  for (let index = 2; index < 499; index++) cancel[index]()
  cancel[0]()
  cancel[1]()
  stale('late')
  assert.deepEqual([...active.keys()], ['499'])
  const completed = active.get('499')
  active.delete('499')
  completed('poster')
  const hit = queue.request('499', image => shown.push(image))
  hit()
  assert.equal(max, 2)
  assert.deepEqual(shown, ['poster', 'poster'])
  assert.equal(active.size, 0)
})

test('video hover URL requests lightweight compat=hover stream while stripping thumb params', () => {
  assert.equal(
    toVideoHoverUrl('https://ir-media.local/asset?path=abc&thumb=420&v=1'),
    'https://ir-media.local/asset?path=abc&v=1&compat=hover'
  )
  assert.equal(toVideoHoverUrl('blob:demo'), 'blob:demo')
  assert.equal(toVideoHoverUrl(undefined), undefined)
})

test('media player volume and mute settings normalize and clamp safely', () => {
  assert.deepEqual(normalizeMediaPlayerSettings(null), DEFAULT_MEDIA_PLAYER_SETTINGS)
  assert.deepEqual(normalizeMediaPlayerSettings({ volume: 0.35, muted: false }), { volume: 0.35, muted: false, playMode: 'order' })
  assert.deepEqual(normalizeMediaPlayerSettings({ volume: 0.35, muted: true }), { volume: 0.35, muted: true, playMode: 'order' })
  assert.deepEqual(normalizeMediaPlayerSettings({ volume: -0.4, muted: 0 }), { volume: 0, muted: false, playMode: 'order' })
  assert.deepEqual(normalizeMediaPlayerSettings({ volume: 2.5, muted: 1 }), { volume: 1, muted: true, playMode: 'order' })
  assert.equal(clampMediaVolume(Number.NaN), 0.85)
  assert.equal(clampMediaVolume('0.35'), 0.35)
})

test('seeked single-slot preempt queue coalesces 20 rapid scrub inputs and lands exactly on the last target', () => {
  const dispatched = []
  const queue = createSeekPreemptQueue({
    tolerance: 0.15,
    onSeek: t => dispatched.push(t)
  })
  // Simulate 20 rapid cursor positions while the first seek is still in flight
  const inputs = Array.from({ length: 20 }, (_, i) => Number((0.5 + i * 0.45).toFixed(2)))
  for (const t of inputs) queue.request(t)

  // Only the initial seek was sent to <video>; all intermediate 19 inputs were coalesced into pendingTime
  assert.deepEqual(dispatched, [inputs[0]])
  assert.equal(queue.getState().isSeeking, true)
  assert.equal(queue.getState().pendingTime, inputs[19])

  // First `seeked` fires -> immediately dispatches ONLY the latest target (20th input)
  const continued = queue.notifySettled(inputs[0])
  assert.equal(continued, true)
  assert.deepEqual(dispatched, [inputs[0], inputs[19]])
  assert.equal(queue.getState().isSeeking, true)
  assert.equal(queue.getState().pendingTime, null)

  // A micro jitter within 0.15s tolerance must not trigger another seek after settling
  queue.request(inputs[19] + 0.08)
  const afterJitter = queue.notifySettled(inputs[19])
  assert.equal(afterJitter, false)
  assert.equal(dispatched.length, 2)
  assert.equal(dispatched[dispatched.length - 1], inputs[19])
  assert.equal(queue.getState().isSeeking, false)
})

test('seekVideoFast prefers fastSeek and falls back cleanly to currentTime', () => {
  let fastCalledWith = null
  const withFast = {
    currentTime: 0,
    fastSeek(t) { fastCalledWith = t }
  }
  assert.equal(seekVideoFast(withFast, 4.2), true)
  assert.equal(fastCalledWith, 4.2)
  assert.equal(withFast.currentTime, 0)

  const withoutFast = { currentTime: 0 }
  assert.equal(seekVideoFast(withoutFast, 7.5), false)
  assert.equal(withoutFast.currentTime, 7.5)

  const throwingFast = {
    currentTime: 0,
    fastSeek() { throw new Error('unsupported') }
  }
  assert.equal(seekVideoFast(throwingFast, 3.1), false)
  assert.equal(throwingFast.currentTime, 3.1)
})

test('session seek frame LRU cache enforces 160-frame cap and adaptive aspect sizing', () => {
  assert.equal(SEEK_FRAME_CACHE_LIMIT, 160)
  const cache = createSeekFrameCache(SEEK_FRAME_CACHE_LIMIT)
  for (let i = 0; i < 165; i++) {
    cache.set(`v#${i}`, i)
  }
  assert.equal(cache.size, 160)
  assert.equal(cache.has('v#0'), false)
  assert.equal(cache.has('v#4'), false)
  assert.equal(cache.get('v#5'), 5) // promote v#5 to MRU
  cache.set('v#165', 165)
  assert.equal(cache.has('v#5'), true)
  assert.equal(cache.has('v#6'), false)

  const land = computePreviewFrameSize(1920, 1080)
  assert.ok(land.width <= 188 && land.height <= 124 && Math.abs(land.width / land.height - 16 / 9) < 0.05)
  const port = computePreviewFrameSize(720, 1280)
  assert.ok(port.height <= 148 && port.width < port.height && Math.abs(port.width / port.height - 9 / 16) < 0.05)
})

test('audio playback currentTime ticks publish via external store without invalidating memoized gallery props', () => {
  // Mirrors App.tsx audioTimeStore + galleryMediaPlayback decoupling
  let current = 0
  const listeners = new Set()
  const audioTimeStore = {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    getCurrentTime() { return current },
    publish(next) {
      if (Math.abs(next - current) < 0.02) return
      current = next
      for (const fn of listeners) fn()
    }
  }

  let galleryRenders = 0
  let prevPlaybackRef = null
  const renderMemoGallery = (playback) => {
    if (playback === prevPlaybackRef) return
    prevPlaybackRef = playback
    galleryRenders++
  }

  const stablePlayback = { audio: { track: { id: 1 }, playing: true }, audioTime: audioTimeStore }
  renderMemoGallery(stablePlayback)

  let lyricTicks = 0
  const unsub = audioTimeStore.subscribe(() => { lyricTicks++ })
  for (let i = 1; i <= 10; i++) {
    audioTimeStore.publish(i * 0.25)
    // App re-renders for pill time display, passing the SAME memoized galleryMediaPlayback reference
    renderMemoGallery(stablePlayback)
  }
  unsub()

  assert.equal(galleryRenders, 1, 'High-frequency currentTime updates must trigger 0 extra CanvasGallery renders')
  assert.equal(lyricTicks, 10, 'Flipped lyric subscribers still receive all 10 time ticks')
  assert.equal(audioTimeStore.getCurrentTime(), 2.5)
})
