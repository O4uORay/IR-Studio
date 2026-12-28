export type AlarmPresetKey = 'plus15m' | 'plus1h' | 'tonight20' | 'tomorrow09'

export interface AlarmDateParts {
  year: number
  month: number // 1..12
  day: number   // 1..31
  hour: number  // 0..23
  minute: number // 0..59
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0')
}

export function splitAlarmParts(ms: number): AlarmDateParts {
  const safe = Number.isFinite(ms) ? ms : Date.now() + 15 * 60 * 1000
  const d = new Date(safe)
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hour: d.getHours(),
    minute: d.getMinutes()
  }
}

export function combineAlarmParts(parts: AlarmDateParts): number {
  const d = new Date(
    parts.year,
    Math.max(0, Math.min(11, parts.month - 1)),
    Math.max(1, Math.min(31, parts.day)),
    Math.max(0, Math.min(23, parts.hour)),
    Math.max(0, Math.min(59, parts.minute)),
    0,
    0
  )
  return d.getTime()
}

export function formatAlarmDateIso(parts: AlarmDateParts): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`
}

export function parseAlarmDateIso(iso: string, fallback: AlarmDateParts): AlarmDateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim())
  if (!match) return fallback
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return fallback
  const d = new Date(year, month - 1, day, fallback.hour, fallback.minute, 0, 0)
  if (!Number.isFinite(d.getTime())) return fallback
  return splitAlarmParts(d.getTime())
}

export function stepAlarmDateDays(parts: AlarmDateParts, deltaDays: number): AlarmDateParts {
  const d = new Date(parts.year, parts.month - 1, parts.day + deltaDays, parts.hour, parts.minute, 0, 0)
  return splitAlarmParts(d.getTime())
}

export function stepAlarmHour(parts: AlarmDateParts, delta: number): AlarmDateParts {
  const next = ((parts.hour + delta) % 24 + 24) % 24
  return { ...parts, hour: next }
}

export function stepAlarmMinute(parts: AlarmDateParts, delta: number): AlarmDateParts {
  const next = ((parts.minute + delta) % 60 + 60) % 60
  return { ...parts, minute: next }
}

export function computeAlarmPresetMs(preset: AlarmPresetKey, nowMs = Date.now()): number {
  const base = new Date(nowMs)
  if (preset === 'plus15m') {
    const d = new Date(nowMs + 15 * 60 * 1000)
    d.setSeconds(0, 0)
    return d.getTime()
  }
  if (preset === 'plus1h') {
    const d = new Date(nowMs + 60 * 60 * 1000)
    d.setSeconds(0, 0)
    return d.getTime()
  }
  if (preset === 'tonight20') {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 20, 0, 0, 0)
    if (d.getTime() <= nowMs + 60 * 1000) {
      d.setDate(d.getDate() + 1)
    }
    return d.getTime()
  }
  // tomorrow09
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 9, 0, 0, 0)
  return d.getTime()
}

export function formatAlarmPartsSummary(parts: AlarmDateParts): string {
  return `${formatAlarmDateIso(parts)} ${pad2(parts.hour)}:${pad2(parts.minute)}`
}
