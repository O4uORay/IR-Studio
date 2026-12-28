export interface SubtitleCue {
  startSec: number
  endSec: number
  text: string
}

const SRT_VTT_TIME_RE =
  /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/

const ASS_TIME_RE = /^(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,3}))?$/

function parseClock(hRaw: string | undefined, mRaw: string, sRaw: string, msRaw: string | undefined): number {
  const h = hRaw ? Number(hRaw) : 0
  const m = Number(mRaw)
  const s = Number(sRaw)
  let ms = 0
  if (msRaw) {
    if (msRaw.length === 1) ms = Number(msRaw) * 100
    else if (msRaw.length === 2) ms = Number(msRaw) * 10
    else ms = Number(msRaw.slice(0, 3))
  }
  return Math.round((h * 3600 + m * 60 + s + ms / 1000) * 1000) / 1000
}

function cleanMarkupText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim()
}

function parseSrtOrVtt(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = normalized.split(/\n{2,}/)
  const cues: SubtitleCue[] = []

  for (const block of blocks) {
    const lines = block.split('\n')
    let timeIdx = -1
    let match: RegExpMatchArray | null = null
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(SRT_VTT_TIME_RE)
      if (m) {
        timeIdx = i
        match = m
        break
      }
    }
    if (timeIdx < 0 || !match) continue
    // Ignore VTT NOTE / STYLE blocks
    const header = lines.slice(0, timeIdx).join(' ').trim()
    if (/^(NOTE|STYLE|REGION)\b/i.test(header)) continue

    const startSec = parseClock(match[1], match[2], match[3], match[4])
    const endSec = parseClock(match[5], match[6], match[7], match[8])
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) continue

    const body = cleanMarkupText(lines.slice(timeIdx + 1).join('\n'))
    if (!body) continue
    cues.push({ startSec, endSec, text: body })
  }

  cues.sort((a, b) => (a.startSec !== b.startSec ? a.startSec - b.startSec : a.endSec - b.endSec))
  return cues
}

function parseAssClock(raw: string): number | null {
  const m = raw.trim().match(ASS_TIME_RE)
  if (!m) return null
  return parseClock(m[1], m[2], m[3], m[4])
}

function parseAss(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  let inEvents = false
  let startCol = 1
  let endCol = 2
  let textCol = 9
  let fieldCount = 10
  const cues: SubtitleCue[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^\[.+\]$/.test(trimmed)) {
      inEvents = /^\[Events\]$/i.test(trimmed)
      continue
    }
    if (!inEvents) continue

    if (/^Format\s*:/i.test(trimmed)) {
      const cols = trimmed.replace(/^Format\s*:/i, '').split(',').map(c => c.trim().toLowerCase())
      fieldCount = cols.length
      const sIdx = cols.indexOf('start')
      const eIdx = cols.indexOf('end')
      const tIdx = cols.indexOf('text')
      if (sIdx >= 0) startCol = sIdx
      if (eIdx >= 0) endCol = eIdx
      if (tIdx >= 0) textCol = tIdx
      continue
    }

    if (!/^Dialogue\s*:/i.test(trimmed)) continue
    const payload = trimmed.replace(/^Dialogue\s*:/i, '')
    // Split up to `textCol` commas so commas inside subtitle text are preserved
    const parts: string[] = []
    let cursor = 0
    for (let c = 0; c < Math.max(textCol, fieldCount - 1); c += 1) {
      const comma = payload.indexOf(',', cursor)
      if (comma < 0) break
      parts.push(payload.slice(cursor, comma))
      cursor = comma + 1
    }
    parts.push(payload.slice(cursor))

    const startRaw = parts[startCol]
    const endRaw = parts[endCol]
    const textRaw = parts[textCol]
    if (!startRaw || !endRaw || !textRaw) continue

    // Skip vector drawing commands like {\p1}m 0 0 l 100 100
    if (/\{\\[^}]*p[1-9][^}]*\}/i.test(textRaw)) continue

    const startSec = parseAssClock(startRaw)
    const endSec = parseAssClock(endRaw)
    if (startSec === null || endSec === null || endSec <= startSec) continue

    const clean = textRaw
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      .join('\n')
      .trim()

    if (!clean) continue
    cues.push({ startSec, endSec, text: clean })
  }

  cues.sort((a, b) => (a.startSec !== b.startSec ? a.startSec - b.startSec : a.endSec - b.endSec))
  return cues
}

/**
 * Pure frontend parser supporting .srt, .vtt, and .ass/.ssa subtitle formats.
 */
export function parseSubtitleText(rawText: string, fileName = ''): SubtitleCue[] {
  if (!rawText || !rawText.trim()) return []
  const lowerName = fileName.toLowerCase()
  const looksAss =
    lowerName.endsWith('.ass') ||
    lowerName.endsWith('.ssa') ||
    /^\[Script Info\]/im.test(rawText) ||
    /^Dialogue\s*:/im.test(rawText)
  if (looksAss) {
    const assCues = parseAss(rawText)
    if (assCues.length > 0) return assCues
  }
  return parseSrtOrVtt(rawText)
}

/**
 * Finds all subtitle cues active at `currentTimeSec` with optional timeline offset (seconds).
 * Positive `offsetSec` delays subtitles; negative `offsetSec` advances subtitles earlier.
 */
export function findActiveSubtitleCues(
  cues: readonly SubtitleCue[],
  currentTimeSec: number,
  offsetSec = 0
): SubtitleCue[] {
  if (!cues.length || !Number.isFinite(currentTimeSec)) return []
  const t = currentTimeSec - (Number.isFinite(offsetSec) ? offsetSec : 0)
  const active: SubtitleCue[] = []
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i]
    if (cue.startSec > t) break
    if (t >= cue.startSec && t <= cue.endSec) {
      active.push(cue)
    }
  }
  return active
}
