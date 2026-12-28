import {extendFrame} from '../creative/marks.ts'
import {ensureLayersFonts} from './fontRender.ts'
import { applyMatte, matteSource, type PersonMatte } from './personMatte.ts'
import { effectsKey, sanitizeCropRect, type AnyEffectNode, type PixelCropRect } from './imageEffects.ts'
import { bins, gradeKey, processPixels, tables, type Grade, type Histogram } from './imageGrade.ts'
import { ImageGpuEngine, type GpuEngineDiagnostics, type RenderBackend } from './imageGpuEngine.ts'
import type { LutRegistry } from './imageCpuPipeline.ts'
import { compositeCreativeLayers, type CreativeLayer } from './creativeLayers.ts'

export interface ImageRecipe {
  person?: PersonMatte
  grade?: Grade
  angle: number
  flipX: boolean
  flipY: boolean
  /** Legacy V1/V2 percentage crop (preserved for backward compatibility when cropRect is absent) */
  left: number
  right: number
  top: number
  bottom: number
  /** Legacy V1/V2 basic tones (preserved for backward compatibility) */
  brightness: number
  contrast: number
  saturation: number
  /** V3: Free straighten angle in degrees (-45 .. +45), applied around oriented center before pixel crop */
  straighten?: number
  /** V3: Exact integer pixel crop rect in oriented (post-90° rotate & flip) space */
  cropRect?: PixelCropRect
  /** V3: Ordered non-destructive effect chain (reusable by future video editor) */
  effects?: AnyEffectNode[]
  /** V3 Creative Studio: Optional non-destructive multi-layer stack (adjustment, text, solid, image overlays) */
  layers?: CreativeLayer[]
}

export const originalRecipe: ImageRecipe = {
  grade: undefined, angle: 0, flipX: false, flipY: false,
  left: 0, right: 0, top: 0, bottom: 0,
  brightness: 0, contrast: 0, saturation: 0,
  straighten: 0,
  cropRect: undefined,
  effects: [],
  layers: undefined
}

function layersKey(layers?: readonly CreativeLayer[]): string {
  if (!layers || layers.length === 0) return ''
  return JSON.stringify(layers)
}

function hasActiveCreativeLayers(layers?: readonly CreativeLayer[]): boolean {
  if (!layers || layers.length === 0) return false
  if (layers.length > 1) return true
  const only = layers[0]
  return !!only.mask?.enabled || only.kind !== 'base' || !only.visible || only.opacity !== 100
}

function cropRectKey(rect?: PixelCropRect): string {
  if (!rect) return ''
  return `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`
}

export function recipesMatch(first: ImageRecipe, second: ImageRecipe): boolean {
  if (first.person !== second.person && JSON.stringify(first.person)!==JSON.stringify(second.person)) return false
  if (first.angle !== second.angle || first.flipX !== second.flipX || first.flipY !== second.flipY) return false
  if (first.left !== second.left || first.right !== second.right || first.top !== second.top || first.bottom !== second.bottom) return false
  if (first.brightness !== second.brightness || first.contrast !== second.contrast || first.saturation !== second.saturation) return false
  if (Math.round((first.straighten ?? 0) * 100) !== Math.round((second.straighten ?? 0) * 100)) return false
  if (cropRectKey(first.cropRect) !== cropRectKey(second.cropRect)) return false
  if (gradeKey(first.grade) !== gradeKey(second.grade)) return false
  if (effectsKey(first.effects) !== effectsKey(second.effects)) return false
  if (layersKey(first.layers) !== layersKey(second.layers)) return false
  return true
}

export function isV3Recipe(recipe: ImageRecipe): boolean {
  return Boolean(
    (recipe.straighten && Math.abs(recipe.straighten) > 1e-4) ||
    recipe.person || recipe.cropRect ||
    (recipe.effects && recipe.effects.length > 0) ||
    (recipe.layers && recipe.layers.length > 0)
  )
}

export function supportsImageEditing(extension: string): boolean {
  return /^\.(png|jpe?g|bmp)$/i.test(extension)
}

/**
 * Canonical geometry resolution:
 * 1) 90° rotation (angle) + flipX/flipY -> orientedWidth x orientedHeight
 * 2) If V3 exact pixel cropRect is present, clamp and use exact pixel coordinates (no percentage rounding loss!)
 * 3) Otherwise fall back cleanly to legacy V1/V2 integer percentage crop (left/right/top/bottom).
 */
function cropGeometry(
  { angle, left, right, top, bottom, cropRect }: Pick<ImageRecipe, 'angle' | 'left' | 'right' | 'top' | 'bottom' | 'cropRect'>,
  width: number,
  height: number
) {
  const orientedWidth = angle % 2 === 0 ? width : height
  const orientedHeight = angle % 2 === 0 ? height : width
  const cleanCrop = sanitizeCropRect(cropRect, orientedWidth, orientedHeight)
  if (cleanCrop) {
    return {
      x: cleanCrop.x,
      y: cleanCrop.y,
      orientedWidth,
      orientedHeight,
      width: cleanCrop.width,
      height: cleanCrop.height
    }
  }
  const x = Math.floor(orientedWidth * left / 100)
  const y = Math.floor(orientedHeight * top / 100)
  return {
    x,
    y,
    orientedWidth,
    orientedHeight,
    width: Math.max(1, orientedWidth - x - Math.floor(orientedWidth * right / 100)),
    height: Math.max(1, orientedHeight - y - Math.floor(orientedHeight * bottom / 100)),
  }
}

export function imageEditGeometry(
  recipe:Parameters<typeof cropGeometry>[0]&{layers?:CreativeLayer[]},width:number,height:number
 ){
  const area=cropGeometry(recipe,width,height)
  const frame=recipe.layers?.find(l=>l.kind==='base')?.frame
  if(!frame)return area
  const expanded=extendFrame(frame,area.width,area.height)
  return {...area,width:expanded.width,height:expanded.height}
}

export function drawBase(
  canvas: HTMLCanvasElement,
  source: HTMLImageElement,
  recipe: ImageRecipe,
  maxEdge = Infinity,
  options?: { ignoreCrop?: boolean }
) {
  const { naturalWidth, naturalHeight } = source
  const geomRecipe = options?.ignoreCrop
    ? { ...recipe, left: 0, right: 0, top: 0, bottom: 0, cropRect: undefined }
    : recipe
  const geometry = cropGeometry(geomRecipe, naturalWidth, naturalHeight)
  const frame=options?.ignoreCrop?undefined:recipe.layers?.find(l=>l.kind==='base')?.frame
  const output=extendFrame(frame,geometry.width,geometry.height)
  if(!Number.isFinite(maxEdge)&&(output.width>32767||output.height>32767||output.width*output.height>100_000_000))
    throw Error('Canvas exceeds 100 MP / 32767 px')
  const scale = Math.min(1, maxEdge / Math.max(output.width, output.height))
  canvas.width = Math.max(1, Math.round(output.width * scale))
  canvas.height = Math.max(1, Math.round(output.height * scale))

  const context = canvas.getContext('2d')
  if (!context) throw new Error('图片画布暂不可用')
  context.save?.()
  context.clearRect?.(0, 0, canvas.width, canvas.height)
  context.scale(canvas.width/output.width,canvas.height/output.height)
  if(frame){
    if(!frame.transparent){
      context.fillStyle=frame.color
      context.fillRect(0,0,output.width,output.height)
    }
    context.translate(output.x,output.y)
    const gap=frame.gap??0,sw=geometry.width*(1-gap),sh=geometry.height*(1-gap)
    context.beginPath()
    context.roundRect((geometry.width-sw)/2,(geometry.height-sh)/2,sw,sh,Math.min(sw,sh)*(frame.round??0)/2)
    context.clip()
  }
  context.translate(geometry.orientedWidth / 2 - geometry.x, geometry.orientedHeight / 2 - geometry.y)
  // Step 2: Free straighten rotation around oriented image center
  const straightenRad = ((recipe.straighten ?? 0) * Math.PI) / 180
  if (Math.abs(straightenRad) > 1e-5) {
    context.rotate(straightenRad)
  }
  // Step 1: Flip + 90° orthogonal rotation (exact match to V1/V2 order)
  context.scale(recipe.flipX ? -1 : 1, recipe.flipY ? -1 : 1)
  context.rotate(recipe.angle * Math.PI / 2)
  context.imageSmoothingQuality = 'high'
  if (recipe.brightness || recipe.contrast || recipe.saturation) {
    context.filter = 'brightness(' + (100 + recipe.brightness) + '%) contrast(' +
      (100 + recipe.contrast) + '%) saturate(' + (100 + recipe.saturation) + '%)'
  }
  context.drawImage(matteSource(recipe.person,source), -naturalWidth / 2, -naturalHeight / 2)
  applyMatte(context,recipe.person,-naturalWidth/2,-naturalHeight/2,naturalWidth,naturalHeight)
  context.restore?.()
}

// Legacy live tone helper (preserved 100% for backward compatibility & existing tests)
export function previewTones(src: Uint8ClampedArray, out: Uint8ClampedArray, recipe: ImageRecipe, table: Float64Array) {
  const brightness = 1 + recipe.brightness / 100
  const contrast = 1 + recipe.contrast / 100
  const saturation = 1 + recipe.saturation / 100
  for (let v = 0; v < 256; v++) {
    const value = (Math.min(255, v * brightness) - 127.5) * contrast + 127.5
    table[v] = Math.max(0, Math.min(255, value))
  }
  for (let i = 0; i < src.length; i += 4) {
    const r = table[src[i]], g = table[src[i + 1]], b = table[src[i + 2]]
    const offset = (1 - saturation) * (.213 * r + .715 * g + .072 * b)
    out[i] = saturation * r + offset
    out[i + 1] = saturation * g + offset
    out[i + 2] = saturation * b + offset
    out[i + 3] = src[i + 3]
  }
}

// Legacy createPreview preserved verbatim for backward compatibility & existing imageGrade.test.mjs
export function createPreview() {
  let key = '', base: ImageData | undefined, output: ImageData | undefined
  const table = new Float64Array(256)
  let lastSource: HTMLImageElement | undefined
  return (canvas: HTMLCanvasElement, source: HTMLImageElement, recipe: ImageRecipe, edge: number, toneGesture = false) => {
    const { grade, effects: _e, ...geometry } = recipe
    if (toneGesture) geometry.brightness = geometry.contrast = geometry.saturation = 0
    const size = imageEditGeometry(recipe, source.naturalWidth, source.naturalHeight)
    const next = JSON.stringify([Math.min(edge, Math.max(size.width, size.height)), geometry])
    const fresh = lastSource !== source || key !== next || !base
    const ctx = canvas.getContext('2d')!
    if (fresh) drawBase(canvas, source, geometry, edge)
    if (fresh || !base) {
      base = ctx.getImageData(0, 0, canvas.width, canvas.height)
      key = next
      lastSource = source
      if (output && (output.width !== canvas.width || output.height !== canvas.height)) output = undefined
    }
    const hist = bins(), lut = tables(grade)
    if (lut || toneGesture) output ??= ctx.createImageData(canvas.width, canvas.height)
    const result = lut || toneGesture ? output! : base
    if (toneGesture) previewTones(base.data, result.data, recipe, table)
    processPixels(toneGesture ? result.data : base.data, result.data, lut, hist)
    if (lut || toneGesture || !fresh) ctx.putImageData(result, 0, 0)
    return hist
  }
}

export function computeCanvasHistogram(canvas: HTMLCanvasElement): Histogram {
  const hist = bins()
  const w = canvas.width
  const h = canvas.height
  if (!w || !h) return hist
  // Sample onto a tiny bounded scratch canvas (<= 360px) to keep histogram reads ultra-fast without touching main canvas
  const maxDim = 360
  const scale = Math.min(1, maxDim / Math.max(w, h))
  const sw = Math.max(1, Math.round(w * scale))
  const sh = Math.max(1, Math.round(h * scale))
  const scratch = document.createElement('canvas')
  scratch.width = sw
  scratch.height = sh
  const sctx = scratch.getContext('2d')
  if (!sctx) return hist
  sctx.drawImage(canvas, 0, 0, sw, sh)
  const data = sctx.getImageData(0, 0, sw, sh).data
  processPixels(data, data, null, hist)
  scratch.width = scratch.height = 0
  return hist
}

export interface ProPreviewSession {
  render: (
    targetCanvas: HTMLCanvasElement,
    source: HTMLImageElement,
    recipe: ImageRecipe,
    maxEdge: number,
    options?: {
      ignoreCrop?: boolean
      lutRegistry?: LutRegistry
      forceCpu?: boolean
      skipHistogram?: boolean
    }
  ) => { hist?: Histogram; backend: RenderBackend; renderMs: number }
  renderThumbnail: (
    targetCanvas: HTMLCanvasElement,
    sourceCanvas: HTMLCanvasElement,
    effects: readonly AnyEffectNode[],
    lutRegistry?: LutRegistry
  ) => void
  getDiagnostics: () => GpuEngineDiagnostics
  getEngine: () => ImageGpuEngine
  dispose: () => void
}

/**
 * Pro GPU-accelerated preview session:
 * - Caches the geometry + legacy V1/V2 base frame offscreen so dragging any effect chain slider
 *   runs directly on WebGL2 FBOs without re-decoding or re-drawing geometry!
 * - Zero willReadFrequently flags (protects exact V1/V2 Canvas2D color precision).
 * - Automatic seamless CPU fallback + clean GPU memory disposal on unmount.
 */
export function createProPreview(): ProPreviewSession {
  const engine = new ImageGpuEngine()
  let lastPerson: PersonMatte | undefined
  const baseCanvas = document.createElement('canvas')
  let lastBaseKey = ''
  let lastSource: HTMLImageElement | undefined

  return {
    render(targetCanvas, source, recipe, maxEdge, options) {
      const t0 = performance.now()
      const ignoreCrop = Boolean(options?.ignoreCrop)
      const geomSpec = ignoreCrop
        ? { ...recipe, left: 0, right: 0, top: 0, bottom: 0, cropRect: undefined }
        : recipe
      const size = imageEditGeometry(geomSpec, source.naturalWidth, source.naturalHeight)
      const baseKey = JSON.stringify([
        Math.min(maxEdge, Math.max(size.width, size.height)),
        geomSpec.angle,
        geomSpec.flipX,
        geomSpec.flipY,
        geomSpec.left,
        geomSpec.right,
        geomSpec.top,
        geomSpec.bottom,
        geomSpec.cropRect ?? null,
        geomSpec.straighten ?? 0,
        ignoreCrop?null:geomSpec.layers?.find(l=>l.kind==='base')?.frame,
        geomSpec.brightness,
        geomSpec.contrast,
        geomSpec.saturation,
        gradeKey(recipe.grade)
      ])

      if (lastSource !== source || lastBaseKey !== baseKey || lastPerson!==geomSpec.person) {
        lastPerson=geomSpec.person
        drawBase(baseCanvas, source, geomSpec, maxEdge, { ignoreCrop })
        const legacyLut = tables(recipe.grade)
        if (legacyLut) {
          const ctx = baseCanvas.getContext('2d')!
          for (let y = 0; y < baseCanvas.height; y += 256) {
            const part = ctx.getImageData(0, y, baseCanvas.width, Math.min(256, baseCanvas.height - y))
            processPixels(part.data, part.data, legacyLut)
            ctx.putImageData(part, 0, y)
          }
        }
        lastSource = source
        lastBaseKey = baseKey
      }

      const useLayers = !ignoreCrop && hasActiveCreativeLayers(recipe.layers)
      let backend: RenderBackend
      if (!useLayers) {
        backend = engine.render(
          baseCanvas,
          targetCanvas,
          recipe.effects ?? [],
          options?.lutRegistry,
          { forceCpu: options?.forceCpu }
        )
      } else {
        const gradedBase = document.createElement('canvas')
        try {
          backend = engine.render(
            baseCanvas,
            gradedBase,
            recipe.effects ?? [],
            options?.lutRegistry,
            { forceCpu: options?.forceCpu }
          )
          compositeCreativeLayers(
            gradedBase,
            targetCanvas,
            recipe.layers!,
            options?.lutRegistry ?? new Map(),
            options?.forceCpu ? null : engine
          )
        } finally {
          gradedBase.width = gradedBase.height = 0
        }
      }
      const hist = options?.skipHistogram ? undefined : computeCanvasHistogram(targetCanvas)
      return { hist, backend, renderMs: performance.now() - t0 }
    },
    renderThumbnail(targetCanvas, sourceCanvas, effects, lutRegistry) {
      engine.render(sourceCanvas, targetCanvas, effects, lutRegistry)
    },
    getDiagnostics: () => engine.getDiagnostics(),
    getEngine: () => engine,
    dispose() {
      engine.dispose()
      baseCanvas.width = 0
      baseCanvas.height = 0
      lastSource = undefined
      lastBaseKey = ''
    }
  }
}

/**
 * Full-resolution deterministic render (uses exact same geometry + legacy V1/V2 grade + GPU/CPU effect chain as preview!).
 */
export function renderImageEdit(
  canvas: HTMLCanvasElement,
  source: HTMLImageElement,
  recipe: ImageRecipe,
  maxEdge = Infinity,
  lutRegistry?: LutRegistry,
  engine?: ImageGpuEngine,
  forceCpu = false
) {
  const baseCanvas = document.createElement('canvas')
  try {
    drawBase(baseCanvas, source, recipe, maxEdge)
    const lut = tables(recipe.grade)
    if (lut) {
      const ctx = baseCanvas.getContext('2d')!
      for (let y = 0; y < baseCanvas.height; y += 256) {
        const part = ctx.getImageData(0, y, baseCanvas.width, Math.min(256, baseCanvas.height - y))
        processPixels(part.data, part.data, lut)
        ctx.putImageData(part, 0, y)
      }
    }

    const activeEffects = (recipe.effects ?? []).filter(e => e.enabled && e.strength > 0)
    const useLayers = hasActiveCreativeLayers(recipe.layers)
    if (!activeEffects.length && !useLayers) {
      canvas.width = baseCanvas.width
      canvas.height = baseCanvas.height
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(baseCanvas, 0, 0)
      return
    }

    const ownEngine = engine ? null : new ImageGpuEngine()
    const activeEngine = engine ?? ownEngine!
    try {
      if (!useLayers) {
        activeEngine.render(baseCanvas, canvas, activeEffects, lutRegistry, { forceCpu })
      } else {
        const gradedBase = document.createElement('canvas')
        try {
          if (activeEffects.length > 0) {
            activeEngine.render(baseCanvas, gradedBase, activeEffects, lutRegistry, { forceCpu })
          } else {
            gradedBase.width = baseCanvas.width
            gradedBase.height = baseCanvas.height
            gradedBase.getContext('2d')!.drawImage(baseCanvas, 0, 0)
          }
          compositeCreativeLayers(
            gradedBase,
            canvas,
            recipe.layers!,
            lutRegistry ?? new Map(),
            forceCpu ? null : activeEngine
          )
        } finally {
          gradedBase.width = gradedBase.height = 0
        }
      }
    } finally {
      ownEngine?.dispose()
    }
  } finally {
    baseCanvas.width = 0
    baseCanvas.height = 0
  }
}

export async function encodeEditedPng(
  source: HTMLImageElement,
  recipe: ImageRecipe,
  lutRegistry?: LutRegistry,
  engine?: ImageGpuEngine
) {
  const canvas = document.createElement('canvas')
  try {
    await ensureLayersFonts(recipe.layers)
    renderImageEdit(canvas, source, recipe, Infinity, lutRegistry, engine)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('PNG 编码失败')), 'image/png')
    })
    if (blob.size > 32 * 1024 * 1024) throw new Error('导出图片超过 32 MiB 上限，请适当裁切或缩小尺寸')
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('读取导出图片失败'))
      reader.readAsDataURL(blob)
    })
    return dataUrl.slice(dataUrl.indexOf(',') + 1)
  } finally {
    canvas.width = canvas.height = 0
  }
}
