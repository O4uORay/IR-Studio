export interface NoteDateAnchor {
  id: string
  date: string
  raw: string
  start: number
  end: number
  lineIndex: number
  preview: string
}

export interface NoteDateGroup {
  date: string
  year: number
  month: number
  day: number
  count: number
  anchors: NoteDateAnchor[]
}

export interface NoteKeywordMatch {
  index: number
  start: number
  end: number
  lineIndex: number
}

export interface CalendarCell {
  date: string | null
  day: number | null
}

export interface HighlightSegment {
  text: string
  matchIndex: number | null
  isActive: boolean
}

const DATE_PATTERN = /(?<![0-9])((?:19|20|21)\d{2})(?:([-/.])(\d{1,2})\2(\d{1,2})|年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日)(?![0-9])/g

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const probe = new Date(Date.UTC(year, month - 1, day))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDateKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

export function parseDateKey(dateKey: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (!isValidCalendarDate(year, month, day)) return null
  return { year, month, day }
}

function cleanLinePreview(rawLine: string): string {
  const stripped = rawLine
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/^[-*•▌▸]\s+/, '')
    .replace(/^\[[ xX]\]\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (stripped.length <= 72) return stripped
  return `${stripped.slice(0, 71).trimEnd()}…`
}

export interface LineSlice {
  lineIndex: number
  text: string
  start: number
  end: number
}

export function splitContentLinesWithOffsets(content: string): LineSlice[] {
  const result: LineSlice[] = []
  let lineIndex = 0
  let cursor = 0
  const len = content.length
  while (cursor <= len) {
    let nl = content.indexOf('\n', cursor)
    if (nl === -1) nl = len
    const hasCr = nl > cursor && content[nl - 1] === '\r'
    const lineEnd = hasCr ? nl - 1 : nl
    result.push({
      lineIndex,
      text: content.slice(cursor, lineEnd),
      start: cursor,
      end: lineEnd
    })
    lineIndex += 1
    if (nl === len) break
    cursor = nl + 1
  }
  return result
}

function findLineIndexForOffset(lines: readonly LineSlice[], offset: number): number {
  let lo = 0
  let hi = lines.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const line = lines[mid]
    if (offset < line.start) {
      hi = mid - 1
    } else if (mid + 1 < lines.length && offset >= lines[mid + 1].start) {
      lo = mid + 1
    } else {
      return line.lineIndex
    }
  }
  return Math.max(0, lines.length - 1)
}

/**
 * Scan note content for YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD and YYYY年M月D日 dates,
 * normalizing each match to YYYY-MM-DD with exact offsets, line index and clean line summary.
 */
export function extractNoteDateAnchors(content: string): NoteDateAnchor[] {
  if (!content) return []
  const lines = splitContentLinesWithOffsets(content)
  const anchors: NoteDateAnchor[] = []
  DATE_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = DATE_PATTERN.exec(content)) !== null) {
    const year = Number(match[1])
    const month = Number(match[3] ?? match[5])
    const day = Number(match[4] ?? match[6])
    if (!isValidCalendarDate(year, month, day)) continue
    const start = match.index
    const raw = match[0]
    const end = start + raw.length
    const lineIndex = findLineIndexForOffset(lines, start)
    const date = formatDateKey(year, month, day)
    const preview = cleanLinePreview(lines[lineIndex]?.text ?? raw) || date
    anchors.push({
      id: `${date}:${start}:${anchors.length}`,
      date,
      raw,
      start,
      end,
      lineIndex,
      preview
    })
  }
  return anchors
}

/**
 * Group extracted anchors by normalized YYYY-MM-DD (descending by date so latest records appear first).
 */
export function groupDateAnchorsByDate(anchors: readonly NoteDateAnchor[]): NoteDateGroup[] {
  const map = new Map<string, NoteDateAnchor[]>()
  for (const anchor of anchors) {
    const bucket = map.get(anchor.date)
    if (bucket) bucket.push(anchor)
    else map.set(anchor.date, [anchor])
  }
  const groups: NoteDateGroup[] = []
  for (const [date, items] of map.entries()) {
    const parsed = parseDateKey(date)
    if (!parsed) continue
    groups.push({
      date,
      year: parsed.year,
      month: parsed.month,
      day: parsed.day,
      count: items.length,
      anchors: items
    })
  }
  groups.sort((a, b) => b.date.localeCompare(a.date))
  return groups
}

/**
 * Case-insensitive full-text keyword search returning exact character ranges and 0-based line indices.
 */
export function findNoteKeywordMatches(content: string, query: string): NoteKeywordMatch[] {
  if (!content || !query || query.trim().length === 0) return []
  const lowerContent = content.toLowerCase()
  const lowerQuery = query.toLowerCase()
  const step = lowerQuery.length
  if (step === 0) return []
  const lines = splitContentLinesWithOffsets(content)
  const matches: NoteKeywordMatch[] = []
  let from = 0
  while (from <= lowerContent.length - step) {
    const idx = lowerContent.indexOf(lowerQuery, from)
    if (idx === -1) break
    matches.push({
      index: matches.length,
      start: idx,
      end: idx + step,
      lineIndex: findLineIndexForOffset(lines, idx)
    })
    from = idx + step
  }
  return matches
}

/**
 * Build a Monday-first calendar grid for a given year and 1-based month (1..12).
 */
export function buildCalendarMonthGrid(year: number, month: number): CalendarCell[] {
  const firstDay = new Date(Date.UTC(year, month - 1, 1))
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  // Monday = 0 ... Sunday = 6
  const leadBlanks = (firstDay.getUTCDay() + 6) % 7
  const cells: CalendarCell[] = []
  for (let i = 0; i < leadBlanks; i++) {
    cells.push({ date: null, day: null })
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: formatDateKey(year, month, d), day: d })
  }
  while (cells.length % 7 !== 0) {
    cells.push({ date: null, day: null })
  }
  return cells
}

/**
 * Split a displayed substring (originating at `displayStartOffset` inside full note content)
 * into plain and highlighted match segments for preview rendering.
 */
export function splitTextWithKeywordHighlights(
  text: string,
  displayStartOffset: number,
  matches: readonly NoteKeywordMatch[],
  activeMatchIndex: number
): HighlightSegment[] {
  if (!text || matches.length === 0) {
    return [{ text, matchIndex: null, isActive: false }]
  }
  const displayEndOffset = displayStartOffset + text.length
  const segments: HighlightSegment[] = []
  let cursor = displayStartOffset
  for (const m of matches) {
    if (m.end <= displayStartOffset) continue
    if (m.start >= displayEndOffset) break
    const segStart = Math.max(m.start, cursor)
    const segEnd = Math.min(m.end, displayEndOffset)
    if (segStart > cursor) {
      segments.push({
        text: text.slice(cursor - displayStartOffset, segStart - displayStartOffset),
        matchIndex: null,
        isActive: false
      })
    }
    if (segEnd > segStart) {
      segments.push({
        text: text.slice(segStart - displayStartOffset, segEnd - displayStartOffset),
        matchIndex: m.index,
        isActive: m.index === activeMatchIndex
      })
      cursor = segEnd
    }
  }
  if (cursor < displayEndOffset) {
    segments.push({
      text: text.slice(cursor - displayStartOffset),
      matchIndex: null,
      isActive: false
    })
  }
  return segments.length > 0 ? segments : [{ text, matchIndex: null, isActive: false }]
}
