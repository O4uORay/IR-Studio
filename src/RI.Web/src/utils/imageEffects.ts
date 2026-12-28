import { identityGrade, validGrade, type Grade } from './imageGrade.ts'

/**
 * Non-destructive effect chain data model & geometry specification for IR Studio Pro Image Editor.
 * Pure, serializable, framework-agnostic design intended to be directly reused by future Video Editor.
 */

export interface PixelCropRect {
  /** Integer pixel coordinates in the oriented (post-90° rotate & flip) image space */
  x: number
  y: number
  width: number
  height: number
}

export type EffectType =
  | 'colorBasic'
  | 'colorWheels'
  | 'hsl'
  | 'toneCurve'
  | 'detail'
  | 'lut'
  | 'blur'
  | 'lens'
  | 'optics'
  | 'gradient'
  | 'film'
  | 'grain'

export interface ColorBasicParams {
  exposure: number      // -4.0 .. +4.0 EV
  brightness: number    // -100 .. +100
  contrast: number      // -100 .. +100
  highlights: number    // -100 .. +100
  shadows: number       // -100 .. +100
  whites: number        // -100 .. +100
  blacks: number        // -100 .. +100
  temperature: number   // -100 .. +100 (cool blue <-> warm amber)
  tint: number          // -100 .. +100 (green <-> magenta)
  vibrance: number      // -100 .. +100
  saturation: number    // -100 .. +100
  hue: number           // -180 .. +180 degrees
}

export interface WheelTone {
  /** Hue/chroma offset on unit color wheel: x, y in [-1, 1] */
  x: number
  y: number
  /** Luma offset in [-100, 100] */
  luma: number
}

export interface ColorWheelsParams {
  shadows: WheelTone     // Lift
  midtones: WheelTone    // Gamma
  highlights: WheelTone  // Gain
}

/** 8 standard photographic hue bands: Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta */
export const HSL_BANDS = [
  { key: 'red', label: '红', centerDeg: 0, color: '#ef4444' },
  { key: 'orange', label: '橙', centerDeg: 32, color: '#f97316' },
  { key: 'yellow', label: '黄', centerDeg: 60, color: '#eab308' },
  { key: 'green', label: '绿', centerDeg: 120, color: '#22c55e' },
  { key: 'aqua', label: '青', centerDeg: 180, color: '#06b6d4' },
  { key: 'blue', label: '蓝', centerDeg: 228, color: '#3b82f6' },
  { key: 'purple', label: '紫', centerDeg: 278, color: '#8b5cf6' },
  { key: 'magenta', label: '品红', centerDeg: 324, color: '#ec4899' }
] as const

export type HslBandKey = typeof HSL_BANDS[number]['key']

export interface HslBandAdjustment {
  hue: number        // -100 .. +100 (±30 deg shift)
  saturation: number // -100 .. +100
  luminance: number  // -100 .. +100
}

export type Curve7 = [number, number, number, number, number, number, number]

export const ZERO_CURVE_7: Curve7 = [0, 0, 0, 0, 0, 0, 0]

export function normalizeCurve7(arr?: readonly number[] | null): Curve7 {
  if (!Array.isArray(arr) || arr.length !== 7) return [0, 0, 0, 0, 0, 0, 0]
  return [
    clampCurveVal(arr[0]),
    clampCurveVal(arr[1]),
    clampCurveVal(arr[2]),
    clampCurveVal(arr[3]),
    clampCurveVal(arr[4]),
    clampCurveVal(arr[5]),
    clampCurveVal(arr[6])
  ]
}

function clampCurveVal(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0
  return Math.max(-100, Math.min(100, Math.round(v)))
}

export type HslParams = Record<HslBandKey, HslBandAdjustment> & {
  /** Real 7-band Luma vs Saturation curve (-100..+100 across blacks -> shadows -> midtones -> highlights) */
  lumaSat?: Curve7
  /** Real 7-band Saturation vs Saturation curve (-100..+100 across muted -> vivid colors) */
  satSat?: Curve7
}

export const HSL_HUE_RANGE = 32

/** A midtone at half saturation leaves room for the entire x0..x2 gain.
 * At each band center include the overlapping bands and the middle curve stops.
 * This is a color reference for this filter, independent of the source frame.
 */
export function hslReference(p: HslParams, key: HslBandKey) {
  const center = HSL_BANDS.find(b => b.key === key)!.centerDeg
  let rotation = 0, gain = 0, lightness = 0
  for (const band of HSL_BANDS) {
    const d = Math.abs(center - band.centerDeg) / 360
    const distance = Math.min(d, 1 - d)
    if (distance >= .14) continue
    const weight = (1 + Math.cos(Math.PI * distance / .14)) / 2
    const adjustment = p[band.key]
    rotation += weight * adjustment.hue
    gain += weight * adjustment.saturation
    lightness += weight * adjustment.luminance
  }
  const hue = ((center + rotation * HSL_HUE_RANGE / 100) % 360 + 360) % 360
  const multiplier = (1 + normalizeCurve7(p.lumaSat)[3] / 100) * (1 + normalizeCurve7(p.satSat)[3] / 100)
  const sat = Math.min(100, Math.max(0, (50 + gain / 2) * multiplier))
  const lum = Math.min(100, Math.max(0, 50 + lightness * 100 / 220))
  return { hue, sat, lum, tint: `hsl(${hue} ${sat}% ${lum}%)` }
}

export interface ToneCurveParams {
  grade: Grade
}

export interface DetailParams {
  clarity: number        // -100 .. +100 (midtone local micro-contrast)
  texture: number        // -100 .. +100 (fine high-frequency detail)
  sharpenAmount: number  // 0 .. 150
  sharpenRadius: number  // 0.5 .. 4.0 px
  sharpenThreshold: number // 0 .. 50
}

export interface LutParams {
  /** Cache key (SHA-256 of .cube file stored in ImageEdits/Luts/) */
  lutId: string
  lutName: string
  lutKind?: '1d' | '3d'
  lutSize?: number
}

export type BlurMode = 'gaussian' | 'tiltShift' | 'radial' | 'directional'

export interface BlurParams {
  mode: BlurMode
  radius: number       // 0 .. 40 (relative blur size)
  quality: number      // 1 .. 5 (sampling quality / iterations)
  /** Normalized control line coordinates in [0, 1] for tilt-shift (focus band line) or radial/directional */
  x1: number
  y1: number
  x2: number
  y2: number
  feather: number      // 0.05 .. 0.90 transition width
  angle: number        // -180 .. 180 deg (directional blur)
  invert: boolean      // invert mask (e.g. blur inside vs outside radial)
}

export interface LensParams {
  vignetteAmount: number   // -100 (darken) .. +100 (brighten)
  vignetteMidpoint: number // 0 .. 100
  vignetteRoundness: number // -100 .. +100
  vignetteFeather: number  // 5 .. 100
  distortion: number       // -100 (barrel) .. +100 (pincushion)
  autoScale: boolean       // auto zoom to prevent black borders on barrel distortion
}

export interface OpticsParams {
  diffusionAmount: number  // 0 .. 100 (Pro-Mist style optical highlight diffusion)
  diffusionRadius: number  // 1 .. 32
  glowAmount: number       // 0 .. 100 (bloom / gleam)
  glowThreshold: number    // 20 .. 98 (% luma threshold)
  glowRadius: number       // 2 .. 40
  glowWarmth: number       // -50 (cool) .. +50 (warm)
}

export interface GradientParams {
  /** Normalized control line endpoints [0, 1] on canvas (interactive draggable line!) */
  x1: number
  y1: number
  x2: number
  y2: number
  falloff: number       // 0.1 .. 1.0
  exposure: number      // -3.0 .. +3.0 EV exposure compensation along gradient
  colorX: number        // color wheel x [-1, 1]
  colorY: number        // color wheel y [-1, 1]
  colorAmount: number   // 0 .. 100
  blendMode: 'normal' | 'softLight' | 'screen' | 'multiply'
}

export type FilmProfileId =
  | 'irWarmNegative'   // 原创暖调电影负片（偏暖琥珀高光 + 柔青暗部，非商业片种映射）
  | 'irCoolTungsten'   // 原创冷青夜色负片（偏青蓝暗部 + 柔和品红中间调，非商业片种映射）
  | 'irDaylightPrint'  // 原创日光高宽容印片（自然肤色 + 柔顺 S 形高光滚降）
  | 'irFadedMatte'     // 原创柔和褪色胶片（抬升黑位 + 低反差空气感）
  | 'irHighContrastBw' // 原创高反差银盐黑白（模拟黄滤镜明度权重 + 深沉影调）
  | 'irSoftPortrait'   // 原创人像柔肤负片（微暖肤色保护 + 低饱和青绿）

export const FILM_PROFILES: readonly { id: FilmProfileId; name: string; note: string }[] = [
  { id: 'irWarmNegative', name: 'IR 暖调负片', note: '原创调色模型：暖琥珀高光与轻青阴影，不代表任何商业胶片' },
  { id: 'irCoolTungsten', name: 'IR 夜景冷青', note: '原创调色模型：偏冷青蓝阴影与柔和霓虹高光滚降' },
  { id: 'irDaylightPrint', name: 'IR 日光印片', note: '原创调色模型：均衡中性灰阶与顺滑高光压缩' },
  { id: 'irFadedMatte', name: 'IR 褪色哑光', note: '原创调色模型：抬升黑场与低反差雾面影调' },
  { id: 'irHighContrastBw', name: 'IR 银盐黑白', note: '原创调色模型：明度加权单色转换与高反差阶调' },
  { id: 'irSoftPortrait', name: 'IR 柔肤人像', note: '原创调色模型：柔和肤色过渡与克制青绿饱和' }
]

export interface FilmParams {
  profile: FilmProfileId
  exposure: number     // -2.0 .. +2.0 EV
  temperature: number  // -100 .. +100
  tint: number         // -100 .. +100
  contrast: number     // -100 .. +100
  saturation: number   // -100 .. +100
  vintage: number      // 0 .. 100 (modern <-> vintage toe/shoulder fade)
  halationAmount: number // 0 .. 100 (reddish-orange anti-halation glow around bright edges)
  halationRadius: number // 2 .. 28
  halationThreshold: number // 55 .. 96
}

export interface GrainParams {
  seed: number           // deterministic stable seed (1..9999)
  amount: number         // 0 .. 100
  size: number           // 0.5 .. 4.0
  roughness: number      // 0 .. 100 (texture clumping)
  monochrome: boolean
  redAmount: number      // 0 .. 100
  greenAmount: number    // 0 .. 100
  blueAmount: number     // 0 .. 100
  redSize: number        // 50 .. 150 (%)
  greenSize: number      // 50 .. 150 (%)
  blueSize: number       // 50 .. 150 (%)
  highlightsWeight: number // 0 .. 100
  midtonesWeight: number   // 0 .. 100
  shadowsWeight: number    // 0 .. 100
  sharpen: number        // 0 .. 100 (edge-aware detail micro-sharpen like Renoiser)
}

export interface EffectParamsMap {
  colorBasic: ColorBasicParams
  colorWheels: ColorWheelsParams
  hsl: HslParams
  toneCurve: ToneCurveParams
  detail: DetailParams
  lut: LutParams
  blur: BlurParams
  lens: LensParams
  optics: OpticsParams
  gradient: GradientParams
  film: FilmParams
  grain: GrainParams
}

export interface EffectNode<T extends EffectType = EffectType> {
  id: string
  type: T
  name: string
  enabled: boolean
  strength: number // 0 .. 100
  params: EffectParamsMap[T]
}

export type AnyEffectNode = { [K in EffectType]: EffectNode<K> }[EffectType]

export interface EffectCatalogEntry {
  type: EffectType
  name: string
  shortName: string
  category: 'color' | 'lens' | 'optics' | 'film' | 'lut'
  categoryLabel: string
  description: string
  hasCanvasOverlay?: boolean
}

export const EFFECT_CATALOG: readonly EffectCatalogEntry[] = [
  { type: 'colorBasic', name: '基础调色', shortName: '基础调色', category: 'color', categoryLabel: '专业调色', description: '曝光 EV、高光阴影、黑白场、色温色调与自然饱和度' },
  { type: 'colorWheels', name: '三向色轮', shortName: '三向色轮', category: 'color', categoryLabel: '专业调色', description: '阴影 Lift / 中间调 Gamma / 高光 Gain 电影级色轮' },
  { type: 'hsl', name: 'HSL 分色', shortName: 'HSL 分色', category: 'color', categoryLabel: '专业调色', description: '八色相通道独立调节色相、饱和度与明度' },
  { type: 'toneCurve', name: '曲线与色阶', shortName: '曲线色阶', category: 'color', categoryLabel: '专业调色', description: '可叠加的 RGB/单通道色阶与样条曲线节点' },
  { type: 'detail', name: '清晰度与锐化', shortName: '清晰锐化', category: 'color', categoryLabel: '专业调色', description: '清晰度微反差、纹理细节与 USM 阈值锐化' },
  { type: 'lut', name: '3D LUT 调色', shortName: '3D LUT', category: 'lut', categoryLabel: 'LUT', description: '加载外部 .cube 1D/3D LUT（硬件三线性插值）' },
  { type: 'blur', name: '专业模糊', shortName: '移轴模糊', category: 'lens', categoryLabel: '镜头与模糊', description: '高斯 / 移轴 / 径向 / 方向模糊，支持画布控制线直拖', hasCanvasOverlay: true },
  { type: 'lens', name: '暗角与镜头', shortName: '镜头暗角', category: 'lens', categoryLabel: '镜头与模糊', description: '暗角圆度羽化与桶形/枕形镜头失真矫正' },
  { type: 'optics', name: '光学扩散与辉光', shortName: '柔光辉光', category: 'optics', categoryLabel: '光学与渐变', description: '柔光镜扩散与高光暖色辉光（Bloom / Diffusion）' },
  { type: 'gradient', name: '渐变滤镜', shortName: '渐变滤镜', category: 'optics', categoryLabel: '光学与渐变', description: '画布控制线直拖渐变曝光补偿与染色色轮', hasCanvasOverlay: true },
  { type: 'film', name: '胶片底片模拟', shortName: '胶片底片', category: 'film', categoryLabel: '胶片与颗粒', description: '6 套原创底片/印片曲线与红橙色 Halation 辉晕' },
  { type: 'grain', name: '电影胶片颗粒', shortName: '胶片颗粒', category: 'film', categoryLabel: '胶片与颗粒', description: '稳定种子、独立 RGB 通道大小与高/中/暗部权重颗粒' }
]

export function createDefaultHsl(): HslParams {
  return {
    red: { hue: 0, saturation: 0, luminance: 0 },
    orange: { hue: 0, saturation: 0, luminance: 0 },
    yellow: { hue: 0, saturation: 0, luminance: 0 },
    green: { hue: 0, saturation: 0, luminance: 0 },
    aqua: { hue: 0, saturation: 0, luminance: 0 },
    blue: { hue: 0, saturation: 0, luminance: 0 },
    purple: { hue: 0, saturation: 0, luminance: 0 },
    magenta: { hue: 0, saturation: 0, luminance: 0 }
  }
}

export function createDefaultParams<T extends EffectType>(type: T): EffectParamsMap[T] {
  switch (type) {
    case 'colorBasic':
      return {
        exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0,
        whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0, saturation: 0, hue: 0
      } as EffectParamsMap[T]
    case 'colorWheels':
      return {
        shadows: { x: 0, y: 0, luma: 0 },
        midtones: { x: 0, y: 0, luma: 0 },
        highlights: { x: 0, y: 0, luma: 0 }
      } as EffectParamsMap[T]
    case 'hsl':
      return createDefaultHsl() as EffectParamsMap[T]
    case 'toneCurve':
      return { grade: identityGrade() } as EffectParamsMap[T]
    case 'detail':
      return { clarity: 0, texture: 0, sharpenAmount: 0, sharpenRadius: 1.2, sharpenThreshold: 4 } as EffectParamsMap[T]
    case 'lut':
      return { lutId: '', lutName: '' } as EffectParamsMap[T]
    case 'blur':
      return {
        mode: 'tiltShift', radius: 10, quality: 3,
        x1: 0.5, y1: 0.25, x2: 0.5, y2: 0.75,
        feather: 0.28, angle: 0, invert: false
      } as EffectParamsMap[T]
    case 'lens':
      return {
        vignetteAmount: -28, vignetteMidpoint: 52, vignetteRoundness: 0, vignetteFeather: 55,
        distortion: 0, autoScale: true
      } as EffectParamsMap[T]
    case 'optics':
      return {
        diffusionAmount: 24, diffusionRadius: 10,
        glowAmount: 22, glowThreshold: 68, glowRadius: 14, glowWarmth: 12
      } as EffectParamsMap[T]
    case 'gradient':
      return {
        x1: 0.5, y1: 0.08, x2: 0.5, y2: 0.72,
        falloff: 0.5, exposure: -0.45, colorX: 0.12, colorY: -0.35, colorAmount: 42,
        blendMode: 'softLight'
      } as EffectParamsMap[T]
    case 'film':
      return {
        profile: 'irWarmNegative', exposure: 0, temperature: 8, tint: 0,
        contrast: 8, saturation: 0, vintage: 18,
        halationAmount: 22, halationRadius: 12, halationThreshold: 76
      } as EffectParamsMap[T]
    case 'grain':
      return {
        seed: 1337, amount: 34, size: 1.35, roughness: 45, monochrome: false,
        redAmount: 35, greenAmount: 55, blueAmount: 95,
        redSize: 75, greenSize: 90, blueSize: 105,
        highlightsWeight: 55, midtonesWeight: 75, shadowsWeight: 45,
        sharpen: 0
      } as EffectParamsMap[T]
  }
}

let nodeSeq = 1
export function makeEffectId(type: EffectType): string {
  nodeSeq += 1
  return `${type}-${Date.now().toString(36)}-${nodeSeq.toString(36)}`
}

export function createEffectNode<T extends EffectType>(
  type: T,
  overrides?: Partial<EffectParamsMap[T]>,
  strength = 100
): EffectNode<T> {
  const meta = EFFECT_CATALOG.find(item => item.type === type)!
  return {
    id: makeEffectId(type),
    type,
    name: meta.name,
    enabled: true,
    strength,
    params: { ...createDefaultParams(type), ...(overrides ?? {}) }
  }
}

export function cloneEffectNode(node: AnyEffectNode): AnyEffectNode {
  const copy = structuredClone(node)
  copy.id = makeEffectId(node.type)
  return copy
}

export interface EditorPreset {
  id: string
  name: string
  category: 'cinema' | 'film' | 'portrait' | 'moody' | 'mono' | 'cyber' | 'user'
  categoryLabel: string
  description: string
  builtIn?: boolean
  effects: AnyEffectNode[]
}

function fixedNode<T extends EffectType>(
  id: string,
  type: T,
  overrides: Partial<EffectParamsMap[T]>,
  strength = 100
): EffectNode<T> {
  const meta = EFFECT_CATALOG.find(item => item.type === type)!
  return {
    id,
    type,
    name: meta.name,
    enabled: true,
    strength,
    params: { ...createDefaultParams(type), ...overrides }
  }
}

export const BUILTIN_PRESETS: readonly EditorPreset[] = [
  {
    id: 'preset-clean-reset',
    name: '原片直出',
    category: 'cinema',
    categoryLabel: '电影感',
    description: '清空全部效果链，回到中性原图',
    builtIn: true,
    effects: []
  },
  {
    id: 'preset-cinema-teal-amber',
    name: '青橙电影感',
    category: 'cinema',
    categoryLabel: '电影感',
    description: '冷青暗部 + 暖琥珀高光 + 克制暗角',
    builtIn: true,
    effects: [
      fixedNode('p-ta-1', 'colorBasic', { exposure: 0.1, contrast: 14, highlights: -16, shadows: 14, vibrance: 16 }),
      fixedNode('p-ta-2', 'colorWheels', {
        shadows: { x: -0.32, y: 0.24, luma: -6 },
        midtones: { x: 0.08, y: -0.04, luma: 2 },
        highlights: { x: 0.34, y: -0.18, luma: 4 }
      }),
      fixedNode('p-ta-3', 'lens', { vignetteAmount: -32, vignetteMidpoint: 48, vignetteFeather: 65 })
    ]
  },
  {
    id: 'preset-warm-negative',
    name: '暖调电影负片',
    category: 'film',
    categoryLabel: '胶片模拟',
    description: 'IR 暖调负片 + Halation 红晕 + 分通道颗粒',
    builtIn: true,
    effects: [
      fixedNode('p-wn-1', 'film', { profile: 'irWarmNegative', temperature: 12, contrast: 10, vintage: 24, halationAmount: 30, halationRadius: 14 }),
      fixedNode('p-wn-2', 'grain', { amount: 30, size: 1.3, roughness: 48, redAmount: 32, greenAmount: 50, blueAmount: 85 })
    ]
  },
  {
    id: 'preset-cool-night-film',
    name: '夜色冷青胶片',
    category: 'film',
    categoryLabel: '胶片模拟',
    description: 'IR 夜景冷青 + 霓虹光学辉光 + 细腻夜拍颗粒',
    builtIn: true,
    effects: [
      fixedNode('p-cn-1', 'film', { profile: 'irCoolTungsten', temperature: -16, contrast: 14, vintage: 16, halationAmount: 36, halationThreshold: 72 }),
      fixedNode('p-cn-2', 'optics', { diffusionAmount: 20, glowAmount: 28, glowThreshold: 64, glowRadius: 16, glowWarmth: -10 }),
      fixedNode('p-cn-3', 'grain', { amount: 36, size: 1.4, roughness: 52 })
    ]
  },
  {
    id: 'preset-air-portrait-glow',
    name: '空气感柔光人像',
    category: 'portrait',
    categoryLabel: '人像柔光',
    description: '柔和肤色负片 + Pro-Mist 光学扩散 + 轻盈明调',
    builtIn: true,
    effects: [
      fixedNode('p-ap-1', 'colorBasic', { exposure: 0.18, highlights: -14, shadows: 22, whites: 8, vibrance: 10 }),
      fixedNode('p-ap-2', 'film', { profile: 'irSoftPortrait', contrast: -4, vintage: 14, halationAmount: 10 }),
      fixedNode('p-ap-3', 'optics', { diffusionAmount: 36, diffusionRadius: 12, glowAmount: 24, glowThreshold: 66, glowWarmth: 16 })
    ]
  },
  {
    id: 'preset-dreamy-tilt',
    name: '微缩移轴梦境',
    category: 'portrait',
    categoryLabel: '人像柔光',
    description: '移轴聚焦控制线 + 梦幻辉光 + 淡雅渐变',
    builtIn: true,
    effects: [
      fixedNode('p-dt-1', 'blur', { mode: 'tiltShift', radius: 13, x1: 0.5, y1: 0.24, x2: 0.5, y2: 0.76, feather: 0.26 }),
      fixedNode('p-dt-2', 'optics', { diffusionAmount: 28, glowAmount: 32, glowThreshold: 62, glowRadius: 16, glowWarmth: 8 }),
      fixedNode('p-dt-3', 'colorBasic', { exposure: 0.12, vibrance: 14, shadows: 14 })
    ]
  },
  {
    id: 'preset-kyoto-matte',
    name: '京都褪色和纸',
    category: 'moody',
    categoryLabel: '暗调情绪',
    description: '低反差褪色哑光 + 温润高光 + 极轻纸纹颗粒',
    builtIn: true,
    effects: [
      fixedNode('p-km-1', 'film', { profile: 'irFadedMatte', temperature: 6, contrast: -8, saturation: -14, vintage: 42, halationAmount: 8 }),
      fixedNode('p-km-2', 'gradient', { x1: 0.5, y1: 0.0, x2: 0.5, y2: 0.55, exposure: -0.25, colorX: 0.25, colorY: -0.25, colorAmount: 24 }),
      fixedNode('p-km-3', 'grain', { amount: 22, size: 1.15, monochrome: true })
    ]
  },
  {
    id: 'preset-dark-forest',
    name: '深森暗调情绪',
    category: 'moody',
    categoryLabel: '暗调情绪',
    description: '压暗环境高光 + HSL 绿青沉郁 + 深暗角',
    builtIn: true,
    effects: [
      fixedNode('p-df-1', 'colorBasic', { exposure: -0.22, contrast: 18, highlights: -24, blacks: -12, temperature: -8, saturation: -12 }),
      fixedNode('p-df-2', 'hsl', {
        green: { hue: 18, saturation: -26, luminance: -22 },
        yellow: { hue: -14, saturation: -20, luminance: -10 }
      }),
      fixedNode('p-df-3', 'lens', { vignetteAmount: -46, vignetteMidpoint: 44, vignetteFeather: 60 })
    ]
  },
  {
    id: 'preset-silver-mono',
    name: '经典银盐黑白',
    category: 'mono',
    categoryLabel: '黑白银盐',
    description: 'IR 高反差银盐黑白 + 清晰度纹理 + 单色胶片颗粒',
    builtIn: true,
    effects: [
      fixedNode('p-sm-1', 'film', { profile: 'irHighContrastBw', contrast: 20, vintage: 16, halationAmount: 0 }),
      fixedNode('p-sm-2', 'detail', { clarity: 24, texture: 16, sharpenAmount: 20 }),
      fixedNode('p-sm-3', 'grain', { amount: 38, size: 1.35, monochrome: true, shadowsWeight: 60, midtonesWeight: 80, highlightsWeight: 42 }),
      fixedNode('p-sm-4', 'lens', { vignetteAmount: -36, vignetteMidpoint: 50, vignetteFeather: 64 })
    ]
  },
  {
    id: 'preset-cyber-neon',
    name: '霓虹赛博流光',
    category: 'cyber',
    categoryLabel: '赛博冷青',
    description: '冷青/电紫分色 + 强辉光 + 清晰锐化',
    builtIn: true,
    effects: [
      fixedNode('p-cy-1', 'colorWheels', {
        shadows: { x: -0.35, y: 0.35, luma: -8 },
        midtones: { x: 0.14, y: 0.24, luma: 0 },
        highlights: { x: -0.22, y: -0.26, luma: 8 }
      }),
      fixedNode('p-cy-2', 'optics', { diffusionAmount: 22, glowAmount: 42, glowThreshold: 58, glowRadius: 20, glowWarmth: -24 }),
      fixedNode('p-cy-3', 'detail', { clarity: 22, sharpenAmount: 26 })
    ]
  },
  {
    id: 'preset-sunset-gradient',
    name: '暮光渐变滤镜',
    category: 'cinema',
    categoryLabel: '电影感',
    description: '顶部琥珀紫暮光渐变控制线 + 暖调日光印片',
    builtIn: true,
    effects: [
      fixedNode('p-sg-1', 'film', { profile: 'irDaylightPrint', temperature: 10, contrast: 8, halationAmount: 18 }),
      fixedNode('p-sg-2', 'gradient', { x1: 0.5, y1: 0.05, x2: 0.5, y2: 0.68, falloff: 0.55, exposure: -0.35, colorX: 0.55, colorY: -0.32, colorAmount: 58, blendMode: 'softLight' })
    ]
  },
  {
    id: 'preset-crisp-editorial',
    name: '杂志高清质感',
    category: 'portrait',
    categoryLabel: '人像柔光',
    description: '精准微反差 + 纹理锐化 + 自然色彩提亮',
    builtIn: true,
    effects: [
      fixedNode('p-ce-1', 'colorBasic', { exposure: 0.08, contrast: 10, highlights: -10, shadows: 12, whites: 10, blacks: -6, vibrance: 14 }),
      fixedNode('p-ce-2', 'detail', { clarity: 18, texture: 18, sharpenAmount: 36, sharpenRadius: 1.1, sharpenThreshold: 6 })
    ]
  },
  {
    id: 'preset-art-warm-sunlight',
    name: '暖阳手绘插画',
    category: 'portrait',
    categoryLabel: '人像柔光',
    description: '纯净暖光通透色彩，图片编辑器与画册完全兼容',
    builtIn: true,
    effects: [
      fixedNode('p-aw-1', 'colorBasic', { exposure: 0.14, contrast: 8, highlights: -12, shadows: 16, temperature: 16, tint: 4, vibrance: 18, saturation: 6 }),
      fixedNode('p-aw-2', 'hsl', {
        red: { hue: 4, saturation: 12, luminance: 4 },
        orange: { hue: -4, saturation: 14, luminance: 8 },
        yellow: { hue: -6, saturation: 10, luminance: 6 },
        blue: { hue: -8, saturation: -10, luminance: 4 }
      })
    ]
  },
  {
    id: 'preset-art-fresh-airy',
    name: '日系清透空气感',
    category: 'portrait',
    categoryLabel: '人像柔光',
    description: '微冷高明度清透影调，图片编辑器与画册完全兼容',
    builtIn: true,
    effects: [
      fixedNode('p-af-1', 'colorBasic', { exposure: 0.22, brightness: 6, contrast: -8, highlights: -14, shadows: 22, temperature: -8, tint: -2, vibrance: 12, saturation: -6 }),
      fixedNode('p-af-2', 'hsl', {
        aqua: { hue: -6, saturation: 16, luminance: 10 },
        blue: { hue: -10, saturation: 10, luminance: 12 },
        green: { hue: 8, saturation: -8, luminance: 6 },
        lumaSat: [-16, -6, 0, 6, 8, 2, -10]
      })
    ]
  },
  {
    id: 'preset-art-rich-oil',
    name: '厚涂油画浓郁',
    category: 'moody',
    categoryLabel: '暗调情绪',
    description: '沉稳深暗反差与高饱和暖色，图片编辑器与画册完全兼容',
    builtIn: true,
    effects: [
      fixedNode('p-ao-1', 'colorBasic', { exposure: -0.1, contrast: 20, highlights: -14, shadows: -8, blacks: -12, temperature: 10, vibrance: 18, saturation: 8 }),
      fixedNode('p-ao-2', 'hsl', {
        red: { hue: -4, saturation: 18, luminance: -6 },
        yellow: { hue: -10, saturation: 14, luminance: -4 },
        blue: { hue: 6, saturation: 10, luminance: -12 },
        lumaSat: [-22, -8, 6, 14, 10, 0, -14]
      })
    ]
  },
  {
    id: 'preset-art-neon-cyan',
    name: '霓虹冷青插画',
    category: 'cyber',
    categoryLabel: '赛博冷青',
    description: '赛博青品对比与高饱和提纯，图片编辑器与画册完全兼容',
    builtIn: true,
    effects: [
      fixedNode('p-an-1', 'colorBasic', { exposure: 0.04, contrast: 18, highlights: 8, shadows: -6, temperature: -18, tint: 10, vibrance: 24, saturation: 10 }),
      fixedNode('p-an-2', 'hsl', {
        aqua: { hue: 0, saturation: 28, luminance: 8 },
        blue: { hue: -12, saturation: 22, luminance: 4 },
        magenta: { hue: 8, saturation: 26, luminance: 6 },
        purple: { hue: 10, saturation: 20, luminance: 4 },
        satSat: [-10, 0, 8, 16, 18, 10, 0]
      })
    ]
  }
]

/** Subset of effects natively supported inside Sketchbook non-destructive page adjustments */
export const SKETCHBOOK_SUPPORTED_EFFECTS: ReadonlySet<EffectType> = new Set<EffectType>([
  'colorBasic',
  'hsl'
])

/** Strict preset compatibility guard for Sketchbook: never silently drop unsupported nodes */
export function isPresetCompatibleWithSketchbook(preset: EditorPreset): boolean {
  if (!preset || !Array.isArray(preset.effects)) return false
  return preset.effects.every(node => !node.enabled || SKETCHBOOK_SUPPORTED_EFFECTS.has(node.type))
}

const VALID_EFFECT_TYPES = new Set<string>(EFFECT_CATALOG.map(e => e.type))

export function validEffectNode(node: unknown): node is AnyEffectNode {
  if (!node || typeof node !== 'object') return false
  const n = node as Record<string, unknown>
  if (typeof n.id !== 'string' || !n.id || n.id.length > 96) return false
  if (typeof n.type !== 'string' || !VALID_EFFECT_TYPES.has(n.type)) return false
  if (typeof n.name !== 'string' || n.name.length > 64) return false
  if (typeof n.enabled !== 'boolean') return false
  if (typeof n.strength !== 'number' || !Number.isFinite(n.strength) || n.strength < 0 || n.strength > 100) return false
  if (!n.params || typeof n.params !== 'object') return false
  if (n.type === 'toneCurve') {
    const p = n.params as Record<string, unknown>
    if (!validGrade(p.grade as Grade)) return false
  }
  return true
}

export function sanitizeCropRect(
  rect: Partial<PixelCropRect> | undefined | null,
  orientedWidth: number,
  orientedHeight: number
): PixelCropRect | undefined {
  if (!rect) return undefined
  const ow = Math.max(1, Math.round(orientedWidth))
  const oh = Math.max(1, Math.round(orientedHeight))
  if (
    typeof rect.x !== 'number' || typeof rect.y !== 'number' ||
    typeof rect.width !== 'number' || typeof rect.height !== 'number' ||
    !Number.isFinite(rect.x) || !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) || !Number.isFinite(rect.height)
  ) {
    return undefined
  }
  const x = Math.max(0, Math.min(ow - 1, Math.round(rect.x)))
  const y = Math.max(0, Math.min(oh - 1, Math.round(rect.y)))
  const width = Math.max(1, Math.min(ow - x, Math.round(rect.width)))
  const height = Math.max(1, Math.min(oh - y, Math.round(rect.height)))
  if (x === 0 && y === 0 && width === ow && height === oh) return undefined
  return { x, y, width, height }
}

/**
 * Compute maximum inscribed axis-aligned crop box when straightening by angleDeg so no black corners appear.
 */
export function maxInscribedRectForStraighten(
  w: number,
  h: number,
  angleDeg: number
): PixelCropRect {
  const rad = Math.abs(angleDeg) * Math.PI / 180
  if (rad < 1e-4) return { x: 0, y: 0, width: w, height: h }
  const sinA = Math.sin(rad)
  const cosA = Math.cos(rad)
  const wIsLonger = w >= h
  const sideLong = wIsLonger ? w : h
  const sideShort = wIsLonger ? h : w
  let wr: number
  let hr: number
  if (sideShort <= 2 * sinA * cosA * sideLong) {
    const x = 0.5 * sideShort
    wr = wIsLonger ? x / sinA : x / cosA
    hr = wIsLonger ? x / cosA : x / sinA
  } else {
    const cos2a = cosA * cosA - sinA * sinA
    wr = (w * cosA - h * sinA) / cos2a
    hr = (h * cosA - w * sinA) / cos2a
  }
  const cw = Math.max(1, Math.min(w, Math.floor(wr)))
  const ch = Math.max(1, Math.min(h, Math.floor(hr)))
  return {
    x: Math.floor((w - cw) / 2),
    y: Math.floor((h - ch) / 2),
    width: cw,
    height: ch
  }
}

export function effectsKey(effects?: AnyEffectNode[]): string {
  if (!effects || !effects.length) return '[]'
  return JSON.stringify(effects)
}

/**
 * Asymmetric piecewise radial mapping for IR Prism HSL color discs (Magic Bullet Looks proportions):
 * - Neutral value 0 sits at 78% R near the outer rim so all 8 color nodes sit spaciously.
 * - Inward drag (0 .. -100): 78% R -> 10% R (span 68% R).
 * - Outward drag (0 .. +100): 78% R -> 96% R (span 18% R, decoupled physical drag stays silky smooth to +100%).
 */
export function hslValueToRadius(value: number, discSize: number): number {
  const maxR = discSize * 0.5
  const v = Math.max(-100, Math.min(100, value))
  const norm = v >= 0
    ? 0.78 + (v / 100) * 0.18
    : 0.78 + (v / 100) * 0.68
  return Math.max(maxR * 0.10, Math.min(maxR * 0.96, norm * maxR))
}

/** Smooth weighted damping near neutral 0 when dragging without Shift/Alt fine modifier */
export function applyNeutralZoneDamping(rawDelta: number, initVal: number): number {
  if (Math.abs(initVal) < 12 && Math.abs(rawDelta) < 18) {
    return initVal + rawDelta * 0.78
  }
  return initVal + rawDelta
}
