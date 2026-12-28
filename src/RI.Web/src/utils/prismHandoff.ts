import { tr as ui } from './uiLanguage.ts'
import {
  BUILTIN_PRESETS,
  cloneEffectNode,
  createEffectNode,
  sanitizeCropRect,
  type AnyEffectNode,
  type ColorBasicParams,
  type EditorPreset,
  type PixelCropRect
} from './imageEffects.ts'
import {createBaseLayer,sanitizeCreativeLayers,type CreativeLayer} from './creativeLayers.ts'
import {validMatte,type PersonMatte} from './personMatte.ts'
import type { ImageRecipe } from './imageEditing.ts'

export const extraSliders=['brightness','highlights','shadows','tint','clarity'] as const
export interface ViewerQuickColor {
  brightness?:number;highlights?:number;shadows?:number;tint?:number;clarity?:number
  exposure: number    // -2.0 .. +2.0 EV (within ColorBasicParams -4..+4)
  contrast: number    // -100 .. +100
  saturation: number  // -100 .. +100
  temperature: number // -100 .. +100
}

export const DEFAULT_VIEWER_QUICK_COLOR: ViewerQuickColor = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0
}

export interface NormalizedCropRect {
  x: number      // 0 .. 1
  y: number      // 0 .. 1
  width: number  // 0 .. 1
  height: number // 0 .. 1
}

export interface PrismHandoffDraft {
  layers?:CreativeLayer[]
  person?:PersonMatte
  angle?: number
  flipX?: boolean
  flipY?: boolean
  cropRect?: PixelCropRect
  normalizedCrop?: NormalizedCropRect
  colorBasic?: Partial<ViewerQuickColor>
  presetId?: string
  presetName?: string
  presetEffects?: AnyEffectNode[]
  source?: 'viewer' | 'standalone-viewer' | 'library'
}

export interface PrismHandoffResult {
  recipe: ImageRecipe
  applied: boolean
  appliedSummary: string[]
  focusEffectId?: string
}

export const PRISM_FAVORITE_PRESETS_KEY = 'ir-prism-favorite-presets'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * Normalizes rotation into ImageRecipe quarter-turn units (0 = 0°, 1 = 90° CW, 2 = 180°, 3 = 270° CW).
 * Accepts either quarter-turns (-3..3) or degrees (±90, ±180, ±270, etc.).
 */
export function normalizeAngleTurns(angle?: number): number {
  if (typeof angle !== 'number' || !Number.isFinite(angle)) return 0
  const turns = Math.abs(angle) >= 45 ? Math.round(angle / 90) : Math.round(angle)
  return ((turns % 4) + 4) % 4
}

export function isFullNormalizedCrop(crop?: NormalizedCropRect | null): boolean {
  if (!crop) return true
  return (
    Math.abs(crop.x) < 0.002 &&
    Math.abs(crop.y) < 0.002 &&
    Math.abs(crop.width - 1) < 0.002 &&
    Math.abs(crop.height - 1) < 0.002
  )
}

export function hasQuickColorChanges(color?: Partial<ViewerQuickColor> | null): boolean {
  if (!color) return false
  return (
    Math.abs(color.exposure ?? 0) > 0.005 ||
    Math.abs(color.contrast ?? 0) > 0.25 ||
    Math.abs(color.saturation ?? 0) > 0.25 ||
    Math.abs(color.temperature ?? 0) > 0.25||extraSliders.some(k=>Math.abs(color[k]??0)>.25)
  )
}

export function hasPrismHandoffChanges(draft?: PrismHandoffDraft | null): boolean {
  if (!draft) return false
  if(draft.person||draft.layers?.some(l=>l.kind!=='base'||l.frame||l.mask||!l.visible||l.opacity!==100||l.locked||l.blendMode!=='source-over'))return true
  if (normalizeAngleTurns(draft.angle) !== 0) return true
  if (Boolean(draft.flipX) || Boolean(draft.flipY)) return true
  if (draft.cropRect) return true
  if (draft.normalizedCrop && !isFullNormalizedCrop(draft.normalizedCrop)) return true
  if (hasQuickColorChanges(draft.colorBasic)) return true
  if (draft.presetEffects && draft.presetEffects.length > 0) return true
  if (draft.presetId && draft.presetId !== 'preset-clean-reset') return true
  return false
}

export function normalizeHandoffDraft(raw?: PrismHandoffDraft | null): PrismHandoffDraft | undefined {
  if (!raw || !hasPrismHandoffChanges(raw)) return undefined
  const out: PrismHandoffDraft = {}
  if(raw.layers)out.layers=sanitizeCreativeLayers(raw.layers)
  if(raw.person&&validMatte(raw.person))out.person=raw.person
  const angle = normalizeAngleTurns(raw.angle)
  if (angle !== 0) out.angle = angle
  if (raw.flipX) out.flipX = true
  if (raw.flipY) out.flipY = true
  if (raw.cropRect) {
    out.cropRect = {
      x: Math.round(raw.cropRect.x),
      y: Math.round(raw.cropRect.y),
      width: Math.max(1, Math.round(raw.cropRect.width)),
      height: Math.max(1, Math.round(raw.cropRect.height))
    }
  } else if (raw.normalizedCrop && !isFullNormalizedCrop(raw.normalizedCrop)) {
    const x = clamp(raw.normalizedCrop.x, 0, 0.98)
    const y = clamp(raw.normalizedCrop.y, 0, 0.98)
    const width = clamp(raw.normalizedCrop.width, 0.02, 1 - x)
    const height = clamp(raw.normalizedCrop.height, 0.02, 1 - y)
    out.normalizedCrop = { x, y, width, height }
  }
  if (hasQuickColorChanges(raw.colorBasic)) {
    out.colorBasic = {
      exposure: Number(clamp(raw.colorBasic?.exposure ?? 0, -4, 4).toFixed(2)),
      contrast: Math.round(clamp(raw.colorBasic?.contrast ?? 0, -100, 100)),
      saturation: Math.round(clamp(raw.colorBasic?.saturation ?? 0, -100, 100)),
      temperature: Math.round(clamp(raw.colorBasic?.temperature ?? 0, -100, 100))
    }
  }
  if(out.colorBasic)for(const k of extraSliders){
    const value=raw.colorBasic?.[k]
    if(typeof value==='number'&&Number.isFinite(value))out.colorBasic[k]=Math.round(clamp(value,-100,100))
  }
  if (raw.presetId && raw.presetId !== 'preset-clean-reset') {
    out.presetId = raw.presetId
    if (raw.presetName) out.presetName = raw.presetName
  }
  if (raw.presetEffects && raw.presetEffects.length > 0) {
    // Allocate effect IDs only when inserting into a recipe. A snapshot must be stable.
    out.presetEffects = structuredClone(raw.presetEffects)
  }
  if (raw.source) out.source = raw.source
  return out
}

/**
 * Losslessly converts & merges a Viewer lightweight edit draft into a full IR Prism ImageRecipe.
 * - Never flattens pixels.
 * - Preserves existing saved project layers & effect nodes when merging on top of an existing recipe.
 */
export function applyPrismHandoffToRecipe(
  baseRecipe: ImageRecipe,
  draft: PrismHandoffDraft | null | undefined,
  options: {
    naturalWidth: number
    naturalHeight: number
    presets?: readonly EditorPreset[]
  }
): PrismHandoffResult {
  const clean = normalizeHandoffDraft(draft)
  if (!clean) {
    return { recipe: baseRecipe, applied: false, appliedSummary: [] }
  }

  const summary: string[] = []
  const nextAngle = normalizeAngleTurns(normalizeAngleTurns(baseRecipe.angle) + (clean.angle ?? 0))
  const nextFlipX = Boolean(baseRecipe.flipX) !== Boolean(clean.flipX)
  const nextFlipY = Boolean(baseRecipe.flipY) !== Boolean(clean.flipY)
  if (clean.angle || clean.flipX || clean.flipY) {
    summary.push(ui("旋转/翻转"))
  }

  const swapAxes = nextAngle % 2 === 1
  const orientedW = Math.max(1, Math.round(swapAxes ? options.naturalHeight : options.naturalWidth))
  const orientedH = Math.max(1, Math.round(swapAxes ? options.naturalWidth : options.naturalHeight))

  let nextCropRect = baseRecipe.cropRect
  let clearLegacyCrop = false
  if (clean.cropRect) {
    nextCropRect = sanitizeCropRect(clean.cropRect, orientedW, orientedH)
    clearLegacyCrop = true
    summary.push(ui("裁剪"))
  } else if (clean.normalizedCrop) {
    const pxRect: PixelCropRect = {
      x: Math.round(clean.normalizedCrop.x * orientedW),
      y: Math.round(clean.normalizedCrop.y * orientedH),
      width: Math.max(1, Math.round(clean.normalizedCrop.width * orientedW)),
      height: Math.max(1, Math.round(clean.normalizedCrop.height * orientedH))
    }
    nextCropRect = sanitizeCropRect(pxRect, orientedW, orientedH)
    clearLegacyCrop = true
    summary.push(ui("裁剪"))
  }

  const nextEffects: AnyEffectNode[] = (baseRecipe.effects ?? []).map(node => structuredClone(node))
  let focusEffectId: string | undefined

  if (clean.colorBasic && hasQuickColorChanges(clean.colorBasic)) {
    const overrides: Partial<ColorBasicParams> = {
      exposure: clean.colorBasic.exposure ?? 0,
      contrast: clean.colorBasic.contrast ?? 0,
      saturation: clean.colorBasic.saturation ?? 0,
      temperature: clean.colorBasic.temperature ?? 0,
      highlights:clean.colorBasic.highlights??0,shadows:clean.colorBasic.shadows??0,
      tint:clean.colorBasic.tint??0,brightness:clean.colorBasic.brightness??0
    }
    const basicNode = createEffectNode('colorBasic', overrides, 100)
    nextEffects.push(basicNode)
    if(clean.colorBasic.clarity)nextEffects.push(createEffectNode('detail',{clarity:clean.colorBasic.clarity},100))
    focusEffectId = basicNode.id
    summary.push(ui("基础调色"))
  }

  let presetNodes: AnyEffectNode[] = []
  if (clean.presetEffects && clean.presetEffects.length > 0) {
    presetNodes = clean.presetEffects.map(cloneEffectNode)
  } else if (clean.presetId) {
    const catalog = options.presets && options.presets.length > 0 ? options.presets : BUILTIN_PRESETS
    const found = catalog.find(p => p.id === clean.presetId)
      ?? BUILTIN_PRESETS.find(p => p.id === clean.presetId)
    if (found && found.effects.length > 0) {
      presetNodes = found.effects.map(cloneEffectNode)
    }
  }

  if (presetNodes.length > 0) {
    nextEffects.push(...presetNodes)
    if (!focusEffectId) focusEffectId = presetNodes[0].id
    summary.push(clean.presetName ? ui('预设「{}」',clean.presetName) : ui("外观预设"))
  }

  let layers=baseRecipe.layers
  if(clean.layers?.length){
    const incoming=clean.layers.find(l=>l.kind==='base')
    const base=layers?.length?[...layers]:[createBaseLayer()]
    const idSet=new Set(base.map(l=>l.id))
    for(const item of clean.layers){
      if(item.kind==='base')continue
      if(idSet.has(item.id)){
        const index=base.findIndex(l=>l.id===item.id&&l.kind!=='base')
        if(index>=0)base[index]=item
      }else{base.push(item);idSet.add(item.id)}
    }
    if(base.length>32)throw Error(ui('最多支持 32 个图层，当前操作未应用'))
    // The explicit base is an ordered layer. Preserve existing project-only
    // layers while placing the viewer stack around that base in its own order.
    if(incoming){
      const common=new Set(clean.layers.map(l=>l.id))
      const original=base.find(l=>l.kind==='base')??createBaseLayer()
      const split=base.indexOf(original)
      const pivot=clean.layers.indexOf(incoming)
      const retained=(l:CreativeLayer)=>l.kind!=='base'&&!common.has(l.id)
      const source={...original,...incoming,
        frame:incoming.frame??original.frame,mask:incoming.mask??original.mask}
      layers=[
        ...base.slice(0,Math.max(0,split)).filter(retained),
        ...clean.layers.slice(0,pivot),
        source,
        ...base.slice(split+1).filter(retained),
        ...clean.layers.slice(pivot+1)
      ]
      if(layers.length>32)throw Error(ui('最多支持 32 个图层，当前操作未应用'))
    }else layers=base
    summary.push(ui('图层'))
  }
  if(clean.person)summary.push(ui('人像抠图'))
  const nextRecipe: ImageRecipe = {
    ...baseRecipe,
    ...(layers?{layers}:{}),
    ...(clean.person?{person:clean.person}:{}),
    angle: nextAngle,
    flipX: nextFlipX,
    flipY: nextFlipY,
    left: clearLegacyCrop ? 0 : baseRecipe.left,
    right: clearLegacyCrop ? 0 : baseRecipe.right,
    top: clearLegacyCrop ? 0 : baseRecipe.top,
    bottom: clearLegacyCrop ? 0 : baseRecipe.bottom,
    cropRect: nextCropRect,
    effects: nextEffects
  }

  return {
    recipe: nextRecipe,
    applied: summary.length > 0,
    appliedSummary: summary,
    focusEffectId
  }
}

export function loadFavoritePresetIds(): string[] {
  try {
    const raw = localStorage.getItem(PRISM_FAVORITE_PRESETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function saveFavoritePresetIds(ids: readonly string[]): void {
  try {
    localStorage.setItem(PRISM_FAVORITE_PRESETS_KEY, JSON.stringify([...new Set(ids)]))
  } catch { /* ignore */ }
}

/**
 * Resolves the concise list of presets shown in Viewer quick-edit bar:
 * 1) User-favorited presets first (from both userPresets and BUILTIN_PRESETS)
 * 2) If user hasn't favorited any yet, falls back to 4 curated non-reset built-in looks.
 */
export function resolveViewerQuickPresets(
  userPresets: readonly EditorPreset[],
  favoriteIds: readonly string[]
): EditorPreset[] {
  const all = [...userPresets, ...BUILTIN_PRESETS].filter(p => p.id !== 'preset-clean-reset')
  if (favoriteIds.length > 0) {
    const favSet = new Set(favoriteIds)
    const favs = all.filter(p => favSet.has(p.id))
    if (favs.length > 0) return favs.slice(0, 8)
  }
  return BUILTIN_PRESETS.filter(p => p.id !== 'preset-clean-reset').slice(0, 4)
}
