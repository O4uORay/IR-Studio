import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildVideoEpisodeQueue,
  compareNaturalNames,
  parseEpisodeInfo
} from '../src/utils/videoEpisodeQueue.ts'
import {
  DEFAULT_VIDEO_PLAYBACK_SETTINGS,
  MAX_GIF_CLIP_SECONDS,
  VIDEO_PROGRESS_LRU_LIMIT,
  clampAbRange,
  clearVideoProgress,
  getResumablePosition,
  normalizeVideoPlaybackSettings,
  upsertVideoProgress,
  videoProgressKey
} from '../src/utils/videoPlaybackMemory.ts'
import {
  DEFAULT_CARD_DISPLAY_SETTINGS,
  normalizeCardDisplaySettings,
  shouldShowCardHoverInfo
} from '../src/utils/cardDisplaySettings.ts'
import {
  VIDEO_GIF_ALBUM_NAME,
  VIDEO_SCREENSHOT_ALBUM_NAME,
  ensureNamedCategoryAlbumAndAdd
} from '../src/utils/categoryAlbums.ts'

test('parseEpisodeInfo recognizes SxxExx, EP/E, Chinese episode markers, brackets and ignores resolution/year numbers', () => {
  assert.deepEqual(parseEpisodeInfo('Frieren.S01E02.1080p.mp4'), {
    season: 1,
    episode: 2,
    badge: 'S01E02',
    cleanTitle: 'Frieren S01E02 1080p'
  })
  assert.equal(parseEpisodeInfo('Drama_EP09_cut.mkv').episode, 9)
  assert.equal(parseEpisodeInfo('Drama_EP09_cut.mkv').badge, 'E09')
  assert.equal(parseEpisodeInfo('番剧 第03集 完结.mp4').episode, 3)
  assert.equal(parseEpisodeInfo('番剧 第03集 完结.mp4').badge, '第03集')
  assert.equal(parseEpisodeInfo('OVA 第10话.mp4').episode, 10)
  assert.equal(parseEpisodeInfo('[04] Pilot.mp4').episode, 4)
  assert.equal(parseEpisodeInfo('07_ending.mp4').episode, 7)
  // Avoid treating resolution or calendar year as episode numbers
  assert.equal(parseEpisodeInfo('Travel_2026_1080p.mp4').episode, null)
  assert.equal(parseEpisodeInfo('Demo_2160.mp4').episode, null)
})

test('buildVideoEpisodeQueue naturally orders mixed episodes and locates current index', () => {
  const mk = (id, name, kind = 'video') => ({
    id,
    path: `X:\\Anime\\${name}`,
    name,
    kind,
    extension: '.mp4',
    sizeBytes: 1024,
    folderId: 1,
    tags: [],
    favorite: false,
    hidden: false,
    hasAi: false,
    modifiedAt: 1700000000000
  })

  const assets = [
    mk(1, 'cover.png', 'image'),
    mk(2, 'Show.S01E10.mp4'),
    mk(3, 'Show.S01E02.mp4'),
    mk(4, 'Show.S02E01.mp4'),
    mk(5, 'Show.S01E01.mp4'),
    mk(6, 'bgm.mp3', 'audio')
  ]

  const queue = buildVideoEpisodeQueue(assets, assets[2])
  assert.deepEqual(
    queue.items.map(item => item.name),
    ['Show.S01E01.mp4', 'Show.S01E02.mp4', 'Show.S01E10.mp4', 'Show.S02E01.mp4']
  )
  assert.equal(queue.currentIndex, 1)

  const zhAssets = [
    mk(10, '第10集.mp4'),
    mk(11, '第03集.mp4'),
    mk(12, '第2话.mp4'),
    mk(13, '第1集.mp4')
  ]
  const zhQueue = buildVideoEpisodeQueue(zhAssets, zhAssets[1])
  assert.deepEqual(
    zhQueue.items.map(item => item.name),
    ['第1集.mp4', '第2话.mp4', '第03集.mp4', '第10集.mp4']
  )
  assert.equal(zhQueue.currentIndex, 2)
  assert.ok(compareNaturalNames('EP02.mp4', 'EP10.mp4') < 0)
})

test('videoPlaybackMemory persists progress, enforces 500 LRU cap, and clears at >=95% completion', () => {
  let state = normalizeVideoPlaybackSettings(DEFAULT_VIDEO_PLAYBACK_SETTINGS)
  const pathA = 'X:\\Videos\\Show.S01E01.mp4'

  // Too short (< 3s) does not offer resume prompt
  state = upsertVideoProgress(state, pathA, 2.2, 600, 1000)
  assert.equal(getResumablePosition(state, pathA, 600), null)

  // Normal mid-video progress resumes accurately (case-insensitive path key)
  state = upsertVideoProgress(state, pathA, 258.4, 600, 2000)
  assert.equal(getResumablePosition(state, 'x:/videos/show.s01e01.mp4', 600), 258.4)

  // Reaching >= 95% automatically removes breakpoint
  state = upsertVideoProgress(state, pathA, 571, 600, 3000)
  assert.equal(getResumablePosition(state, pathA, 600), null)
  assert.equal(videoProgressKey(pathA) in state.progressByKey, false)

  // Explicit clear works
  state = upsertVideoProgress(state, pathA, 120, 600, 4000)
  state = clearVideoProgress(state, pathA)
  assert.equal(getResumablePosition(state, pathA, 600), null)

  // LRU eviction keeps strictly <= 500 most recently updated items
  let lruState = normalizeVideoPlaybackSettings(DEFAULT_VIDEO_PLAYBACK_SETTINGS)
  for (let i = 1; i <= VIDEO_PROGRESS_LRU_LIMIT + 35; i++) {
    lruState = upsertVideoProgress(lruState, `X:\\Series\\ep_${i}.mp4`, 45, 300, 10_000 + i)
  }
  const keys = Object.keys(lruState.progressByKey)
  assert.equal(keys.length, VIDEO_PROGRESS_LRU_LIMIT)
  assert.equal(videoProgressKey('X:\\Series\\ep_1.mp4') in lruState.progressByKey, false)
  assert.equal(videoProgressKey(`X:\\Series\\ep_${VIDEO_PROGRESS_LRU_LIMIT + 35}.mp4`) in lruState.progressByKey, true)
})

test('clampAbRange validates ordering, minimum span, and strict 15-second cap', () => {
  // Reversed inputs swap cleanly
  const swapped = clampAbRange(18, 12, 120)
  assert.equal(swapped.startSec, 12)
  assert.equal(swapped.endSec, 18)
  assert.equal(swapped.durationSec, 6)
  assert.equal(swapped.clampedToMax, false)

  // Exceeding 15s is clamped to start + 15s
  const capped = clampAbRange(10, 42, 120)
  assert.equal(capped.startSec, 10)
  assert.equal(capped.endSec, 10 + MAX_GIF_CLIP_SECONDS)
  assert.equal(capped.durationSec, MAX_GIF_CLIP_SECONDS)
  assert.equal(capped.clampedToMax, true)

  // Too narrow range expands to at least 0.2s within duration
  const tiny = clampAbRange(5, 5.05, 60)
  assert.ok(tiny.durationSec >= 0.2)
  assert.equal(tiny.clampedToMax, false)
})

test('cardDisplaySettings defaults hide image hover info, show video/audio hover info & media badges, and normalize cleanly', () => {
  const def = normalizeCardDisplaySettings(null)
  assert.deepEqual(def, DEFAULT_CARD_DISPLAY_SETTINGS)
  assert.equal(shouldShowCardHoverInfo('image', def), false)
  assert.equal(shouldShowCardHoverInfo('video', def), true)
  assert.equal(shouldShowCardHoverInfo('audio', def), true)
  assert.equal(def.showMediaBadges, true)

  const custom = normalizeCardDisplaySettings({ hoverInfoImage: true, hoverInfoVideo: false, showMediaBadges: false })
  assert.equal(shouldShowCardHoverInfo('image', custom), true)
  assert.equal(shouldShowCardHoverInfo('video', custom), false)
  assert.equal(shouldShowCardHoverInfo('audio', custom), true)
  assert.equal(custom.showMediaBadges, false)
})

test('ensureNamedCategoryAlbumAndAdd auto-creates and reuses screenshot and GIF playlist albums', () => {
  let albums = []
  albums = ensureNamedCategoryAlbumAndAdd(albums, VIDEO_SCREENSHOT_ALBUM_NAME, 101, 1000)
  assert.equal(albums.length, 1)
  assert.equal(albums[0].name, '视频截图')
  assert.deepEqual(albums[0].assetIds, [101])

  // Duplicate add is idempotent; second asset appends cleanly
  albums = ensureNamedCategoryAlbumAndAdd(albums, VIDEO_SCREENSHOT_ALBUM_NAME, 101, 1001)
  albums = ensureNamedCategoryAlbumAndAdd(albums, VIDEO_SCREENSHOT_ALBUM_NAME, 102, 1002)
  assert.equal(albums.length, 1)
  assert.deepEqual(albums[0].assetIds, [101, 102])

  // GIF album coexists as independent top-level category album
  albums = ensureNamedCategoryAlbumAndAdd(albums, VIDEO_GIF_ALBUM_NAME, 201, 1003)
  assert.equal(albums.length, 2)
  assert.equal(albums[1].name, '导出 GIF')
  assert.deepEqual(albums[1].assetIds, [201])
})

test('external episode labels avoid download ids, Chinese and release tags sort correctly',()=>{
  assert.equal(parseEpisodeInfo('42126870182-1-192.mp4').episode,null)
  assert.equal(parseEpisodeInfo('第十二集.mkv').episode,12)
  assert.equal(parseEpisodeInfo('Frieren - 07 [BDRip 1080p HEVC].mkv').episode,7)
  assert.equal(parseEpisodeInfo('clip H.264.mp4').episode,null)
})
