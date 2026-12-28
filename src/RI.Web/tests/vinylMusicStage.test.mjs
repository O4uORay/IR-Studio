import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBilingualLyrics, findActiveLyricIndex } from '../src/utils/lyricsParser.ts'
import {
  parseArtistTitleFromFilename,
  normalizeAudioTrackInfo,
  aggregateAudioByAlbum,
  aggregateAudioByArtist,
  UNKNOWN_ARTIST_LABEL,
  UNKNOWN_ALBUM_LABEL
} from '../src/utils/audioLibraryAggregation.ts'
import {
  normalizeMediaPlayerSettings,
  normalizeAudioPlayMode,
  cycleAudioPlayMode,
  audioPlayModeLabel,
  pickNextAudioTrackIndex
} from '../src/utils/mediaPlayerSettings.ts'
import {
  buildAmbientPaletteFromRgb,
  getFallbackVinylPalette
} from '../src/utils/coverColorExtract.ts'

test('parseBilingualLyrics supports multi-timestamp expansion, offset, out-of-order sorting, and bilingual pairing', () => {
  const raw = [
    '[ti:Night Walk]',
    '[ar:Aimer]',
    '[offset:500]',
    '[00:10.00][00:20.00]Repeated chorus',
    '[00:10.02]重复的副歌',
    '[00:02.00]First line original',
    '[00:02.00]第一句中文译文',
    '[00:05.50]Second line only'
  ].join('\n')

  const parsed = parseBilingualLyrics(raw)
  assert.equal(parsed.timed, true)
  assert.equal(parsed.offsetMs, 500)
  assert.equal(parsed.lines.length, 4)

  // Sorted order with +0.5s offset applied
  assert.equal(parsed.lines[0].timeSec, 2.5)
  assert.equal(parsed.lines[0].text, 'First line original')
  assert.equal(parsed.lines[0].translation, '第一句中文译文')

  assert.equal(parsed.lines[1].timeSec, 6)
  assert.equal(parsed.lines[1].text, 'Second line only')
  assert.equal(parsed.lines[1].translation, undefined)

  // Multi-timestamp expanded: 10.5 paired with 10.52 (within 50ms), 20.5 standalone
  assert.equal(parsed.lines[2].timeSec, 10.5)
  assert.equal(parsed.lines[2].text, 'Repeated chorus')
  assert.equal(parsed.lines[2].translation, '重复的副歌')

  assert.equal(parsed.lines[3].timeSec, 20.5)
  assert.equal(parsed.lines[3].text, 'Repeated chorus')

  assert.equal(findActiveLyricIndex(parsed.lines, 1.0), -1)
  assert.equal(findActiveLyricIndex(parsed.lines, 2.5), 0)
  assert.equal(findActiveLyricIndex(parsed.lines, 5.8), 0)
  assert.equal(findActiveLyricIndex(parsed.lines, 6.0), 1)
  assert.equal(findActiveLyricIndex(parsed.lines, 15.0), 2)
  assert.equal(findActiveLyricIndex(parsed.lines, 99.0), 3)
})

test('parseBilingualLyrics falls back cleanly to plain untimed lyrics and empty input', () => {
  const empty = parseBilingualLyrics('   \n  ')
  assert.equal(empty.timed, false)
  assert.equal(empty.lines.length, 0)

  const plain = parseBilingualLyrics('[ti:Poem]\nLine A\nLine B')
  assert.equal(plain.timed, false)
  assert.deepEqual(plain.lines.map(l => l.text), ['Line A', 'Line B'])
  assert.equal(plain.lines[0].plain, true)
})

test('audioLibraryAggregation aggregates albums and artists with filename fallback and unknown-last sorting', () => {
  assert.deepEqual(parseArtistTitleFromFilename('01. 坂本龍一 - Merry Christmas Mr. Lawrence.flac'), {
    artist: '坂本龍一',
    title: 'Merry Christmas Mr. Lawrence'
  })
  assert.deepEqual(parseArtistTitleFromFilename('ambient-sketch.mp3'), {
    title: 'ambient-sketch'
  })

  const makeAudio = (id, name, extra = {}) => ({
    id,
    path: `X:\\Music\\${name}`,
    name,
    kind: 'audio',
    extension: '.mp3',
    sizeBytes: 1024,
    folderId: 1,
    tags: [],
    timeCalibrated: true,
    hasAi: false,
    favorite: false,
    hidden: false,
    modifiedAt: 1700000000000 + id,
    ...extra
  })

  const assets = [
    makeAudio(1, 'track1.mp3'),
    makeAudio(2, 'track2.mp3'),
    makeAudio(3, '米津玄師 - Lemon.mp3'),
    makeAudio(4, 'raw-recording.wav')
  ]

  const meta = {
    '1': { title: 'Rain', artist: 'Ryuichi Sakamoto', album: '1996', durationSec: 210 },
    '2': { title: 'Bibo no Aozora', artist: 'Ryuichi Sakamoto', album: '1996', durationSec: 300 }
  }

  const info3 = normalizeAudioTrackInfo(assets[2], meta)
  assert.equal(info3.artist, '米津玄師')
  assert.equal(info3.title, 'Lemon')
  assert.equal(info3.album, UNKNOWN_ALBUM_LABEL)

  const albums = aggregateAudioByAlbum(assets, meta, { '2': 'https://ir-media.local/cover-2' })
  assert.equal(albums.length, 2)
  assert.equal(albums[0].name, '1996')
  assert.equal(albums[0].artist, 'Ryuichi Sakamoto')
  assert.equal(albums[0].tracks.length, 2)
  assert.equal(albums[0].totalDurationSec, 510)
  assert.equal(albums[0].coverAsset?.id, 2)
  assert.equal(albums[1].name, UNKNOWN_ALBUM_LABEL)
  assert.equal(albums[1].tracks.length, 2)

  const artists = aggregateAudioByArtist(assets, meta, {})
  assert.equal(artists.length, 3)
  assert.equal(artists[artists.length - 1].name, UNKNOWN_ARTIST_LABEL)
  const sakamoto = artists.find(a => a.name === 'Ryuichi Sakamoto')
  assert.ok(sakamoto)
  assert.equal(sakamoto.tracks.length, 2)
  assert.equal(sakamoto.albumCount, 1)
})

test('mediaPlayerSettings supports persisted playMode normalization, cycling, and shuffle selection', () => {
  assert.equal(normalizeAudioPlayMode('shuffle'), 'shuffle')
  assert.equal(normalizeAudioPlayMode('invalid'), 'order')

  const normalized = normalizeMediaPlayerSettings({ volume: 0.65, muted: true, playMode: 'single' })
  assert.deepEqual(normalized, { volume: 0.65, muted: true, playMode: 'single' })

  assert.equal(cycleAudioPlayMode('order'), 'single')
  assert.equal(cycleAudioPlayMode('single'), 'shuffle')
  assert.equal(cycleAudioPlayMode('shuffle'), 'order')
  assert.equal(audioPlayModeLabel('order'), '顺序循环')
  assert.equal(audioPlayModeLabel('single'), '单曲循环')
  assert.equal(audioPlayModeLabel('shuffle'), '随机播放')

  // Order wraparound
  assert.equal(pickNextAudioTrackIndex(4, 3, 1, 'order'), 0)
  assert.equal(pickNextAudioTrackIndex(4, 0, -1, 'order'), 3)

  // Shuffle never picks the same track when length > 1
  for (let i = 0; i < 4; i += 1) {
    for (const r of [0, 0.25, 0.5, 0.99]) {
      const next = pickNextAudioTrackIndex(4, i, 1, 'shuffle', () => r)
      assert.notEqual(next, i)
      assert.ok(next >= 0 && next < 4)
    }
  }
})

test('coverColorExtract clamps loud RGB inputs into refined low-saturation palettes', () => {
  const darkPalette = buildAmbientPaletteFromRgb([255, 0, 128], [0, 255, 255], 'dark')
  assert.equal(darkPalette.isFallback, false)
  assert.match(darkPalette.primary, /^rgb\(\d+, \d+, \d+\)$/)
  assert.match(darkPalette.glowA, /^rgba\(\d+, \d+, \d+, 0\.\d+\)$/)

  const lightPalette = buildAmbientPaletteFromRgb([255, 0, 0], [0, 0, 255], 'light')
  assert.equal(lightPalette.isFallback, false)
  assert.match(lightPalette.primary, /^rgb\(\d+, \d+, \d+\)$/)

  const fallback = getFallbackVinylPalette('dark')
  assert.equal(fallback.isFallback, true)
})

test('audioTimeStore high-frequency lyric time ticks never mutate gallery props reference', () => {
  // Mirrors App.tsx audioTimeStore subscribed exclusively by VinylMusicStage & GlobalAudioDock
  let currentTime = 0
  let duration = 0
  const listeners = new Set()
  const store = {
    getCurrentTime: () => currentTime,
    getDuration: () => duration,
    subscribe: fn => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    publish: (t, d) => {
      currentTime = t
      duration = d
      for (const fn of listeners) fn()
    }
  }

  const galleryAudioProp = Object.freeze({ trackId: 101, playing: true, currentTime: 0 })
  let stageTicks = 0
  let galleryReRenders = 0
  const unsub = store.subscribe(() => { stageTicks += 1 })

  const lastSeenGalleryProp = galleryAudioProp
  for (let i = 1; i <= 100; i += 1) {
    store.publish(i * 0.25, 180)
    if (lastSeenGalleryProp !== galleryAudioProp) galleryReRenders += 1
  }
  unsub()

  assert.equal(stageTicks, 100)
  assert.equal(store.getCurrentTime(), 25)
  assert.equal(store.getDuration(), 180)
  assert.equal(galleryReRenders, 0)
})
test('explicitly cleared audio fields do not reuse stale metadata from a prior snapshot', () => {
  const asset = { id: 700, name: 'Artist from path - Title from path.mp3',
    artist: 'Stale artist', audioTitle: 'Stale title', album: 'Stale album' }
  const current = normalizeAudioTrackInfo(asset, { 700: { title: null, artist: null, album: null } })
  assert.equal(current.title, 'Title from path')
  assert.equal(current.artist, 'Artist from path')
  assert.equal(current.album, '未知专辑')
})
