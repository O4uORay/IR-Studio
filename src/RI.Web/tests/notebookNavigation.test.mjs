import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCalendarMonthGrid,
  extractNoteDateAnchors,
  findNoteKeywordMatches,
  groupDateAnchorsByDate,
  splitTextWithKeywordHighlights
} from '../src/utils/notebookNavigation.ts'

test('extractNoteDateAnchors parses YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD and YYYY年M月D日 with exact offsets and clean summaries', () => {
  const content = [
    '# 工程进度',
    '## 2026-12-08 · 阶段 1 终结收口',
    '- 记录于 2026/12/9 的纯前端精修',
    '> **2026.12.12** · 独立查看器与双全屏',
    '2026年12月12日 下午补充 72MB 原图直出与防扁条',
    '无效日期 2026-02-30 和 2026-13-01 与长数字 12026-12-120 不应误识别'
  ].join('\n')

  const anchors = extractNoteDateAnchors(content)
  assert.equal(anchors.length, 4)
  assert.deepEqual(anchors.map(a => a.date), ['2026-12-08', '2026-12-09', '2026-12-12', '2026-12-12'])
  assert.deepEqual(anchors.map(a => a.lineIndex), [1, 2, 3, 4])

  // Verify exact substring offsets
  for (const a of anchors) {
    assert.equal(content.slice(a.start, a.end), a.raw)
  }

  // Verify cleaned preview summaries (markdown prefixes stripped)
  assert.equal(anchors[0].preview, '2026-12-08 · 阶段 1 终结收口')
  assert.equal(anchors[1].preview, '记录于 2026/12/9 的纯前端精修')
  assert.equal(anchors[2].preview, '2026.12.12 · 独立查看器与双全屏')
  assert.ok(anchors[3].preview.includes('72MB 原图直出'))

  // Verify descending date grouping and same-day occurrence count
  const groups = groupDateAnchorsByDate(anchors)
  assert.deepEqual(groups.map(g => [g.date, g.count]), [
    ['2026-12-12', 2],
    ['2026-12-09', 1],
    ['2026-12-08', 1]
  ])
})

test('findNoteKeywordMatches performs case-insensitive search with exact ranges, line indices and empty-query safety', () => {
  const content = 'Line 0: IR Studio\nLine 1: ir studio viewer\nLine 2: POTPLAYER & Ir Studio!'
  assert.deepEqual(findNoteKeywordMatches(content, ''), [])
  assert.deepEqual(findNoteKeywordMatches(content, '   '), [])
  assert.deepEqual(findNoteKeywordMatches('', 'IR'), [])

  const matches = findNoteKeywordMatches(content, 'IR Studio')
  assert.equal(matches.length, 3)
  assert.deepEqual(matches.map(m => m.lineIndex), [0, 1, 2])
  assert.deepEqual(matches.map(m => content.slice(m.start, m.end)), ['IR Studio', 'ir studio', 'Ir Studio'])
  assert.deepEqual(matches.map(m => m.index), [0, 1, 2])

  // Highlight splitting maps active match strictly to the targeted index
  const line2Start = content.indexOf('Line 2:')
  const segs = splitTextWithKeywordHighlights(content.slice(line2Start), line2Start, matches, 2)
  const activeSeg = segs.find(s => s.isActive)
  assert.ok(activeSeg)
  assert.equal(activeSeg.text, 'Ir Studio')
  assert.equal(activeSeg.matchIndex, 2)
})

test('buildCalendarMonthGrid produces aligned Monday-first 7-column weeks', () => {
  const cells = buildCalendarMonthGrid(2026, 12)
  assert.equal(cells.length % 7, 0)
  const validDays = cells.filter(c => c.day !== null)
  assert.equal(validDays.length, 31)
  assert.equal(validDays[0].date, '2026-12-01')
  assert.equal(validDays[30].date, '2026-12-31')
  // 2026-12-01 is Tuesday -> index 1 in Monday-first calendar
  assert.equal(cells[0].date, null)
  assert.equal(cells[1].date, '2026-12-01')
})
