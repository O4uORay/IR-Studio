import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  applyAudioMetadataUpdate,
  formatAudioHeaderMeta,
  formatAudioSubtitleLine,
  sanitizeAudioMetadataPatch
} from '../src/utils/audioMetadataEdit.ts'
import {
  combineAlarmParts,
  computeAlarmPresetMs,
  formatAlarmDateIso,
  formatAlarmPartsSummary,
  parseAlarmDateIso,
  splitAlarmParts,
  stepAlarmDateDays,
  stepAlarmHour,
  stepAlarmMinute
} from '../src/utils/notebookAlarmTime.ts'

describe('V1.0 Polish Baton 1: Audio metadata edit helpers', () => {
  it('sanitizes whitespace and newlines in title/artist/album', () => {
    const clean = sanitizeAudioMetadataPatch({
      title: '  晴天\r\n ',
      artist: '  周杰伦\t',
      album: '  叶惠美  '
    })
    assert.deepEqual(clean, { title: '晴天', artist: '周杰伦', album: '叶惠美' })
  })

  it('applies metadata patch immutably while preserving durationSec', () => {
    const prev = {
      '101': { title: 'Old', artist: null, album: null, durationSec: 269 }
    }
    const next = applyAudioMetadataUpdate(prev, 101, {
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美'
    })
    assert.equal(prev['101'].title, 'Old')
    assert.deepEqual(next['101'], {
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      durationSec: 269
    })
  })

  it('formats unified subtitle and top header meta identically to tagged tracks', () => {
    assert.equal(formatAudioSubtitleLine({ artist: '周杰伦', album: '叶惠美' }), '周杰伦 · 叶惠美')
    assert.equal(formatAudioSubtitleLine({ artist: '', album: '' }), '未知歌手 · 未知专辑')
    assert.equal(formatAudioHeaderMeta({ album: '叶惠美' }, '.flac'), '叶惠美 · FLAC')
    assert.equal(formatAudioHeaderMeta({ album: '' }, '.mp3'), '未知专辑 · MP3')
  })
})

describe('V1.0 Polish Baton 1: Notebook alarm time picker helpers', () => {
  it('splits, combines, and formats date/time parts losslessly', () => {
    const ms = new Date(2026, 11, 9, 18, 35, 0, 0).getTime()
    const parts = splitAlarmParts(ms)
    assert.deepEqual(parts, { year: 2026, month: 12, day: 9, hour: 18, minute: 35 })
    assert.equal(combineAlarmParts(parts), ms)
    assert.equal(formatAlarmDateIso(parts), '2026-12-09')
    assert.equal(formatAlarmPartsSummary(parts), '2026-12-09 18:35')
  })

  it('steps days across month boundaries and wraps hour/minute cleanly', () => {
    const base = { year: 2026, month: 12, day: 31, hour: 23, minute: 55 }
    assert.deepEqual(stepAlarmDateDays(base, 1), { year: 2027, month: 1, day: 1, hour: 23, minute: 55 })
    assert.equal(stepAlarmHour(base, 1).hour, 0)
    assert.equal(stepAlarmHour({ ...base, hour: 0 }, -1).hour, 23)
    assert.equal(stepAlarmMinute(base, 5).minute, 0)
    assert.equal(stepAlarmMinute({ ...base, minute: 0 }, -5).minute, 55)
  })

  it('parses valid ISO date and falls back safely on invalid strings', () => {
    const fallback = { year: 2026, month: 12, day: 9, hour: 10, minute: 15 }
    assert.deepEqual(parseAlarmDateIso('2026-12-25', fallback), {
      year: 2026, month: 12, day: 25, hour: 10, minute: 15
    })
    assert.deepEqual(parseAlarmDateIso('invalid', fallback), fallback)
  })

  it('computes quick presets (+15m, +1h, tonight20, tomorrow09) accurately', () => {
    const morning = new Date(2026, 11, 9, 10, 20, 30, 0).getTime()
    assert.equal(formatAlarmPartsSummary(splitAlarmParts(computeAlarmPresetMs('plus15m', morning))), '2026-12-09 10:35')
    assert.equal(formatAlarmPartsSummary(splitAlarmParts(computeAlarmPresetMs('plus1h', morning))), '2026-12-09 11:20')
    assert.equal(formatAlarmPartsSummary(splitAlarmParts(computeAlarmPresetMs('tonight20', morning))), '2026-12-09 20:00')
    assert.equal(formatAlarmPartsSummary(splitAlarmParts(computeAlarmPresetMs('tomorrow09', morning))), '2026-12-10 09:00')

    // After 20:00, tonight20 rolls to next day 20:00
    const lateNight = new Date(2026, 11, 9, 21, 5, 0, 0).getTime()
    assert.equal(formatAlarmPartsSummary(splitAlarmParts(computeAlarmPresetMs('tonight20', lateNight))), '2026-12-10 20:00')
  })
})
