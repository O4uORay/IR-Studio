// Pure-frontend offscreen canvas color extraction + real local media URL helpers (WebView2 offline-safe)

export function toVideoPlaybackUrl(url?: string): string | undefined {
  const raw = toRawMediaUrl(url)
  if (!raw?.startsWith('https://ir-media.local/asset?')) return raw
  const playback = new URL(raw)
  playback.searchParams.set('compat', '1')
  return playback.href
}

export function toVideoHoverUrl(url?: string): string | undefined {
  const raw = toRawMediaUrl(url)
  if (!raw?.startsWith('https://ir-media.local/asset?')) return raw
  const hover = new URL(raw)
  hover.searchParams.set('compat', 'hover')
  return hover.href
}

/** Converts an ir-media.local thumbnail URL to its full-resolution raw local media stream URL. */
export function toRawMediaUrl(url?: string): string | undefined {
  if (!url) return undefined
  if (!url.startsWith('https://ir-media.local/')) return url
  const raw = new URL(url)
  for (const name of ['thumb', 'hd', 'cached', 'retry']) raw.searchParams.delete(name)
  return raw.href
}

/** Converts an ir-media.local URL (or assetId) into an on-demand WIC HD preview stream URL. */
export function toHdMediaUrl(url?: string, maxWidth = 1440, assetId?: number): string | undefined {
  const clamped = Math.max(480, Math.min(3840, Math.round(maxWidth)))
  if (url && url.startsWith('https://ir-media.local/')) {
    const raw = toRawMediaUrl(url)
    if (!raw) return undefined
    return `${raw}${raw.includes('?') ? '&' : '?'}hd=${clamped}`
  }
  if (assetId && assetId > 0) {
    return `https://ir-media.local/media/hd/${assetId}?w=${clamped}`
  }
  return url
}

function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h * 60, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0, g = 0, b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

const paletteCache = new Map<string, string[]>()

export async function extractDominantPalette(imageSrc: string): Promise<string[]> {
  if (!imageSrc) return []
  const cached = paletteCache.get(imageSrc)
  if (cached) return cached

  try {
    const img = await loadImage(imageSrc)
    const size = 48
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return []
    ctx.drawImage(img, 0, 0, size, size)
    const { data } = ctx.getImageData(0, 0, size, size)

    const buckets = new Map<string, { r: number; g: number; b: number; count: number; sat: number }>()
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 160) continue
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const key = `${r >> 5}-${g >> 5}-${b >> 5}`
      const [, sat] = rgbToHsl(r, g, b)
      const entry = buckets.get(key)
      if (entry) {
        entry.r += r; entry.g += g; entry.b += b; entry.count++; entry.sat += sat
      } else {
        buckets.set(key, { r, g, b, count: 1, sat })
      }
    }

    const sorted = Array.from(buckets.values())
      .map(b => ({
        r: b.r / b.count,
        g: b.g / b.count,
        b: b.b / b.count,
        score: b.count * (1 + (b.sat / b.count) * 1.4)
      }))
      .sort((a, b) => b.score - a.score)

    const picked: { r: number; g: number; b: number }[] = []
    for (const c of sorted) {
      if (picked.length >= 6) break
      if (!picked.some(p => Math.hypot(p.r - c.r, p.g - c.g, p.b - c.b) < 36)) picked.push(c)
    }
    for (const c of sorted) {
      if (picked.length >= 6) break
      if (!picked.includes(c)) picked.push(c)
    }

    const hexes = picked.slice(0, 6).map(c => rgbToHex(c.r, c.g, c.b))
    paletteCache.set(imageSrc, hexes)
    return hexes
  } catch {
    return []
  }
}

export type AdaptiveAccentTokens = {
  accent: string
  accentHover: string
  accentSoft: string
  accentRing: string
  borderAccent: string
  textOnAccent: string
}

export async function extractAdaptiveAccent(imageSrc: string, theme: 'dark' | 'light'): Promise<AdaptiveAccentTokens | null> {
  try {
    const palette = await extractDominantPalette(imageSrc)
    if (!palette.length) return null
    let bestH = 35, bestS = 0.55, bestScore = -1

    for (const hex of palette) {
      const r = parseInt(hex.slice(1, 3), 16)
      const g = parseInt(hex.slice(3, 5), 16)
      const b = parseInt(hex.slice(5, 7), 16)
      const [h, s, l] = rgbToHsl(r, g, b)
      const score = s * 1.6 + (1 - Math.abs(l - 0.52)) * 0.4
      if (score > bestScore && s > 0.14) {
        bestScore = score
        bestH = h
        bestS = Math.min(0.72, Math.max(0.42, s))
      }
    }

    const targetL = theme === 'dark' ? 0.62 : 0.42
    const hoverL = theme === 'dark' ? 0.69 : 0.36
    const [ar, ag, ab] = hslToRgb(bestH, bestS, targetL)
    const [hr, hg, hb] = hslToRgb(bestH, bestS, hoverL)
    const luminance = (0.299 * ar + 0.587 * ag + 0.114 * ab) / 255

    return {
      accent: rgbToHex(ar, ag, ab),
      accentHover: rgbToHex(hr, hg, hb),
      accentSoft: `rgba(${ar}, ${ag}, ${ab}, ${theme === 'dark' ? 0.18 : 0.14})`,
      accentRing: `rgba(${ar}, ${ag}, ${ab}, ${theme === 'dark' ? 0.34 : 0.25})`,
      borderAccent: `rgba(${ar}, ${ag}, ${ab}, 0.55)`,
      textOnAccent: luminance > 0.58 ? '#151311' : '#FFFFFF'
    }
  } catch {
    return null
  }
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const s = Math.floor(seconds)
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

/** Compresses a user-selected local background image into a localStorage-safe data URL (max 1920px). */
export function compressImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => {
      const img = new Image()
      img.onerror = reject
      img.onload = () => {
        const maxDim = 1920
        const ratio = Math.min(1, maxDim / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * ratio))
        const h = Math.max(1, Math.round(img.height * ratio))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) { resolve(String(reader.result)); return }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.84))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

export type AssetTimeInfo = {
  ms: number
  source: 'exif' | 'modified' | 'indexed'
  shortDate: string
  fullDateTime: string
  ym: string
  ymd: string
  labelYm: string
}

export function normalizeEpochMs(raw?: number | null): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null
  // The desktop index stores file times as DateTime ticks, while EXIF and index time use Unix time.
  const ticks = raw >= 600_000_000_000_000_000 && raw <= 3_155_378_975_999_999_999
  const ms = ticks ? (raw - 621_355_968_000_000_000) / 10_000
    : raw < 10_000_000_000 ? raw * 1000 : raw
  return Number.isNaN(new Date(ms).getTime()) ? null : Math.round(ms)
}

/** Resolves asset timestamp strictly by priority: EXIF taken time > file modified time > indexed time. */
type AssetTimeFields = {
  captureSortAt?: number | null
  exifTakenAt?: number
  takenAt?: number
  createdAt?: number
  modifiedAt?: number
  indexedAt?: number
}

function resolveAssetTime(asset: AssetTimeFields, now: number) {
  const valid = (raw?: number | null) => {
    const ms = normalizeEpochMs(raw)
    return ms !== null && ms >= Date.UTC(1990, 0, 1) && ms <= now + 86_400_000 ? ms : null
  }
  const exifMs = valid(asset.exifTakenAt) ?? valid(asset.takenAt)
  const created = valid(asset.createdAt)
  const modified = valid(asset.modifiedAt)
  const fileTime = created === null ? modified : modified === null ? created : Math.min(created, modified)
  const ms = asset.captureSortAt !== undefined ? valid(asset.captureSortAt) : exifMs ?? fileTime
  return { ms, exifMs }
}

export function galleryTimeMs(asset: AssetTimeFields, now = Date.now()): number | null {
  return resolveAssetTime(asset, now).ms
}

export function sortGalleryByTime<T extends Parameters<typeof galleryTimeMs>[0]>(assets: readonly T[], ascending = false, now = Date.now()): T[] {
  return assets.map(asset => ({ asset, time: galleryTimeMs(asset, now) }))
    .sort((a, b) => compareGalleryTimes(a.time, b.time, ascending))
    .map(item => item.asset)
}

export function compareGalleryTimes(a: number | null, b: number | null, ascending = false): number {
  if (a === null) return b === null ? 0 : 1
  if (b === null) return -1
  return ascending ? a - b : b - a
}

export function resolveAssetTimeInfo(asset: AssetTimeFields): AssetTimeInfo | null {
  const { ms, exifMs } = resolveAssetTime(asset, Date.now())
  if (ms === null) return null
  const source: AssetTimeInfo['source'] = exifMs === ms ? 'exif' : 'modified'
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null

  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')

  return {
    ms,
    source,
    shortDate: `${y}.${m}.${day}`,
    fullDateTime: `${y}-${m}-${day} ${hh}:${mm}:${ss}`,
    ym: `${y}-${m}`,
    ymd: `${y}-${m}-${day}`,
    labelYm: `${y}.${m}`
  }
}
