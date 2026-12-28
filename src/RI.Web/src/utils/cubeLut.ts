import { tr as ui } from './uiLanguage.ts'
/**
 * Standard Adobe .cube 1D & 3D LUT parser, validator, and trilinear evaluator.
 * Pure TypeScript (zero DOM/React dependencies) so both Image Editor and future Video Editor
 * as well as Node unit tests can share the exact same LUT specification.
 */

export const MAX_CUBE_LUT_BYTES = 8 * 1024 * 1024 // 8 MiB safety guard
export const MAX_LUT_1D_SIZE = 65536
export const MAX_LUT_3D_SIZE = 65

export interface ParsedCubeLut {
  title: string
  kind: '1d' | '3d'
  size: number
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  /** Interleaved RGB float values in [0, 1] (length = size*3 for 1D, size^3*3 for 3D) */
  data: Float32Array
  /** Packed RGBA Uint8Array ready for WebGL2 TEXTURE_3D / TEXTURE_2D upload */
  rgba8: Uint8Array
}

function parseTriplet(tokens: string[], lineNo: number): [number, number, number] {
  if (tokens.length < 3) throw new Error(ui("LUT 第 {} 行缺少 RGB 数值", lineNo))
  const r = Number(tokens[0])
  const g = Number(tokens[1])
  const b = Number(tokens[2])
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    throw new Error(ui("LUT 第 {} 行存在非法数值", lineNo))
  }
  return [r, g, b]
}

export function parseCubeLut(rawText: string, fallbackName = 'Custom LUT'): ParsedCubeLut {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error(ui("LUT 文件内容为空"))
  }
  if (rawText.length > MAX_CUBE_LUT_BYTES) {
    throw new Error(ui("LUT 文件超过 8 MiB 大小上限"))
  }

  let title = fallbackName
  let size1d = 0
  let size3d = 0
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  const values: number[] = []

  const lines = rawText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    let line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    const commentIdx = line.indexOf('#')
    if (commentIdx >= 0) line = line.slice(0, commentIdx).trim()
    if (!line) continue

    const parts = line.split(/\s+/)
    const head = parts[0].toUpperCase()
    if (head === 'TITLE') {
      const m = line.match(/^TITLE\s+"([^"]*)"/i)
      title = (m ? m[1] : line.slice(5).trim().replace(/^"|"$/g, '')) || fallbackName
      continue
    }
    if (head === 'LUT_1D_SIZE') {
      const n = Number(parts[1])
      if (!Number.isInteger(n) || n < 2 || n > MAX_LUT_1D_SIZE) {
        throw new Error(ui("无效的 LUT_1D_SIZE（第 {} 行，允许 2..{}）", lineNo, MAX_LUT_1D_SIZE))
      }
      size1d = n
      continue
    }
    if (head === 'LUT_3D_SIZE') {
      const n = Number(parts[1])
      if (!Number.isInteger(n) || n < 2 || n > MAX_LUT_3D_SIZE) {
        throw new Error(ui("无效的 LUT_3D_SIZE（第 {} 行，允许 2..{}）", lineNo, MAX_LUT_3D_SIZE))
      }
      size3d = n
      continue
    }
    if (head === 'DOMAIN_MIN') {
      domainMin = parseTriplet(parts.slice(1), lineNo)
      continue
    }
    if (head === 'DOMAIN_MAX') {
      domainMax = parseTriplet(parts.slice(1), lineNo)
      continue
    }
    if (head === 'LUT_1D_INPUT_RANGE' || head === 'LUT_3D_INPUT_RANGE') {
      const lo = Number(parts[1])
      const hi = Number(parts[2])
      if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
        domainMin = [lo, lo, lo]
        domainMax = [hi, hi, hi]
      }
      continue
    }

    const [r, g, b] = parseTriplet(parts, lineNo)
    values.push(r, g, b)
  }

  if (size1d > 0 && size3d > 0) {
    throw new Error(ui("暂不支持同时包含 1D 与 3D 表的混合 .cube 文件"))
  }
  if (size1d === 0 && size3d === 0) {
    throw new Error(ui("缺少 LUT_1D_SIZE 或 LUT_3D_SIZE 声明"))
  }
  for (let c = 0; c < 3; c++) {
    if (domainMax[c] <= domainMin[c]) {
      throw new Error(ui("LUT DOMAIN_MAX 必须大于 DOMAIN_MIN"))
    }
  }

  const kind: '1d' | '3d' = size3d > 0 ? '3d' : '1d'
  const size = kind === '3d' ? size3d : size1d
  const expectedEntries = kind === '3d' ? size * size * size : size
  if (values.length !== expectedEntries * 3) {
    throw new Error(ui("LUT 数据行数不匹配：期望 {} 行，实际 {} 行", expectedEntries, Math.floor(values.length / 3)))
  }

  const data = new Float32Array(values.length)
  const rgba8 = new Uint8Array(expectedEntries * 4)
  for (let idx = 0; idx < expectedEntries; idx++) {
    const o3 = idx * 3
    const o4 = idx * 4
    const r = Math.max(0, Math.min(1, values[o3]))
    const g = Math.max(0, Math.min(1, values[o3 + 1]))
    const b = Math.max(0, Math.min(1, values[o3 + 2]))
    data[o3] = r
    data[o3 + 1] = g
    data[o3 + 2] = b
    rgba8[o4] = Math.round(r * 255)
    rgba8[o4 + 1] = Math.round(g * 255)
    rgba8[o4 + 2] = Math.round(b * 255)
    rgba8[o4 + 3] = 255
  }

  return { title, kind, size, domainMin, domainMax, data, rgba8 }
}

/**
 * Exact trilinear (3D) or linear (1D) LUT lookup matching WebGL2 TEXTURE_3D / TEXTURE_2D hardware sampling.
 * Input & output channels are normalized in [0, 1].
 * Adobe .cube 3D layout: R varies fastest, then G, then B -> index = (b * size + g) * size + r.
 */
export function evaluateCubeLut(
  lut: ParsedCubeLut,
  rIn: number,
  gIn: number,
  bIn: number
): [number, number, number] {
  const nr = Math.max(0, Math.min(1, (rIn - lut.domainMin[0]) / (lut.domainMax[0] - lut.domainMin[0])))
  const ng = Math.max(0, Math.min(1, (gIn - lut.domainMin[1]) / (lut.domainMax[1] - lut.domainMin[1])))
  const nb = Math.max(0, Math.min(1, (bIn - lut.domainMin[2]) / (lut.domainMax[2] - lut.domainMin[2])))
  const maxIdx = lut.size - 1

  if (lut.kind === '1d') {
    const sample1d = (v: number, ch: number) => {
      const pos = v * maxIdx
      const i0 = Math.floor(pos)
      const i1 = Math.min(maxIdx, i0 + 1)
      const t = pos - i0
      const a = lut.data[i0 * 3 + ch]
      const b = lut.data[i1 * 3 + ch]
      return a + (b - a) * t
    }
    return [sample1d(nr, 0), sample1d(ng, 1), sample1d(nb, 2)]
  }

  const s = lut.size
  const rx = nr * maxIdx
  const gx = ng * maxIdx
  const bx = nb * maxIdx

  const r0 = Math.floor(rx), r1 = Math.min(maxIdx, r0 + 1), fr = rx - r0
  const g0 = Math.floor(gx), g1 = Math.min(maxIdx, g0 + 1), fg = gx - g0
  const b0 = Math.floor(bx), b1 = Math.min(maxIdx, b0 + 1), fb = bx - b0

  const idx = (ri: number, gi: number, bi: number) => ((bi * s + gi) * s + ri) * 3
  const i000 = idx(r0, g0, b0)
  const i100 = idx(r1, g0, b0)
  const i010 = idx(r0, g1, b0)
  const i110 = idx(r1, g1, b0)
  const i001 = idx(r0, g0, b1)
  const i101 = idx(r1, g0, b1)
  const i011 = idx(r0, g1, b1)
  const i111 = idx(r1, g1, b1)

  const d = lut.data
  const out: [number, number, number] = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    const c00 = d[i000 + c] + (d[i100 + c] - d[i000 + c]) * fr
    const c10 = d[i010 + c] + (d[i110 + c] - d[i010 + c]) * fr
    const c01 = d[i001 + c] + (d[i101 + c] - d[i001 + c]) * fr
    const c11 = d[i011 + c] + (d[i111 + c] - d[i011 + c]) * fr
    const c0 = c00 + (c10 - c00) * fg
    const c1 = c01 + (c11 - c01) * fg
    out[c] = c0 + (c1 - c0) * fb
  }
  return out
}

/** Utility to synthesize a valid 3D .cube LUT string (great for tests & export) */
export function buildCubeLut3D(
  title: string,
  size: number,
  mapper: (r: number, g: number, b: number) => [number, number, number]
): string {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0']
  const denom = Math.max(1, size - 1)
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const [ro, go, bo] = mapper(r / denom, g / denom, b / denom)
        lines.push(`${ro.toFixed(6)} ${go.toFixed(6)} ${bo.toFixed(6)}`)
      }
    }
  }
  return lines.join('\n')
}
