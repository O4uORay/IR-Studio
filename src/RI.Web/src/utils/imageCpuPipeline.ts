import { rgbToHsl, hslToRgb } from './wheelColor.ts'
import { evaluateCubeLut, type ParsedCubeLut } from './cubeLut.ts'
import {
  HSL_BANDS, HSL_HUE_RANGE,
  normalizeCurve7,
  type AnyEffectNode,
  type BlurParams,
  type ColorBasicParams,
  type ColorWheelsParams,
  type DetailParams,
  type FilmParams,
  type GradientParams,
  type GrainParams,
  type HslParams,
  type LensParams,
  type OpticsParams,
  type ToneCurveParams
} from './imageEffects.ts'
import { tables } from './imageGrade.ts'

/**
 * Exact CPU pixel pipeline implementing all 12 non-destructive effect nodes.
 * Serves as:
 * 1) Deterministic fallback when WebGL2 is unavailable, context is lost, or image exceeds GPU MAX_TEXTURE_SIZE;
 * 2) Pure mathematical reference for Node automated unit & pixel-accuracy tests.
 * Zero DOM dependencies. Strictly preserves alpha channel & supports independent node strength [0..100].
 */

export type LutRegistry = ReadonlyMap<string, ParsedCubeLut>

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0))
  return t * t * (3 - 2 * t)
}

/** Convert wheel (x, y) in unit circle to RGB tint vector centered at 0 */
export function wheelToRgbOffset(x: number, y: number): [number, number, number] {
  const mag = Math.min(1, Math.hypot(x, y))
  if (mag < 1e-4) return [0, 0, 0]
  // angle 0 = +x (red-orange), counter-clockwise around HSV hue circle
  let deg = (Math.atan2(-y, x) * 180) / Math.PI
  if (deg < 0) deg += 360
  const [r, g, b] = hslToRgb(deg / 360, 1, 0.5)
  // Zero-mean chroma offset so luma stays anchored
  const mean = (r + g + b) / 3
  return [(r - mean) * mag, (g - mean) * mag, (b - mean) * mag]
}

/** Fast separable 2-pass box blur (repeated twice approximates Gaussian closely with O(1) per pixel) */
function boxBlurSeparable(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  passes = 2
): Float32Array {
  const r = Math.max(1, Math.round(radius))
  let cur = new Float32Array(src)
  let tmp = new Float32Array(src.length)

  for (let pass = 0; pass < passes; pass++) {
    const win = 2 * r + 1
    const inv = 1 / win
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const row = y * width * 4
      let sr = 0, sg = 0, sb = 0, sa = 0
      for (let k = -r; k <= r; k++) {
        const cx = Math.max(0, Math.min(width - 1, k))
        const idx = row + cx * 4
        sr += cur[idx]; sg += cur[idx + 1]; sb += cur[idx + 2]; sa += cur[idx + 3]
      }
      for (let x = 0; x < width; x++) {
        const outIdx = row + x * 4
        tmp[outIdx] = sr * inv
        tmp[outIdx + 1] = sg * inv
        tmp[outIdx + 2] = sb * inv
        tmp[outIdx + 3] = sa * inv
        const addX = Math.min(width - 1, x + r + 1)
        const subX = Math.max(0, x - r)
        const aIdx = row + addX * 4
        const sIdx = row + subX * 4
        sr += cur[aIdx] - cur[sIdx]
        sg += cur[aIdx + 1] - cur[sIdx + 1]
        sb += cur[aIdx + 2] - cur[sIdx + 2]
        sa += cur[aIdx + 3] - cur[sIdx + 3]
      }
    }
    // Vertical pass
    for (let x = 0; x < width; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0
      for (let k = -r; k <= r; k++) {
        const cy = Math.max(0, Math.min(height - 1, k))
        const idx = (cy * width + x) * 4
        sr += tmp[idx]; sg += tmp[idx + 1]; sb += tmp[idx + 2]; sa += tmp[idx + 3]
      }
      for (let y = 0; y < height; y++) {
        const outIdx = (y * width + x) * 4
        cur[outIdx] = sr * inv
        cur[outIdx + 1] = sg * inv
        cur[outIdx + 2] = sb * inv
        cur[outIdx + 3] = sa * inv
        const addY = Math.min(height - 1, y + r + 1)
        const subY = Math.max(0, y - r)
        const aIdx = (addY * width + x) * 4
        const sIdx = (subY * width + x) * 4
        sr += tmp[aIdx] - tmp[sIdx]
        sg += tmp[aIdx + 1] - tmp[sIdx + 1]
        sb += tmp[aIdx + 2] - tmp[sIdx + 2]
        sa += tmp[aIdx + 3] - tmp[sIdx + 3]
      }
    }
  }
  return cur
}

/** Deterministic integer hash -> [-1, 1] matching WebGL2 shader hash for stable film grain */
function hashNoise(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0
  n = (n ^ (n >>> 13)) | 0
  n = Math.imul(n, 1274126177)
  n = (n ^ (n >>> 16)) >>> 0
  return (n / 2147483647.5) - 1
}

function sampleGrain2D(x: number, y: number, scale: number, roughness: number, seed: number): number {
  const gx = x / Math.max(0.4, scale)
  const gy = y / Math.max(0.4, scale)
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  const fx = gx - x0
  const fy = gy - y0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const n00 = hashNoise(x0, y0, seed)
  const n10 = hashNoise(x0 + 1, y0, seed)
  const n01 = hashNoise(x0, y0 + 1, seed)
  const n11 = hashNoise(x0 + 1, y0 + 1, seed)
  const smooth = lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy)
  const fine = hashNoise(Math.floor(gx * 1.9), Math.floor(gy * 1.9), seed + 97)
  return lerp(smooth, fine, clamp01(roughness / 100) * 0.55)
}

function applyColorBasic(buf: Float32Array, p: ColorBasicParams, strength: number) {
  const evMul = Math.pow(2, p.exposure)
  const bright = p.brightness / 200
  const contrast = 1 + p.contrast / 100
  const hl = p.highlights / 100
  const sh = p.shadows / 100
  const wh = p.whites / 100
  const bl = p.blacks / 100
  const temp = p.temperature / 100
  const tint = p.tint / 100
  const vib = p.vibrance / 100
  const sat = 1 + p.saturation / 100
  const hueShift = p.hue / 360

  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    let r = or * evMul + bright
    let g = og * evMul + bright
    let b = ob * evMul + bright

    // White balance (temperature & tint)
    r *= 1 + temp * 0.24 + tint * 0.08
    g *= 1 - tint * 0.14
    b *= 1 - temp * 0.24 + tint * 0.08

    // Highlights / Shadows / Whites / Blacks tonal recovery
    const luma = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b)
    const shMask = (1 - smoothstep(0.0, 0.55, luma)) * (1 - luma)
    const hlMask = smoothstep(0.45, 1.0, luma) * luma
    const blMask = 1 - smoothstep(0.0, 0.28, luma)
    const whMask = smoothstep(0.72, 1.0, luma)
    const toneDelta = sh * shMask * 0.45 + hl * hlMask * 0.42 + bl * blMask * 0.22 + wh * whMask * 0.22
    r += toneDelta
    g += toneDelta
    b += toneDelta

    // Contrast around mid-grey 0.5
    r = (r - 0.5) * contrast + 0.5
    g = (g - 0.5) * contrast + 0.5
    b = (b - 0.5) * contrast + 0.5

    r = clamp01(r); g = clamp01(g); b = clamp01(b)

    // Hue shift, Vibrance (protects saturated & skin tones), Saturation
    if (Math.abs(hueShift) > 1e-4) {
      let [h, s, l] = rgbToHsl(r, g, b)
      h = (h + hueShift + 1) % 1
      ;[r, g, b] = hslToRgb(h, s, l)
    }
    const maxC = Math.max(r, g, b)
    const minC = Math.min(r, g, b)
    const curSat = maxC - minC
    const l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const effSat = Math.max(0, sat + vib * (1 - curSat) * 0.85)
    r = clamp01(l2 + (r - l2) * effSat)
    g = clamp01(l2 + (g - l2) * effSat)
    b = clamp01(l2 + (b - l2) * effSat)

    buf[i] = lerp(or, r, strength)
    buf[i + 1] = lerp(og, g, strength)
    buf[i + 2] = lerp(ob, b, strength)
  }
}

function applyColorWheels(buf: Float32Array, p: ColorWheelsParams, strength: number) {
  const [lr, lg, lb] = wheelToRgbOffset(p.shadows.x, p.shadows.y)
  const [mr, mg, mb] = wheelToRgbOffset(p.midtones.x, p.midtones.y)
  const [hr, hg, hb] = wheelToRgbOffset(p.highlights.x, p.highlights.y)
  const liftL = p.shadows.luma / 220
  const midL = p.midtones.luma / 220
  const gainL = p.highlights.luma / 160

  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    const luma = 0.2126 * or + 0.7152 * og + 0.0722 * ob
    const wSh = (1 - smoothstep(0.0, 0.62, luma))
    const wHl = smoothstep(0.38, 1.0, luma)
    const wMid = Math.max(0, 1 - Math.abs(luma - 0.5) * 2)

    // Lift (shadows offset), Gamma (midtones power/offset), Gain (highlights multiplier)
    let r = or * (1 + gainL * wHl + hr * 0.55 * wHl) + (liftL + lr * 0.32) * wSh + (midL + mr * 0.34) * wMid
    let g = og * (1 + gainL * wHl + hg * 0.55 * wHl) + (liftL + lg * 0.32) * wSh + (midL + mg * 0.34) * wMid
    let b = ob * (1 + gainL * wHl + hb * 0.55 * wHl) + (liftL + lb * 0.32) * wSh + (midL + mb * 0.34) * wMid

    buf[i] = lerp(or, clamp01(r), strength)
    buf[i + 1] = lerp(og, clamp01(g), strength)
    buf[i + 2] = lerp(ob, clamp01(b), strength)
  }
}

function sampleCurve7(curve: readonly number[], t: number): number {
  const pos = clamp01(t) * 6
  const idx = Math.min(5, Math.floor(pos))
  const frac = pos - idx
  return curve[idx] + (curve[idx + 1] - curve[idx]) * frac
}

function applyHsl(buf: Float32Array, p: HslParams, strength: number) {
  const centers = HSL_BANDS.map(b => b.centerDeg / 360)
  const adjs = HSL_BANDS.map(b => p[b.key])
  const lumaSat = normalizeCurve7(p.lumaSat)
  const satSat = normalizeCurve7(p.satSat)
  const hasLumaSat = lumaSat.some(v => v !== 0)
  const hasSatSat = satSat.some(v => v !== 0)
  const anyActive = hasLumaSat || hasSatSat || adjs.some(a => a.hue !== 0 || a.saturation !== 0 || a.luminance !== 0)
  if (!anyActive) return

  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    let [h, s, l] = rgbToHsl(or, og, ob)
    if (s < 0.015) continue
    let dh = 0, ds = 0, dl = 0
    for (let k = 0; k < 8; k++) {
      let dist = Math.abs(h - centers[k])
      if (dist > 0.5) dist = 1 - dist
      if (dist < 0.14) {
        const w = 0.5 * (1 + Math.cos((dist / 0.14) * Math.PI))
        dh += adjs[k].hue * w
        ds += adjs[k].saturation * w
        dl += adjs[k].luminance * w
      }
    }
    const satWeight = smoothstep(0.02, 0.16, s)
    h = (h + (dh / 100) * (HSL_HUE_RANGE / 360) * satWeight + 1) % 1
    let satMul = 1 + (ds / 100) * satWeight
    if (hasLumaSat) {
      satMul *= Math.max(0, 1 + (sampleCurve7(lumaSat, l) / 100) * satWeight)
    }
    if (hasSatSat) {
      satMul *= Math.max(0, 1 + (sampleCurve7(satSat, s) / 100) * satWeight)
    }
    s = clamp01(s * satMul)
    l = clamp01(l + (dl / 220) * satWeight * (1 - Math.abs(l - 0.5) * 1.4))
    const [r, g, b] = hslToRgb(h, s, l)
    buf[i] = lerp(or, r, strength)
    buf[i + 1] = lerp(og, g, strength)
    buf[i + 2] = lerp(ob, b, strength)
  }
}

function applyToneCurve(buf: Float32Array, p: ToneCurveParams, strength: number) {
  const lut = tables(p.grade)
  if (!lut) return
  const [lr, lg, lb] = lut
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    const nr = lr[Math.round(clamp01(or) * 255)] / 255
    const ng = lg[Math.round(clamp01(og) * 255)] / 255
    const nb = lb[Math.round(clamp01(ob) * 255)] / 255
    buf[i] = lerp(or, nr, strength)
    buf[i + 1] = lerp(og, ng, strength)
    buf[i + 2] = lerp(ob, nb, strength)
  }
}

function applyDetail(buf: Float32Array, width: number, height: number, p: DetailParams, strength: number) {
  const hasClarity = Math.abs(p.clarity) > 0.5
  const hasTexture = Math.abs(p.texture) > 0.5
  const hasSharp = p.sharpenAmount > 0.5
  if (!hasClarity && !hasTexture && !hasSharp) return

  const clarityBlur = hasClarity ? boxBlurSeparable(buf, width, height, Math.max(3, Math.round(Math.min(width, height) * 0.015)), 2) : null
  const fineBlur = (hasTexture || hasSharp) ? boxBlurSeparable(buf, width, height, Math.max(1, Math.round(p.sharpenRadius)), 1) : null
  const cAmt = (p.clarity / 100) * 0.65
  const tAmt = (p.texture / 100) * 0.55
  const sAmt = (p.sharpenAmount / 100) * 1.15
  const thresh = p.sharpenThreshold / 255

  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    let r = or, g = og, b = ob
    const luma = 0.2126 * or + 0.7152 * og + 0.0722 * ob
    const midMask = 4 * luma * (1 - luma)

    if (clarityBlur) {
      r += (or - clarityBlur[i]) * cAmt * midMask
      g += (og - clarityBlur[i + 1]) * cAmt * midMask
      b += (ob - clarityBlur[i + 2]) * cAmt * midMask
    }
    if (fineBlur) {
      const dr = or - fineBlur[i]
      const dg = og - fineBlur[i + 1]
      const db = ob - fineBlur[i + 2]
      if (hasTexture) {
        r += dr * tAmt
        g += dg * tAmt
        b += db * tAmt
      }
      if (hasSharp) {
        const diffL = Math.abs(0.2126 * dr + 0.7152 * dg + 0.0722 * db)
        if (diffL > thresh) {
          r += dr * sAmt
          g += dg * sAmt
          b += db * sAmt
        }
      }
    }
    buf[i] = lerp(or, clamp01(r), strength)
    buf[i + 1] = lerp(og, clamp01(g), strength)
    buf[i + 2] = lerp(ob, clamp01(b), strength)
  }
}

function applyLut(buf: Float32Array, lut: ParsedCubeLut | undefined, strength: number) {
  if (!lut) return
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    const [nr, ng, nb] = evaluateCubeLut(lut, or, og, ob)
    buf[i] = lerp(or, nr, strength)
    buf[i + 1] = lerp(og, ng, strength)
    buf[i + 2] = lerp(ob, nb, strength)
  }
}

function applyBlur(buf: Float32Array, width: number, height: number, p: BlurParams, strength: number) {
  if (p.radius <= 0.1) return
  const scaleFactor = Math.max(width, height) / 1000
  const pxRadius = Math.max(1, Math.min(48, Math.round(p.radius * Math.max(0.6, scaleFactor))))

  if (p.mode === 'directional') {
    const rad = (p.angle * Math.PI) / 180
    const dx = Math.cos(rad)
    const dy = Math.sin(rad)
    const taps = Math.max(5, Math.min(25, Math.round(p.quality * 4 + 3)))
    const copy = new Float32Array(buf)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4
        if (copy[idx + 3] <= 0) continue
        let sr = 0, sg = 0, sb = 0, sw = 0
        for (let t = 0; t < taps; t++) {
          const offset = ((t / (taps - 1)) - 0.5) * 2 * pxRadius
          const sx = Math.max(0, Math.min(width - 1, Math.round(x + dx * offset)))
          const sy = Math.max(0, Math.min(height - 1, Math.round(y + dy * offset)))
          const si = (sy * width + sx) * 4
          const w = copy[si + 3]
          sr += copy[si] * w; sg += copy[si + 1] * w; sb += copy[si + 2] * w; sw += w
        }
        if (sw > 1e-5) {
          buf[idx] = lerp(copy[idx], sr / sw, strength)
          buf[idx + 1] = lerp(copy[idx + 1], sg / sw, strength)
          buf[idx + 2] = lerp(copy[idx + 2], sb / sw, strength)
        }
      }
    }
    return
  }

  const blurred = boxBlurSeparable(buf, width, height, pxRadius, Math.min(3, Math.max(1, Math.round(p.quality * 0.6))))

  if (p.mode === 'gaussian') {
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] <= 0) continue
      buf[i] = lerp(buf[i], blurred[i], strength)
      buf[i + 1] = lerp(buf[i + 1], blurred[i + 1], strength)
      buf[i + 2] = lerp(buf[i + 2], blurred[i + 2], strength)
    }
    return
  }

  // Tilt-shift or Radial focus mask
  const mx = (p.x1 + p.x2) * 0.5
  const my = (p.y1 + p.y2) * 0.5
  const vx = p.x2 - p.x1
  const vy = p.y2 - p.y1
  const segLen = Math.max(0.02, Math.hypot(vx, vy))
  const ux = vx / segLen
  const uy = vy / segLen
  const halfBand = segLen * 0.5
  const feather = Math.max(0.04, p.feather)

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width
      const idx = (y * width + x) * 4
      if (buf[idx + 3] <= 0) continue
      let dist = 0
      if (p.mode === 'tiltShift') {
        // Perpendicular distance from the center axis along (p1->p2) defines blur transition
        dist = Math.abs((nx - mx) * ux + (ny - my) * uy)
      } else {
        // Radial distance from center (mx, my)
        const aspect = width / Math.max(1, height)
        dist = Math.hypot((nx - mx) * aspect, ny - my)
      }
      let mask = smoothstep(halfBand * 0.45, halfBand * 0.45 + feather, dist)
      if (p.invert) mask = 1 - mask
      const mixT = mask * strength
      buf[idx] = lerp(buf[idx], blurred[idx], mixT)
      buf[idx + 1] = lerp(buf[idx + 1], blurred[idx + 1], mixT)
      buf[idx + 2] = lerp(buf[idx + 2], blurred[idx + 2], mixT)
    }
  }
}

function applyLens(buf: Float32Array, width: number, height: number, p: LensParams, strength: number) {
  // 1. Barrel / Pincushion radial lens distortion (bilinear resampling)
  if (Math.abs(p.distortion) > 0.25) {
    const copy = new Float32Array(buf)
    const k = (p.distortion / 100) * 0.42 * strength
    const scale = p.autoScale && k > 0 ? 1 / (1 + k * 0.88) : p.autoScale && k < 0 ? 1 / (1 + k * 0.45) : 1
    const cx = width * 0.5
    const cy = height * 0.5
    const norm = Math.hypot(cx, cy)

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = ((x + 0.5 - cx) / norm) * scale
        const dy = ((y + 0.5 - cy) / norm) * scale
        const r2 = dx * dx + dy * dy
        const factor = 1 + k * r2
        const sx = cx + dx * factor * norm - 0.5
        const sy = cy + dy * factor * norm - 0.5
        const outIdx = (y * width + x) * 4

        if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) {
          buf[outIdx] = 0; buf[outIdx + 1] = 0; buf[outIdx + 2] = 0; buf[outIdx + 3] = 0
          continue
        }
        const x0 = Math.floor(sx), y0 = Math.floor(sy)
        const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1)
        const fx = sx - x0, fy = sy - y0
        const i00 = (y0 * width + x0) * 4
        const i10 = (y0 * width + x1) * 4
        const i01 = (y1 * width + x0) * 4
        const i11 = (y1 * width + x1) * 4
        for (let c = 0; c < 4; c++) {
          const top = lerp(copy[i00 + c], copy[i10 + c], fx)
          const bot = lerp(copy[i01 + c], copy[i11 + c], fx)
          buf[outIdx + c] = lerp(top, bot, fy)
        }
      }
    }
  }

  // 2. Vignette
  if (Math.abs(p.vignetteAmount) > 0.25) {
    const amt = (p.vignetteAmount / 100) * strength
    const mid = 0.2 + (p.vignetteMidpoint / 100) * 0.75
    const feather = Math.max(0.08, (p.vignetteFeather / 100) * 0.78)
    const round = p.vignetteRoundness / 100
    const aspect = width / Math.max(1, height)
    const rx = lerp(1, aspect > 1 ? aspect : 1, Math.max(0, round))
    const ry = lerp(1, aspect < 1 ? 1 / aspect : 1, Math.max(0, round))

    for (let y = 0; y < height; y++) {
      const ny = ((y + 0.5) / height) * 2 - 1
      for (let x = 0; x < width; x++) {
        const nx = ((x + 0.5) / width) * 2 - 1
        const idx = (y * width + x) * 4
        if (buf[idx + 3] <= 0) continue
        const dist = Math.hypot(nx * rx, ny * ry) * 0.72
        const vig = smoothstep(mid - feather * 0.5, mid + feather * 0.85, dist)
        const mul = amt < 0 ? Math.max(0, 1 + amt * vig) : 1 + amt * vig * 0.65
        buf[idx] = clamp01(buf[idx] * mul)
        buf[idx + 1] = clamp01(buf[idx + 1] * mul)
        buf[idx + 2] = clamp01(buf[idx + 2] * mul)
      }
    }
  }
}

function applyOptics(buf: Float32Array, width: number, height: number, p: OpticsParams, strength: number) {
  const scaleFactor = Math.max(0.6, Math.max(width, height) / 1000)

  // 1. Optical Diffusion (Pro-Mist)
  if (p.diffusionAmount > 0.5) {
    const diffBlur = boxBlurSeparable(buf, width, height, Math.max(2, Math.round(p.diffusionRadius * scaleFactor)), 2)
    const amt = (p.diffusionAmount / 100) * 0.55 * strength
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] <= 0) continue
      const sr = 1 - (1 - buf[i]) * (1 - diffBlur[i] * 0.82)
      const sg = 1 - (1 - buf[i + 1]) * (1 - diffBlur[i + 1] * 0.82)
      const sb = 1 - (1 - buf[i + 2]) * (1 - diffBlur[i + 2] * 0.82)
      buf[i] = lerp(buf[i], sr, amt)
      buf[i + 1] = lerp(buf[i + 1], sg, amt)
      buf[i + 2] = lerp(buf[i + 2], sb, amt)
    }
  }

  // 2. Highlight Glow / Bloom
  if (p.glowAmount > 0.5) {
    const hi = new Float32Array(buf.length)
    const thresh = p.glowThreshold / 100
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] <= 0) continue
      const luma = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2]
      const w = smoothstep(thresh - 0.12, Math.min(1, thresh + 0.18), luma)
      hi[i] = buf[i] * w
      hi[i + 1] = buf[i + 1] * w
      hi[i + 2] = buf[i + 2] * w
      hi[i + 3] = 1
    }
    const glowBlur = boxBlurSeparable(hi, width, height, Math.max(2, Math.round(p.glowRadius * scaleFactor)), 2)
    const gAmt = (p.glowAmount / 100) * 0.95 * strength
    const warm = p.glowWarmth / 100
    const wr = 1 + warm * 0.35
    const wg = 1 + warm * 0.06
    const wb = 1 - warm * 0.35

    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] <= 0) continue
      buf[i] = clamp01(1 - (1 - buf[i]) * (1 - clamp01(glowBlur[i] * gAmt * wr)))
      buf[i + 1] = clamp01(1 - (1 - buf[i + 1]) * (1 - clamp01(glowBlur[i + 1] * gAmt * wg)))
      buf[i + 2] = clamp01(1 - (1 - buf[i + 2]) * (1 - clamp01(glowBlur[i + 2] * gAmt * wb)))
    }
  }
}

function applyGradient(buf: Float32Array, width: number, height: number, p: GradientParams, strength: number) {
  const vx = p.x2 - p.x1
  const vy = p.y2 - p.y1
  const len2 = Math.max(1e-4, vx * vx + vy * vy)
  const [tr, tg, tb] = wheelToRgbOffset(p.colorX, p.colorY)
  const cr = clamp01(0.5 + tr * 1.15)
  const cg = clamp01(0.5 + tg * 1.15)
  const cb = clamp01(0.5 + tb * 1.15)
  const colorMix = (p.colorAmount / 100) * strength
  const expMul = Math.pow(2, p.exposure)
  const falloff = Math.max(0.15, p.falloff)

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width
      const idx = (y * width + x) * 4
      if (buf[idx + 3] <= 0) continue
      const proj = ((nx - p.x1) * vx + (ny - p.y1) * vy) / len2
      // 1 at start (x1,y1), 0 at end (x2,y2)
      const rawT = clamp01(1 - proj)
      const mask = Math.pow(rawT, 1 / (falloff * 1.5))
      if (mask <= 1e-4) continue

      const or = buf[idx], og = buf[idx + 1], ob = buf[idx + 2]
      const eWeight = mask * strength
      let r = clamp01(lerp(or, or * expMul, eWeight))
      let g = clamp01(lerp(og, og * expMul, eWeight))
      let b = clamp01(lerp(ob, ob * expMul, eWeight))

      if (colorMix > 1e-4) {
        let br = cr, bg = cg, bb = cb
        if (p.blendMode === 'softLight') {
          br = r < 0.5 ? 2 * r * cr + r * r * (1 - 2 * cr) : 2 * r * (1 - cr) + Math.sqrt(r) * (2 * cr - 1)
          bg = g < 0.5 ? 2 * g * cg + g * g * (1 - 2 * cg) : 2 * g * (1 - cg) + Math.sqrt(g) * (2 * cg - 1)
          bb = b < 0.5 ? 2 * b * cb + b * b * (1 - 2 * cb) : 2 * b * (1 - cb) + Math.sqrt(b) * (2 * cb - 1)
        } else if (p.blendMode === 'screen') {
          br = 1 - (1 - r) * (1 - cr)
          bg = 1 - (1 - g) * (1 - cg)
          bb = 1 - (1 - b) * (1 - cb)
        } else if (p.blendMode === 'multiply') {
          br = r * cr
          bg = g * cg
          bb = b * cb
        }
        const cm = mask * colorMix
        r = clamp01(lerp(r, br, cm))
        g = clamp01(lerp(g, bg, cm))
        b = clamp01(lerp(b, bb, cm))
      }
      buf[idx] = r; buf[idx + 1] = g; buf[idx + 2] = b
    }
  }
}

function applyFilm(buf: Float32Array, width: number, height: number, p: FilmParams, strength: number) {
  const evMul = Math.pow(2, p.exposure)
  const temp = p.temperature / 100
  const tint = p.tint / 100
  const contrast = 1 + p.contrast / 115
  const sat = 1 + p.saturation / 100
  const vintage = p.vintage / 100

  // 1. Optional Halation pass (warm reddish-orange light scatter around high-contrast highlights)
  let halationBlur: Float32Array | null = null
  if (p.halationAmount > 0.5 && p.profile !== 'irHighContrastBw') {
    const hi = new Float32Array(buf.length)
    const th = p.halationThreshold / 100
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] <= 0) continue
      const luma = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2]
      const w = smoothstep(th - 0.08, Math.min(1, th + 0.14), luma)
      hi[i] = buf[i] * w
      hi[i + 1] = buf[i + 1] * w * 0.36
      hi[i + 2] = buf[i + 2] * w * 0.10
      hi[i + 3] = 1
    }
    const scaleFactor = Math.max(0.6, Math.max(width, height) / 1000)
    halationBlur = boxBlurSeparable(hi, width, height, Math.max(2, Math.round(p.halationRadius * scaleFactor)), 2)
  }
  const halAmt = (p.halationAmount / 100) * 0.72

  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] <= 0) continue
    const or = buf[i], og = buf[i + 1], ob = buf[i + 2]
    let r = or * evMul * (1 + temp * 0.22 + tint * 0.07)
    let g = og * evMul * (1 - tint * 0.12)
    let b = ob * evMul * (1 - temp * 0.22 + tint * 0.07)

    // Filmic S-curve shoulder roll-off
    const filmCurve = (x: number) => {
      const c = clamp01((x - 0.5) * contrast + 0.5)
      // Gentle shoulder compression + toe lift
      const s = c * c * (3 - 2 * c)
      return lerp(c, s, 0.26 + vintage * 0.24)
    }
    r = filmCurve(r); g = filmCurve(g); b = filmCurve(b)

    // Profile-specific colorimetry (explicitly original IR film models, not commercial stock claims)
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if (p.profile === 'irWarmNegative') {
      r = clamp01(r * 1.04 + 0.018 * luma)
      g = clamp01(g * 1.00 + 0.008 * (1 - luma))
      b = clamp01(b * 0.94 + 0.036 * (1 - luma))
    } else if (p.profile === 'irCoolTungsten') {
      r = clamp01(r * 0.94 + 0.015 * luma)
      g = clamp01(g * 1.02 + 0.022 * (1 - luma))
      b = clamp01(b * 1.06 + 0.032 * (1 - luma))
    } else if (p.profile === 'irDaylightPrint') {
      r = clamp01(r * 1.02 + 0.008)
      g = clamp01(g * 1.01 + 0.004)
      b = clamp01(b * 0.98 + 0.006 * (1 - luma))
    } else if (p.profile === 'irFadedMatte') {
      const lift = 0.065 + vintage * 0.055
      r = clamp01(lift + r * (0.91 - lift) + 0.014)
      g = clamp01(lift + g * (0.90 - lift) + 0.008)
      b = clamp01(lift + b * (0.89 - lift) + 0.018)
    } else if (p.profile === 'irHighContrastBw') {
      // Classic yellow-filter monochrome luma weights
      const mono = clamp01(0.32 * r + 0.58 * g + 0.10 * b)
      const punch = clamp01((mono - 0.5) * 1.24 + 0.5)
      r = punch; g = punch; b = punch
    } else if (p.profile === 'irSoftPortrait') {
      r = clamp01(r * 1.03 + 0.012)
      g = clamp01(g * 0.995 + 0.008)
      b = clamp01(b * 0.97 + 0.015 * (1 - luma))
    }

    // Vintage toe fade
    if (vintage > 0.01 && p.profile !== 'irFadedMatte') {
      const toe = vintage * 0.055
      r = lerp(r, toe + r * (1 - toe * 1.4), 0.85)
      g = lerp(g, toe + g * (1 - toe * 1.4), 0.85)
      b = lerp(b, toe * 1.15 + b * (1 - toe * 1.4), 0.85)
    }

    // Saturation
    if (p.profile !== 'irHighContrastBw') {
      const l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b
      r = clamp01(l2 + (r - l2) * sat)
      g = clamp01(l2 + (g - l2) * sat)
      b = clamp01(l2 + (b - l2) * sat)
    }

    // Add Halation scatter
    if (halationBlur) {
      r = clamp01(r + halationBlur[i] * halAmt)
      g = clamp01(g + halationBlur[i + 1] * halAmt)
      b = clamp01(b + halationBlur[i + 2] * halAmt)
    }

    buf[i] = lerp(or, r, strength)
    buf[i + 1] = lerp(og, g, strength)
    buf[i + 2] = lerp(ob, b, strength)
  }
}

function applyGrain(buf: Float32Array, width: number, height: number, p: GrainParams, strength: number) {
  if (p.amount <= 0.1 && p.sharpen <= 0.1) return

  // Optional edge-aware micro-sharpen (Renoiser style)
  if (p.sharpen > 0.5) {
    const blur1 = boxBlurSeparable(buf, width, height, 1, 1)
    const sAmt = (p.sharpen / 100) * 0.65 * strength
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] <= 0) continue
      buf[i] = clamp01(buf[i] + (buf[i] - blur1[i]) * sAmt)
      buf[i + 1] = clamp01(buf[i + 1] + (buf[i + 1] - blur1[i + 1]) * sAmt)
      buf[i + 2] = clamp01(buf[i + 2] + (buf[i + 2] - blur1[i + 2]) * sAmt)
    }
  }

  if (p.amount <= 0.1) return
  const master = (p.amount / 100) * 0.24 * strength
  const baseScale = Math.max(0.5, p.size) * Math.max(0.75, Math.max(width, height) / 1100)
  const rScale = baseScale * (p.redSize / 100)
  const gScale = baseScale * (p.greenSize / 100)
  const bScale = baseScale * (p.blueSize / 100)
  const rAmp = master * (p.redAmount / 100)
  const gAmp = master * (p.greenAmount / 100)
  const bAmp = master * (p.blueAmount / 100)
  const wSh = p.shadowsWeight / 100
  const wMid = p.midtonesWeight / 100
  const wHl = p.highlightsWeight / 100
  const seed = Math.round(p.seed) || 1337

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      if (buf[idx + 3] <= 0) continue
      const r = buf[idx], g = buf[idx + 1], b = buf[idx + 2]
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const shMask = 1 - smoothstep(0.0, 0.45, luma)
      const hlMask = smoothstep(0.55, 1.0, luma)
      const midMask = Math.max(0, 1 - shMask - hlMask)
      const lumWeight = shMask * wSh + midMask * wMid + hlMask * wHl

      if (p.monochrome) {
        const n = sampleGrain2D(x, y, baseScale, p.roughness, seed) * master * lumWeight
        buf[idx] = clamp01(r + n)
        buf[idx + 1] = clamp01(g + n)
        buf[idx + 2] = clamp01(b + n)
      } else {
        const nr = sampleGrain2D(x, y, rScale, p.roughness, seed + 11) * rAmp * lumWeight
        const ng = sampleGrain2D(x, y, gScale, p.roughness, seed + 37) * gAmp * lumWeight
        const nb = sampleGrain2D(x, y, bScale, p.roughness, seed + 71) * bAmp * lumWeight
        buf[idx] = clamp01(r + nr)
        buf[idx + 1] = clamp01(g + ng)
        buf[idx + 2] = clamp01(b + nb)
      }
    }
  }
}

/**
 * Execute the full ordered non-destructive effect chain on an RGBA8 Uint8ClampedArray in-place or out-of-place.
 * Returns a fresh or reused output Uint8ClampedArray (same length as src).
 */
export function runCpuEffectChain(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  effects: readonly AnyEffectNode[],
  lutRegistry?: LutRegistry,
  out?: Uint8ClampedArray
): Uint8ClampedArray {
  const target = out && out.length === src.length ? out : new Uint8ClampedArray(src.length)
  const active = effects.filter(e => e.enabled && e.strength > 0)
  if (!active.length) {
    if (target !== src) target.set(src)
    return target
  }

  const floatBuf = new Float32Array(src.length)
  for (let i = 0; i < src.length; i += 4) {
    floatBuf[i] = src[i] / 255
    floatBuf[i + 1] = src[i + 1] / 255
    floatBuf[i + 2] = src[i + 2] / 255
    floatBuf[i + 3] = src[i + 3] / 255
  }

  for (const node of active) {
    const s = clamp01(node.strength / 100)
    switch (node.type) {
      case 'colorBasic':
        applyColorBasic(floatBuf, node.params, s)
        break
      case 'colorWheels':
        applyColorWheels(floatBuf, node.params, s)
        break
      case 'hsl':
        applyHsl(floatBuf, node.params, s)
        break
      case 'toneCurve':
        applyToneCurve(floatBuf, node.params, s)
        break
      case 'detail':
        applyDetail(floatBuf, width, height, node.params, s)
        break
      case 'lut':
        if (node.params.lutId && lutRegistry) {
          applyLut(floatBuf, lutRegistry.get(node.params.lutId), s)
        }
        break
      case 'blur':
        applyBlur(floatBuf, width, height, node.params, s)
        break
      case 'lens':
        applyLens(floatBuf, width, height, node.params, s)
        break
      case 'optics':
        applyOptics(floatBuf, width, height, node.params, s)
        break
      case 'gradient':
        applyGradient(floatBuf, width, height, node.params, s)
        break
      case 'film':
        applyFilm(floatBuf, width, height, node.params, s)
        break
      case 'grain':
        applyGrain(floatBuf, width, height, node.params, s)
        break
    }
  }

  for (let i = 0; i < floatBuf.length; i += 4) {
    const a = Math.round(clamp01(floatBuf[i + 3]) * 255)
    if (a === 0 && src[i + 3] === 0) {
      // Strictly preserve untouched transparent pixel RGB
      target[i] = src[i]
      target[i + 1] = src[i + 1]
      target[i + 2] = src[i + 2]
      target[i + 3] = 0
    } else {
      target[i] = Math.round(clamp255(floatBuf[i] * 255))
      target[i + 1] = Math.round(clamp255(floatBuf[i + 1] * 255))
      target[i + 2] = Math.round(clamp255(floatBuf[i + 2] * 255))
      target[i + 3] = a
    }
  }
  return target
}
