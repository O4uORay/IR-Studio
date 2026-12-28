/**
 * Standard SRT Subtitle Parser, Serializer & Timeline Helpers for IR Studio Creative Video Workbench.
 * Pure, framework-agnostic TypeScript compatible with Node native --experimental-transform-types tests.
 */

export interface SubtitleCue {
  id: string
  startSec: number
  endSec: number
  text: string
}

export interface SubtitleTrackStyle {
  fontWeight?: number
  fontFamily: string
  fontSize: number
  color: string
  outlineColor: string
  outlineWidth: number
  bgEnabled: boolean
  bgColor: string
  bottomMarginPct: number
  bold: boolean
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleTrackStyle = {
  fontFamily: 'Microsoft YaHei UI',
  fontSize: 34,
  color: '#ffffff',
  outlineColor: '#101218',
  outlineWidth: 3,
  bgEnabled: true,
  bgColor: 'rgba(12, 14, 20, 0.56)',
  bottomMarginPct: 8,
  bold: false
}

export function newSubtitleId(): string {
  return `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

/** Format seconds (e.g. 65.432) into SRT timestamp "00:01:05,432" */
export function formatSrtTime(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0
  const totalMs = Math.round(safe * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const s = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  const m = totalMin % 60
  const h = Math.floor(totalMin / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

/** Format seconds into human-friendly editor timecode "01:05.43" */
export function formatTimecode(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0
  const m = Math.floor(safe / 60)
  const s = Math.floor(safe % 60)
  const cs = Math.floor((safe - Math.floor(safe)) * 100)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

/** Parse SRT timestamp "HH:MM:SS,mmm" or "HH:MM:SS.mmm" into seconds */
export function parseSrtTime(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  const s = Number(m[3])
  const msStr = m[4].padEnd(3, '0')
  const ms = Number(msStr)
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(s) || !Number.isFinite(ms)) return null
  return h * 3600 + min * 60 + s + ms / 1000
}

/** Parse standard UTF-8 SRT file contents into ordered SubtitleCue[] */
export function parseSrt(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const blocks = normalized.split(/\n{2,}/)
  const cues: SubtitleCue[] = []

  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trimEnd()).filter(l => l.length > 0)
    if (lines.length === 0) continue

    let timeLineIdx = lines.findIndex(l => l.includes('-->'))
    if (timeLineIdx < 0) continue

    const parts = lines[timeLineIdx].split('-->')
    if (parts.length < 2) continue
    const startSec = parseSrtTime(parts[0])
    const endSec = parseSrtTime(parts[1].trim().split(/\s+/)[0])
    if (startSec === null || endSec === null) continue

    const textLines = lines.slice(timeLineIdx + 1)
    const text = textLines.join('\n').trim()
    if (!text) continue

    cues.push({
      id: newSubtitleId(),
      startSec: Math.max(0, startSec),
      endSec: Math.max(startSec + 0.1, endSec),
      text
    })
  }

  return cues.sort((a, b) => a.startSec - b.startSec)
}

/** Serialize SubtitleCue[] into standard UTF-8 SRT text */
export function serializeSrt(cues: readonly SubtitleCue[]): string {
  const sorted = [...cues]
    .filter(c => c.text.trim().length > 0 && c.endSec > c.startSec)
    .sort((a, b) => a.startSec - b.startSec)

  return sorted
    .map((cue, idx) => `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text.trim()}`)
    .join('\n\n') + (sorted.length > 0 ? '\n' : '')
}

/** Split a subtitle cue cleanly at splitSec into two adjacent cues */
export function splitSubtitleCue(cue: SubtitleCue, splitSec: number): [SubtitleCue, SubtitleCue] | null {
  if (splitSec <= cue.startSec + 0.15 || splitSec >= cue.endSec - 0.15) return null
  const text = cue.text.trim()
  const mid = Math.floor(text.length / 2)
  const firstText = text.length > 4 ? text.slice(0, mid).trim() || text : text
  const secondText = text.length > 4 ? text.slice(mid).trim() || text : text
  return [
    { ...cue, endSec: Math.round(splitSec * 1000) / 1000, text: firstText },
    { id: newSubtitleId(), startSec: Math.round(splitSec * 1000) / 1000, endSec: cue.endSec, text: secondText }
  ]
}

/** Merge two adjacent subtitle cues into one spanning both durations */
export function mergeSubtitleCues(a: SubtitleCue, b: SubtitleCue): SubtitleCue {
  const [first, second] = a.startSec <= b.startSec ? [a, b] : [b, a]
  return {
    id: first.id,
    startSec: first.startSec,
    endSec: Math.max(first.endSec, second.endSec),
    text: `${first.text.trim()}\n${second.text.trim()}`.trim()
  }
}

/** Find active cues visible at given timeline playhead time */
export function getActiveSubtitles(cues: readonly SubtitleCue[], timeSec: number): SubtitleCue[] {
  return cues.filter(c => timeSec >= c.startSec && timeSec <= c.endSec)
}
