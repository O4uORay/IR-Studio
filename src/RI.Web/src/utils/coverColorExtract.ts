export interface VinylAmbientPalette {
  primary: string
  secondary: string
  glowA: string
  glowB: string
  isFallback: boolean
}

const FALLBACK_DARK: VinylAmbientPalette = {
  primary: 'rgb(52, 42, 34)',
  secondary: 'rgb(34, 30, 28)',
  glowA: 'rgba(186, 146, 98, 0.24)',
  glowB: 'rgba(116, 100, 88, 0.20)',
  isFallback: true
}

const FALLBACK_LIGHT: VinylAmbientPalette = {
  primary: 'rgb(232, 224, 212)',
  secondary: 'rgb(218, 210, 198)',
  glowA: 'rgba(196, 160, 114, 0.26)',
  glowB: 'rgba(154, 142, 128, 0.20)',
  isFallback: true
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h / 6, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
  ]
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * Clamps extracted cover RGB into refined, low-saturation ambient tones that preserve
 * strong text legibility in both dark and light themes.
 */
export function buildAmbientPaletteFromRgb(
  primaryRgb: readonly [number, number, number],
  secondaryRgb: readonly [number, number, number],
  theme: 'dark' | 'light'
): VinylAmbientPalette {
  const [h1, s1, l1] = rgbToHsl(primaryRgb[0], primaryRgb[1], primaryRgb[2])
  const [h2, s2, l2] = rgbToHsl(secondaryRgb[0], secondaryRgb[1], secondaryRgb[2])

  if (theme === 'light') {
    const p1 = hslToRgb(h1, clamp(s1, 0.14, 0.34), clamp(l1, 0.78, 0.89))
    const p2 = hslToRgb(h2, clamp(s2, 0.12, 0.28), clamp(l2, 0.74, 0.86))
    const g1 = hslToRgb(h1, clamp(s1, 0.22, 0.44), clamp(l1, 0.54, 0.68))
    const g2 = hslToRgb(h2, clamp(s2, 0.18, 0.38), clamp(l2, 0.56, 0.70))
    return {
      primary: `rgb(${p1[0]}, ${p1[1]}, ${p1[2]})`,
      secondary: `rgb(${p2[0]}, ${p2[1]}, ${p2[2]})`,
      glowA: `rgba(${g1[0]}, ${g1[1]}, ${g1[2]}, 0.34)`,
      glowB: `rgba(${g2[0]}, ${g2[1]}, ${g2[2]}, 0.26)`,
      isFallback: false
    }
  }

  const p1 = hslToRgb(h1, clamp(s1, 0.16, 0.42), clamp(l1, 0.16, 0.30))
  const p2 = hslToRgb(h2, clamp(s2, 0.14, 0.36), clamp(l2, 0.12, 0.24))
  const g1 = hslToRgb(h1, clamp(s1, 0.24, 0.48), clamp(l1, 0.36, 0.52))
  const g2 = hslToRgb(h2, clamp(s2, 0.20, 0.42), clamp(l2, 0.30, 0.46))
  return {
    primary: `rgb(${p1[0]}, ${p1[1]}, ${p1[2]})`,
    secondary: `rgb(${p2[0]}, ${p2[1]}, ${p2[2]})`,
    glowA: `rgba(${g1[0]}, ${g1[1]}, ${g1[2]}, 0.34)`,
    glowB: `rgba(${g2[0]}, ${g2[1]}, ${g2[2]}, 0.26)`,
    isFallback: false
  }
}

export function getFallbackVinylPalette(theme: 'dark' | 'light'): VinylAmbientPalette {
  return theme === 'light' ? FALLBACK_LIGHT : FALLBACK_DARK
}

const paletteCache = new Map<string, [number, number, number, number, number, number]>()
const CACHE_LIMIT = 128

function sampleTwoTonesFromImage(img: HTMLImageElement): [number, number, number, number, number, number] | null {
  try {
    const canvas = document.createElement('canvas')
    const size = 28
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data

    // Bucket into 12 hue bins + warm neutral fallback
    const buckets = Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, weight: 0 }))
    let sumR = 0, sumG = 0, sumB = 0, sumN = 0

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]
      if (a < 120) continue
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      sumR += r; sumG += g; sumB += b; sumN++
      const [h, s, l] = rgbToHsl(r, g, b)
      if (l < 0.08 || l > 0.94 || s < 0.1) continue
      const bin = Math.min(11, Math.floor(h * 12))
      const weight = (0.35 + s * 1.4) * (1 - Math.abs(l - 0.5) * 0.8)
      buckets[bin].r += r * weight
      buckets[bin].g += g * weight
      buckets[bin].b += b * weight
      buckets[bin].weight += weight
    }

    if (sumN === 0) return null
    const ranked = buckets
      .map((b, idx) => ({ ...b, idx }))
      .filter(b => b.weight > 0.25)
      .sort((a, b) => b.weight - a.weight)

    if (ranked.length === 0) {
      const ar = Math.round(sumR / sumN)
      const ag = Math.round(sumG / sumN)
      const ab = Math.round(sumB / sumN)
      return [ar, ag, ab, Math.max(0, ar - 24), Math.max(0, ag - 20), Math.max(0, ab - 16)]
    }

    const first = ranked[0]
    const r1 = Math.round(first.r / first.weight)
    const g1 = Math.round(first.g / first.weight)
    const b1 = Math.round(first.b / first.weight)

    // Pick a secondary hue bin separated by at least 2 bins for subtle depth
    const second = ranked.find(b => {
      const dist = Math.abs(b.idx - first.idx)
      return Math.min(dist, 12 - dist) >= 2
    }) ?? ranked[1]

    if (second) {
      return [
        r1, g1, b1,
        Math.round(second.r / second.weight),
        Math.round(second.g / second.weight),
        Math.round(second.b / second.weight)
      ]
    }
    const [h, s, l] = rgbToHsl(r1, g1, b1)
    const [r2, g2, b2] = hslToRgb((h + 0.08) % 1, clamp(s * 0.8, 0.1, 0.6), clamp(l * 0.82, 0.1, 0.8))
    return [r1, g1, b1, r2, g2, b2]
  } catch {
    return null
  }
}

export async function extractVinylAmbientPalette(
  coverUrl: string | undefined,
  theme: 'dark' | 'light'
): Promise<VinylAmbientPalette> {
  const fallback = getFallbackVinylPalette(theme)
  if (!coverUrl || typeof window === 'undefined') return fallback

  const cached = paletteCache.get(coverUrl)
  if (cached) {
    return buildAmbientPaletteFromRgb([cached[0], cached[1], cached[2]], [cached[3], cached[4], cached[5]], theme)
  }

  return new Promise(resolve => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    let settled = false
    const finish = (tones: [number, number, number, number, number, number] | null) => {
      if (settled) return
      settled = true
      img.onload = null
      img.onerror = null
      if (!tones) {
        resolve(fallback)
        return
      }
      if (paletteCache.size >= CACHE_LIMIT) {
        const oldest = paletteCache.keys().next().value
        if (oldest !== undefined) paletteCache.delete(oldest)
      }
      paletteCache.set(coverUrl, tones)
      resolve(buildAmbientPaletteFromRgb([tones[0], tones[1], tones[2]], [tones[3], tones[4], tones[5]], theme))
    }

    const timeout = window.setTimeout(() => finish(null), 2500)
    img.onload = () => {
      window.clearTimeout(timeout)
      finish(sampleTwoTonesFromImage(img))
    }
    img.onerror = () => {
      window.clearTimeout(timeout)
      finish(null)
    }
    img.src = coverUrl
  })
}
