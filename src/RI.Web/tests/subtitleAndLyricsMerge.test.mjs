import test from 'node:test'
import assert from 'node:assert/strict'
import { findActiveSubtitleCues, parseSubtitleText } from '../src/utils/subtitleParser.ts'
import {
  mergeTranslationIntoLyrics,
  parseBilingualLyrics,
  stripTranslationFromLyrics
} from '../src/utils/lyricsParser.ts'

test('parseSubtitleText parses SRT cues, strips HTML tags and respects offset', () => {
  const srt = [
    '1',
    '00:00:01,200 --> 00:00:04,500',
    '<i>Hello</i> world',
    'Second line',
    '',
    '2',
    '00:00:05,000 --> 00:00:08,000',
    '你好，IR Studio'
  ].join('\n')

  const cues = parseSubtitleText(srt, 'demo.srt')
  assert.equal(cues.length, 2)
  assert.equal(cues[0].text, 'Hello world\nSecond line')
  assert.ok(Math.abs(cues[0].startSec - 1.2) < 1e-3)
  assert.ok(Math.abs(cues[1].endSec - 8.0) < 1e-3)

  assert.equal(findActiveSubtitleCues(cues, 2.0, 0).length, 1)
  assert.equal(findActiveSubtitleCues(cues, 2.0, 0)[0].text, 'Hello world\nSecond line')
  // +0.5s offset means cue 1 starts at 1.7s -> at t=1.4s it should not show yet
  assert.equal(findActiveSubtitleCues(cues, 1.4, 0.5).length, 0)
  // -0.5s offset means cue 2 starts at 4.5s -> at t=4.7s it should show
  assert.equal(findActiveSubtitleCues(cues, 4.7, -0.5)[0]?.text, '你好，IR Studio')
})

test('parseSubtitleText parses WebVTT and ignores NOTE / STYLE blocks', () => {
  const vtt = [
    'WEBVTT',
    '',
    'NOTE this is a comment',
    'ignored line',
    '',
    'STYLE',
    '::cue { color: white; }',
    '',
    '00:02.500 --> 00:06.000 align:center',
    '<c.jp>静かな夜</c>'
  ].join('\n')

  const cues = parseSubtitleText(vtt, 'track.vtt')
  assert.equal(cues.length, 1)
  assert.equal(cues[0].text, '静かな夜')
  assert.ok(Math.abs(cues[0].startSec - 2.5) < 1e-3)
})

test('parseSubtitleText parses ASS dialogue, strips override tags and skips vector drawings', () => {
  const ass = [
    '[Script Info]',
    'Title: Demo',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.50,0:00:04.25,Default,,0,0,0,,{\\an8\\fad(200,200)}第一行\\N第二行,带逗号',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10'
  ].join('\n')

  const cues = parseSubtitleText(ass, 'anime.ass')
  assert.equal(cues.length, 1)
  assert.equal(cues[0].text, '第一行\n第二行,带逗号')
  assert.ok(Math.abs(cues[0].startSec - 1.5) < 1e-3)
  assert.ok(Math.abs(cues[0].endSec - 4.25) < 1e-3)
})

test('mergeTranslationIntoLyrics binds plain line-by-line Chinese translation onto timed original lyrics', () => {
  const baseLrc = [
    '[00:05.00]Silent night falls softly',
    '[00:10.50]Lanterns glow along the river',
    '[00:16.20]Stay with me until dawn'
  ].join('\n')
  const plainZh = [
    '静谧夜色悄然降临',
    '河畔灯火温柔闪烁',
    '陪我直到黎明破晓'
  ].join('\n')

  const merged = mergeTranslationIntoLyrics(baseLrc, plainZh)
  assert.equal(merged.mode, 'plain')
  assert.equal(merged.matchedCount, 3)
  assert.equal(merged.totalLines, 3)

  const parsed = parseBilingualLyrics(merged.lrc)
  assert.equal(parsed.timed, true)
  assert.equal(parsed.lines.length, 3)
  assert.equal(parsed.lines[0].text, 'Silent night falls softly')
  assert.equal(parsed.lines[0].translation, '静谧夜色悄然降临')
  assert.equal(parsed.lines[2].translation, '陪我直到黎明破晓')

  const stripped = stripTranslationFromLyrics(merged.lrc)
  const strippedParsed = parseBilingualLyrics(stripped)
  assert.equal(strippedParsed.lines.length, 3)
  assert.equal(strippedParsed.lines[0].translation, undefined)
})

test('mergeTranslationIntoLyrics aligns timestamped translation LRC and supports direct import', () => {
  const baseLrc = [
    '[00:04.00]First verse',
    '[00:09.00]Second verse'
  ].join('\n')
  const timedZh = [
    '[00:04.10]第一段歌词',
    '[00:09.05]第二段歌词'
  ].join('\n')

  const merged = mergeTranslationIntoLyrics(baseLrc, timedZh)
  assert.equal(merged.mode, 'timed')
  assert.equal(merged.matchedCount, 2)
  const parsed = parseBilingualLyrics(merged.lrc)
  assert.equal(parsed.lines[0].translation, '第一段歌词')
  assert.equal(parsed.lines[1].translation, '第二段歌词')

  const direct = mergeTranslationIntoLyrics('', '[00:01.00]Original\n[00:01.00]译文')
  assert.equal(direct.mode, 'direct')
  assert.equal(direct.matchedCount, 1)
  assert.equal(parseBilingualLyrics(direct.lrc).lines[0].translation, '译文')
})

test('mixed untimed bilingual paste follows original-line anchors and repeated chorus order', () => {
  const base = [
    '[00:01.00]When the night falls',
    '[00:04.00]光が差し込む',
    '[00:08.00]Chorus, carry me home',
    '[00:12.00]Bridge without a pasted translation',
    '[00:18.00]Chorus, carry me home'
  ].join('\n')
  const paste = [
    '作詞：テスト',
    '',
    'When the night fall!',
    '当夜幕降临',
    'Composer: Sound Studio',
    '光が差し込む。',
    '光芒透过窗',
    '',
    'Chorus — carry me home',
    '带我第一次归家',
    '编曲 : 制作人',
    'CHORUS, CARRY ME HOME!',
    '带我再次归家'
  ].join('\n')
  const merged = mergeTranslationIntoLyrics(base, paste)
  assert.equal(merged.mode, 'anchored')
  assert.equal(merged.matchedCount, 4)
  const result = parseBilingualLyrics(merged.lrc).lines
  assert.deepEqual(result.map(line => line.timeSec), [1, 4, 8, 12, 18])
  assert.deepEqual(result.map(line => line.translation), [
    '当夜幕降临', '光芒透过窗', '带我第一次归家', undefined, '带我再次归家'
  ])
  assert.equal(result[0].text, 'When the night falls')
})
