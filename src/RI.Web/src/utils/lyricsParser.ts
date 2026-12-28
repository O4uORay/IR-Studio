export interface LyricLine {
  timeSec: number
  text: string
  translation?: string
  plain?: boolean
  words?: { at: number; end: number }[]
  enhanced?: string
}

export interface ParsedLyrics {
  timed: boolean
  lines: LyricLine[]
  offsetMs: number
}

const OFFSET_TAG_RE = /\[offset:\s*([+-]?\d+)\s*\]/i
const META_TAG_RE = /^\[(ti|ar|al|au|by|re|ve|length|offset):[^\]]*\]$/i
// LRC writers use both mm:ss.cc and mm:ss:cc. An hours field is
// unambiguous when the seconds are followed by a fractional field.
const TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?::(\d{2})(?=[.:]))?(?:[.:](\d{1,3}))?\]/g

// Never clamp a mismatched lyric to duration: that emits 'ended' and
// advances the queue. The parser already applied the LRC offset once.
export function canSeekLyric(at: number, duration: number): boolean {
  return Number.isFinite(at) && at >= 0 && Number.isFinite(duration) && at < duration
}

function parseTimestampMatch(match: RegExpMatchArray): number {
  const first = Number(match[1])
  const second = Number(match[2])
  const third = match[3] !== undefined ? Number(match[3]) : null
  const fracRaw = match[4]
  const frac = fracRaw ? Number(`0.${fracRaw}`) : 0
  if (third !== null) {
    // [hh:mm:ss.xx]
    return first * 3600 + second * 60 + third + frac
  }
  return first * 60 + second + frac
}

/**
 * Parses standard LRC lyrics with multi-timestamp expansion, [offset:...] support,
 * out-of-order sorting, and automatic bilingual line pairing (adjacent lines sharing
 * the same timestamp within 50ms become primary + translation).
 */
export function parseBilingualLyrics(rawText: string): ParsedLyrics {
  if (!rawText || !rawText.trim()) {
    return { timed: false, lines: [], offsetMs: 0 }
  }

  const offsetMatch = rawText.match(OFFSET_TAG_RE)
  const offsetMs = offsetMatch ? Number(offsetMatch[1]) || 0 : 0
  const offsetSec = offsetMs / 1000

  const rawTimed: Array<LyricLine & { order: number }> = []
  const rawPlain: string[] = []
  let seq = 0

  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    const matches = [...trimmed.matchAll(TIMESTAMP_RE)]
    if (matches.length > 0) {
      const raw = trimmed.replace(TIMESTAMP_RE, '').trim()
      const marks = [...raw.matchAll(/<(\d{1,3}):(\d{2})(?::(\d{2})(?=[.:]))?(?:[.:](\d{1,3}))?>/g)]
      let value = marks.length ? raw.slice(0, marks[0].index) : raw
      const words: NonNullable<LyricLine['words']> = []
      for (let n = 0; n < marks.length; n++) {
        const mark = marks[n]
        const token = raw.slice(mark.index! + mark[0].length, marks[n+1]?.index)
        if (!token) continue
        value += token
        words.push({ at: parseTimestampMatch(mark) + offsetSec, end: value.length })
      }
      const content = value.trim()
      if (!content) continue
      for (const match of matches) {
        const t = Math.max(0, Math.round((parseTimestampMatch(match) + offsetSec) * 1000) / 1000)
        const shift = t - Math.max(0,parseTimestampMatch(matches[0]) + offsetSec)
        const extra = words.length && words.every((v,i)=>!i || v.at >= words[i-1].at)
          ? { words: words.map(w => ({at: Math.max(0,w.at+shift),end: Math.min(content.length,w.end - (value.length-value.trimStart().length))})),
              enhanced: raw.replace(/<(\d{1,3}):(\d{2})(?::(\d{2})(?=[.:]))?(?:[.:](\d{1,3}))?>/g,
                (...args) => formatLrcTimestamp(Math.max(0,parseTimestampMatch(args as RegExpMatchArray)+offsetSec+shift)).replace('[','<').replace(']','>')) }
          : {}
        rawTimed.push({ timeSec: t, text: content, order: seq++, ...extra })
      }
      continue
    }

    if (META_TAG_RE.test(trimmed)) continue
    rawPlain.push(trimmed)
  }

  if (rawTimed.length === 0) {
    return {
      timed: false,
      lines: rawPlain.map(text => ({ timeSec: 0, text, plain: true })),
      offsetMs
    }
  }

  // Stable sort by timestamp while preserving source order for identical timestamps
  rawTimed.sort((a, b) => (a.timeSec !== b.timeSec ? a.timeSec - b.timeSec : a.order - b.order))

  // Pair adjacent lines with identical or near-identical timestamps (<= 50ms) as bilingual (primary + translation)
  const merged: LyricLine[] = []
  for (const item of rawTimed) {
    const prev = merged[merged.length - 1]
    if (
      prev &&
      !prev.translation &&
      Math.abs(item.timeSec - prev.timeSec) <= 0.05 &&
      item.text !== prev.text
    ) {
      prev.translation = item.text
    } else {
      const {order, ...line} = item
      merged.push(line)
    }
  }

  return {
    timed: true,
    lines: merged,
    offsetMs
  }
}

/**
 * Finds the active lyric line index for the given playback time (with subtle 80ms lead for crisp visual feel).
 */
export function findActiveLyricIndex(lines: readonly LyricLine[], currentTimeSec: number): number {
  if (!lines.length || !Number.isFinite(currentTimeSec)) return -1
  if (lines[0].plain) return -1
  const target = currentTimeSec + 0.08
  let low = 0
  let high = lines.length - 1
  let result = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (lines[mid].timeSec <= target) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return result
}

export function formatLrcTimestamp(timeSec: number): string {
  const safe = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0)
  const totalCs = Math.round(safe * 100)
  const mins = Math.floor(totalCs / 6000)
  const secs = Math.floor((totalCs % 6000) / 100)
  const cs = totalCs % 100
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`
}

export interface MergedTranslationResult {
  lrc: string
  mode: 'timed' | 'plain' | 'direct' | 'anchored'
  matchedCount: number
  totalLines: number
}

const CREDIT_LINE_RE = /^(?:(?:作词|作詞|作曲|词曲|詞曲|编曲|編曲|制作人?|製作人?|演唱|原唱|歌手|音乐制作|錄音|录音|混音|母带|翻译|翻譯|歌词贡献|歌词制作|歌词校对|歌词来源|翻译贡献|vocal(?:s)?|lyric(?:s|ist)?|compos(?:er|ed by|ition)|arrang(?:er|ed by|ement)|written by|produced by|producer|remix|translation)\s*[:：]|未经授权|未经许可)/iu
const MAX_ANCHOR_LINES = 2048

function lyricAnchorKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function nearLyricAnchor(original: string, pasted: string): boolean {
  if (original === pasted) return original.length > 0
  const limit = original.length >= 16 ? 2 : original.length >= 6 ? 1 : 0
  if (!limit || original.length > 180 || Math.abs(original.length - pasted.length) > limit) return false
  // Strip the identical ends before computing the small edit distance.
  let start = 0
  while (start < original.length && start < pasted.length && original[start] === pasted[start]) start++
  let a = original.length
  let b = pasted.length
  while (a > start && b > start && original[a - 1] === pasted[b - 1]) { a--; b-- }
  if (a - start > 12 || b - start > 12) return false
  let previous = Array.from({ length: b - start + 1 }, (_, index) => index)
  for (let i = start; i < a; i++) {
    const row = [i - start + 1]
    for (let j = start; j < b; j++) {
      const column = j - start + 1
      row.push(Math.min(row[column - 1] + 1, previous[column] + 1,
        previous[column - 1] + Number(original[i] !== pasted[j])))
    }
    previous = row
  }
  return previous[b - start] <= limit
}

function alignBilingualPaste(baseLines: readonly LyricLine[], lines: readonly string[]): Map<number, string> | undefined {
  if (baseLines.length > MAX_ANCHOR_LINES || lines.length > MAX_ANCHOR_LINES) return
  const originals = baseLines.map(line => lyricAnchorKey(line.text))
  const pasted = lines.map(lyricAnchorKey)
  const anchors: Array<{ input: number; base: number }> = []
  let nextOriginal = 0
  for (let i = 0; i < pasted.length && nextOriginal < originals.length; i++) {
    const key = pasted[i]
    if (!key) continue
    let target = nextOriginal
    while (target < originals.length && !nearLyricAnchor(originals[target], key)) target++
    if (target === originals.length) continue
    anchors.push({ input: i, base: target })
    nextOriginal = target + 1
  }
  // A solitary anchor only identifies an unambiguous two-line paste. Other
  // solitary matches can occur accidentally in plain Chinese translations.
  if (anchors.length < 2 && !(anchors.length === 1 && lines.length === 2 && anchors[0].input === 0)) return

  const translations = new Map<number, string>()
  for (let i = 0; i < anchors.length; i++) {
    const { input, base } = anchors[i]
    const following = input + 1
    const nextInput = anchors[i + 1]?.input ?? lines.length
    if (following >= nextInput || !pasted[following]) continue
    if (originals.some(key => nearLyricAnchor(key, pasted[following]))) continue
    translations.set(base, lines[following])
  }
  return translations.size ? translations : undefined
}

/**
 * Merges timestamped LRC, line-by-line translations, or a pasted bilingual block
 * onto existing timed original lyrics to synthesize standard bilingual LRC.
 * If base lyrics have no timestamps and input is already a timed LRC (e.g. NetEase dual LRC import),
 * normalizes and returns the imported LRC directly.
 */
export function mergeTranslationIntoLyrics(
  baseRawLyrics: string,
  translationInput: string
): MergedTranslationResult {
  const baseParsed = parseBilingualLyrics(baseRawLyrics)
  const transParsed = parseBilingualLyrics(translationInput)

  // Case 1: Base lyrics lack timestamps, or user imported a full timed LRC when empty
  if (!baseParsed.timed || baseParsed.lines.length === 0) {
    if (transParsed.timed && transParsed.lines.length > 0) {
      const out: string[] = []
      for (const line of transParsed.lines) {
        const tag = formatLrcTimestamp(line.timeSec)
        out.push(`${tag}${line.enhanced ?? line.text}`)
        if (line.translation) out.push(`${tag}${line.translation}`)
      }
      return {
        lrc: out.join('\n'),
        mode: 'direct',
        matchedCount: transParsed.lines.length,
        totalLines: transParsed.lines.length
      }
    }
    const plainLines = translationInput.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    return {
      lrc: plainLines.join('\n'),
      mode: 'plain',
      matchedCount: plainLines.length,
      totalLines: plainLines.length
    }
  }

  const baseLines = baseParsed.lines

  // Case 2: Translation input has timestamps -> align each translation line to closest base timestamp (<= 0.6s)
  if (transParsed.timed && transParsed.lines.length > 0) {
    const transPool = transParsed.lines.map(l => ({
      timeSec: l.timeSec,
      text: l.translation ? l.translation : l.text,
      used: false
    }))
    const out: string[] = []
    let matchedCount = 0

    for (const base of baseLines) {
      const tag = formatLrcTimestamp(base.timeSec)
      out.push(`${tag}${base.enhanced ?? base.text}`)

      let bestIdx = -1
      let bestDelta = 0.61
      for (let i = 0; i < transPool.length; i += 1) {
        if (transPool[i].used) continue
        const delta = Math.abs(transPool[i].timeSec - base.timeSec)
        if (delta < bestDelta) {
          bestDelta = delta
          bestIdx = i
        }
      }
      if (bestIdx >= 0) {
        transPool[bestIdx].used = true
        const trText = transPool[bestIdx].text.trim()
        if (trText && trText !== base.text) {
          out.push(`${tag}${trText}`)
          matchedCount += 1
        }
      }
    }

    return {
      lrc: out.join('\n'),
      mode: 'timed',
      matchedCount,
      totalLines: baseLines.length
    }
  }

  // Case 3: Plain line-by-line Chinese translation -> bind sequentially to original timestamps
  const plainLines = translationInput
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(s => s.length > 0 && !META_TAG_RE.test(s) && !CREDIT_LINE_RE.test(s))

  const anchored = alignBilingualPaste(baseLines, plainLines)
  const out: string[] = []
  let matchedCount = 0
  for (let i = 0; i < baseLines.length; i += 1) {
    const base = baseLines[i]
    const tag = formatLrcTimestamp(base.timeSec)
    out.push(`${tag}${base.enhanced ?? base.text}`)
    const matched = anchored ? anchored.get(i) : plainLines[i]
    const translation = matched ?? (anchored ? base.translation : undefined)
    if (translation && translation !== base.text) {
      out.push(`${tag}${translation}`)
      if (matched) matchedCount += 1
    }
  }

  return {
    lrc: out.join('\n'),
    mode: anchored ? 'anchored' : 'plain',
    matchedCount,
    totalLines: baseLines.length
  }
}

/**
 * Strips secondary translation lines while preserving original timed LRC lines.
 */
export function stripTranslationFromLyrics(rawLyrics: string): string {
  const parsed = parseBilingualLyrics(rawLyrics)
  if (!parsed.lines.length) return ''
  if (!parsed.timed) return parsed.lines.map(l => l.text).join('\n')
  return parsed.lines.map(l => `${formatLrcTimestamp(l.timeSec)}${l.enhanced ?? l.text}`).join('\n')
}
