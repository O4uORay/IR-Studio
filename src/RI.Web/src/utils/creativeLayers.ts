import {validExtent,validMark,type Mark,type Extent} from '../creative/marks.ts'
import {drawMark} from '../creative/drawMark.ts'
import { tr as ui } from './uiLanguage.ts'
import {imageByKey,validImageKey} from './creativeImages.ts'
import {drawWithLayerMask,validLayerMask,type LayerMask} from './penPath.ts'
import {
  cloneEffectNode,
  validEffectNode,
  type AnyEffectNode
} from './imageEffects.ts'
import { runCpuEffectChain, type LutRegistry } from './imageCpuPipeline.ts'
import type { ImageGpuEngine } from './imageGpuEngine.ts'

export type CreativeLayerKind = 'base' | 'adjustment' | 'text' | 'solid' | 'image' | 'mark'

export type CreativeBlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'soft-light'
  | 'darken'
  | 'lighten'

export const BLEND_MODE_OPTIONS: { value: CreativeBlendMode; label: string }[] = [
  { value: 'source-over', label: '正常' },
  { value: 'multiply', label: '正片叠底' },
  { value: 'screen', label: '滤色' },
  { value: 'overlay', label: '叠加' },
  { value: 'soft-light', label: '柔光' },
  { value: 'darken', label: '变暗' },
  { value: 'lighten', label: '变亮' }
]

import { canvasFont, isWeight } from './fontRender.ts'
export interface TextLayerStyle {
  /** Absent in old projects. In that case use the old 400/700 bold switch. */
  fontWeight?: number
  wrap?:boolean;underline?:boolean;strike?:boolean;vertical?:boolean
  content: string
  fontFamily: string
  fontSize: number       // px relative to 1000px reference canvas width (scales proportionally on export!)
  bold: boolean
  italic: boolean
  color: string
  align: 'left' | 'center' | 'right'
  letterSpacing: number  // px
  lineHeight: number     // multiplier 0.9..2.5
  strokeColor: string
  strokeWidth: number    // 0..20
  shadowColor: string
  shadowBlur: number     // 0..40
  shadowOffsetX: number
  shadowOffsetY: number
  bgEnabled: boolean
  bgColor: string
  bgPadding: number
  bgRadius: number
}

export interface CreativeLayer {
  mark?:Mark
  frame?:Extent
  stretchX?:number
  stretchY?:number
  id: string
  kind: CreativeLayerKind
  name: string
  visible: boolean
  locked: boolean
  opacity: number          // 0..100
  blendMode: CreativeBlendMode
  /** Normalized center position (0..1) for text / image overlays */
  x?: number
  y?: number
  scale?: number           // 0.1..5
  rotation?: number        // -180..180 deg
  /** Independent non-destructive effect chain (primary feature of 'adjustment' layers!) */
  effects?: AnyEffectNode[]
  /** Text styling & content when kind === 'text' */
  text?: TextLayerStyle
  /** Fill color when kind === 'solid' */
  solidColor?: string
  /** Data URL for imported overlay image when kind === 'image' */
  imageDataUrl?: string
  imageKey?: string
  mask?: LayerMask
  paintSession?: { baseKey:string; strokes:import('./artRenderer').Stroke[] }
}

export const TEXT_STYLE_PRESETS: { id: string; name: string; patch: Partial<TextLayerStyle> }[] = [
  {
    id: 'cinema-sub',
    name: '电影字幕',
    patch: {
      fontFamily: 'Microsoft YaHei UI',
      fontSize: 40,
      bold: false,
      italic: false,
      color: '#ffffff',
      strokeColor: '#000000',
      strokeWidth: 2,
      shadowColor: 'rgba(0,0,0,0.75)',
      shadowBlur: 10,
      shadowOffsetY: 3,
      bgEnabled: false
    }
  },
  {
    id: 'editorial-serif',
    name: '杂志标题',
    patch: {
      fontFamily: 'Georgia, "Noto Serif SC", serif',
      fontSize: 64,
      bold: true,
      italic: false,
      color: '#fdfbf7',
      letterSpacing: 6,
      strokeWidth: 0,
      shadowColor: 'rgba(0,0,0,0.45)',
      shadowBlur: 18,
      shadowOffsetY: 6,
      bgEnabled: false
    }
  },
  {
    id: 'frosted-badge',
    name: '极简标签',
    patch: {
      fontFamily: 'Microsoft YaHei UI',
      fontSize: 34,
      bold: true,
      italic: false,
      color: '#ffffff',
      letterSpacing: 2,
      strokeWidth: 0,
      shadowBlur: 0,
      bgEnabled: true,
      bgColor: 'rgba(18, 22, 32, 0.72)',
      bgPadding: 14,
      bgRadius: 12
    }
  }
]

let layerSeq = 1
export function newLayerId(prefix = 'lyr'): string {
  layerSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${layerSeq.toString(36)}`
}

export function createDefaultTextStyle(content = '双击编辑文字'): TextLayerStyle {
  return {
    content,
    fontFamily: 'Microsoft YaHei UI',
    fontSize: 54,
    bold: true,
    italic: false,
    color: '#ffffff',
    align: 'center',
    letterSpacing: 2,
    lineHeight: 1.3,
    strokeColor: '#11131a',
    strokeWidth: 0,
    shadowColor: 'rgba(0, 0, 0, 0.55)',
    shadowBlur: 12,
    shadowOffsetX: 0,
    shadowOffsetY: 4,
    bgEnabled: false,
    bgColor: 'rgba(16, 19, 28, 0.68)',
    bgPadding: 14,
    bgRadius: 12
  }
}

export function createBaseLayer(): CreativeLayer {
  return {
    id: 'layer-base',
    kind: 'base',
    name: '原图底层',
    visible: true,
    locked: false,
    opacity: 100,
    blendMode: 'source-over'
  }
}

export function createAdjustmentLayer(name = '调整图层', effects: AnyEffectNode[] = []): CreativeLayer {
  return {
    id: newLayerId('adj'),
    kind: 'adjustment',
    name,
    visible: true,
    locked: false,
    opacity: 100,
    blendMode: 'source-over',
    effects: effects.map(cloneEffectNode)
  }
}

export function createTextLayer(name = '文字图层', content = '双击编辑文字'): CreativeLayer {
  return {
    id: newLayerId('txt'),
    kind: 'text',
    name,
    visible: true,
    locked: false,
    opacity: 100,
    blendMode: 'source-over',
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    text: createDefaultTextStyle(content)
  }
}

export function createSolidLayer(name = '纯色氛围层', color = '#f59e0b'): CreativeLayer {
  return {
    id: newLayerId('sol'),
    kind: 'solid',
    name,
    visible: true,
    locked: false,
    opacity: 22,
    blendMode: 'soft-light',
    solidColor: color
  }
}

export function createImageOverlayLayer(name: string, imageDataUrl: string): CreativeLayer {
  return {
    id: newLayerId('img'),
    kind: 'image',
    name,
    visible: true,
    locked: false,
    opacity: 100,
    blendMode: 'source-over',
    x: 0.5,
    y: 0.5,
    scale: 0.6,
    rotation: 0,
    imageDataUrl
  }
}

export function cloneCreativeLayer(layer: CreativeLayer): CreativeLayer {
  return {
    ...layer,
    id: layer.kind === 'base' ? 'layer-base' : newLayerId(layer.kind.slice(0, 3)),
    effects: layer.effects ? layer.effects.map(cloneEffectNode) : undefined,
    text: layer.text ? { ...layer.text } : undefined,
    ...(layer.mask?{mask:structuredClone(layer.mask)}:{}),
    ...(layer.mark?{mark:structuredClone(layer.mark)}:{}),
    ...(layer.paintSession?{paintSession:structuredClone(layer.paintSession)}:{})
  }
}

export function sanitizeCreativeLayers(raw: unknown): CreativeLayer[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const validKinds = new Set<CreativeLayerKind>(['base', 'adjustment', 'text', 'solid', 'image', 'mark'])
  const validBlends = new Set<CreativeBlendMode>(BLEND_MODE_OPTIONS.map(o => o.value))
  const out: CreativeLayer[] = []
  const seen=new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Partial<CreativeLayer>
    if (typeof obj.id !== 'string' || !obj.id || !validKinds.has(obj.kind as CreativeLayerKind)) continue
    if(seen.has(obj.id))throw Error(ui('图层标识重复'))
    seen.add(obj.id)
    if(obj.kind==='mark'&&!validMark(obj.mark))throw Error(ui('标注图层无效'))
    if(obj.frame&&(obj.kind!=='base'||!validExtent(obj.frame)))throw Error(ui('画布扩展无效'))
    if(obj.kind==='text'&&obj.text?.fontWeight!==undefined&&!isWeight(obj.text.fontWeight))throw Error(ui("图层字重无效"))
    if(obj.imageKey!==undefined&&!validImageKey(obj.imageKey))throw Error(ui("图层图片引用损坏"))
    if(obj.mask!==undefined&&!validLayerMask(obj.mask))throw Error(ui("图层蒙版无效，请先修复原工程"))
    if(obj.paintSession&&(!validImageKey(obj.paintSession.baseKey)||!Array.isArray(obj.paintSession.strokes)||
       obj.paintSession.strokes.some(s=>!s||!Array.isArray(s.points)||!Number.isFinite(s.size))))throw Error(ui("修绘记录无效"))
    out.push({
      id: obj.id,
      ...(obj.kind==='mark'&&obj.mark?{mark:structuredClone(obj.mark)}:{}),
      ...(obj.kind==='base'&&obj.frame?{frame:{...obj.frame}}:{}),
      ...(obj.stretchX&&Number.isFinite(obj.stretchX)?{stretchX:Math.sign(obj.stretchX)*Math.min(12,Math.max(.05,Math.abs(obj.stretchX)))}:{}),
      ...(obj.stretchY&&Number.isFinite(obj.stretchY)?{stretchY:Math.sign(obj.stretchY)*Math.min(12,Math.max(.05,Math.abs(obj.stretchY)))}:{}),
      kind: obj.kind as CreativeLayerKind,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.slice(0, 48) : '图层',
      visible: obj.visible !== false,
      locked: Boolean(obj.locked),
      opacity: typeof obj.opacity === 'number' && Number.isFinite(obj.opacity) ? Math.max(0, Math.min(100, Math.round(obj.opacity))) : 100,
      blendMode: validBlends.has(obj.blendMode as CreativeBlendMode) ? (obj.blendMode as CreativeBlendMode) : 'source-over',
      x: typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : undefined,
      y: typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : undefined,
      scale: typeof obj.scale === 'number' && Number.isFinite(obj.scale) ? Math.max(0.05, Math.min(8, obj.scale)) : undefined,
      rotation: typeof obj.rotation === 'number' && Number.isFinite(obj.rotation) ? Math.max(-360, Math.min(360, obj.rotation)) : undefined,
      effects: Array.isArray(obj.effects) ? obj.effects.filter(validEffectNode) : undefined,
      text: obj.kind === 'text' && obj.text && typeof obj.text === 'object'
        ? { ...createDefaultTextStyle(''), ...obj.text }
        : undefined,
      solidColor: typeof obj.solidColor === 'string' ? obj.solidColor : undefined,
      ...(validImageKey(obj.imageKey)?{imageKey:obj.imageKey}:{}),
      ...(obj.mask&&validLayerMask(obj.mask)?{mask:obj.mask}:{}),
      ...(obj.paintSession&&validImageKey(obj.paintSession.baseKey)&&Array.isArray(obj.paintSession.strokes)?{paintSession:obj.paintSession}:{}),
      imageDataUrl: typeof obj.imageDataUrl === 'string' ? obj.imageDataUrl : undefined
    })
  }
  return out.length > 0 ? out : undefined
}

const overlayImageCache = new Map<string, HTMLImageElement>()
export function getCachedOverlayImage(dataUrl: string, onLoad?: () => void): HTMLImageElement | null {
  if (!dataUrl) return null
  const existing = overlayImageCache.get(dataUrl)
  if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null
  const img = new Image()
  img.onload = () => onLoad?.()
  img.src = dataUrl
  overlayImageCache.set(dataUrl, img)
  if (overlayImageCache.size > 32) {
    const first = overlayImageCache.keys().next().value
    if (first) overlayImageCache.delete(first)
  }
  return img.complete && img.naturalWidth > 0 ? img : null
}

export async function prepareLegacyOverlay(dataUrl:string){
  if(!/^data:image\/(?:png|jpeg|webp|bmp);base64,/i.test(dataUrl))throw Error(ui("内嵌图片无效"))
  if(!getCachedOverlayImage(dataUrl))await overlayImageCache.get(dataUrl)!.decode()
}

// Shared by the hit area, preview and export. The caller owns the context.
export function measureTextLayer(ctx: CanvasRenderingContext2D, layer: CreativeLayer, canvasWidth: number) {
  const style = layer.text ?? createDefaultTextStyle()
  const refScale = canvasWidth / 1000
  const fontSizePx = Math.max(8, style.fontSize * refScale)
  const lineHeightPx = fontSizePx * Math.max(0.85, style.lineHeight || 1.3)
  let lines = style.vertical?Array.from(style.content||' '):(style.content || ' ').split(/\r?\n/)
  ctx.font = canvasFont(style,fontSizePx)
  ctx.textBaseline = 'middle'
  ctx.textAlign = style.align || 'center'

  const letterSpacingPx = (style.letterSpacing || 0) * refScale
  // Preserve ligatures, combining marks and emoji in both preview and full-size export.
  ctx.letterSpacing = `${letterSpacingPx}px`
  if(style.wrap&&!style.vertical){
    const limit=canvasWidth*.91/Math.max(.05,layer.scale??1)
    lines=lines.flatMap(text=>{
      if(ctx.measureText(text).width<=limit)return [text]
      const result:string[]=[]
      let current=''
      for(const char of Array.from(text)){
        if(current&&ctx.measureText(current+char).width>limit){result.push(current);current=''}
        current+=char
      }
      result.push(current);return result
    })
  }
  const widths = lines.map(line => ctx.measureText(line).width)
  const maxW = Math.max(fontSizePx * 0.8, ...widths)
  const totalH = lines.length * lineHeightPx

  const pad = style.bgEnabled ? Math.max(0, (style.bgPadding || 12) * refScale) : 0
  const boxW = maxW + pad * 2
  const boxH = totalH + pad * 2

  return { boxW, boxH, lines, totalH, lineHeightPx, maxW }
}

/**
 * Draw a Creative Text Layer onto any 2D canvas (preview OR full-resolution export)
 * with exact proportional scaling so preview & export match 1:1.
 */
export function drawTextLayerToContext(
  ctx: CanvasRenderingContext2D,
  layer: CreativeLayer,
  canvasWidth: number,
  canvasHeight: number
): { boxW: number; boxH: number; cx: number; cy: number } {
  const style = layer.text ?? createDefaultTextStyle()
  const refScale = canvasWidth / 1000
  const cx = (layer.x ?? 0.5) * canvasWidth
  const cy = (layer.y ?? 0.5) * canvasHeight
  const scale = layer.scale ?? 1
  const rotRad = ((layer.rotation ?? 0) * Math.PI) / 180

  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100))
  ctx.globalCompositeOperation = layer.blendMode || 'source-over'
  ctx.translate(cx, cy)
  ctx.rotate(rotRad)
  ctx.scale(scale, scale)

  const { boxW, boxH, lines, totalH, lineHeightPx, maxW } = measureTextLayer(ctx, layer, canvasWidth)
  if (style.bgEnabled) {
    const rad = Math.min(boxW * 0.5, boxH * 0.5, Math.max(0, (style.bgRadius || 10) * refScale))
    ctx.fillStyle = style.bgColor || 'rgba(16,19,28,0.68)'
    ctx.beginPath()
    ctx.roundRect(-boxW * 0.5, -boxH * 0.5, boxW, boxH, rad)
    ctx.fill()
  }

  const drawSpacedLine = (text: string, xAnchor: number, y: number, isStroke: boolean) => {
    if (isStroke) ctx.strokeText(text, xAnchor, y)
    else ctx.fillText(text, xAnchor, y)
  }

  const startY = -totalH * 0.5 + lineHeightPx * 0.5
  const xAnchor = style.align === 'left' ? -maxW * 0.5 : style.align === 'right' ? maxW * 0.5 : 0

  if (style.shadowBlur > 0 || style.shadowOffsetX || style.shadowOffsetY) {
    ctx.shadowColor = style.shadowColor || 'rgba(0,0,0,0.55)'
    ctx.shadowBlur = Math.max(0, style.shadowBlur * refScale)
    ctx.shadowOffsetX = (style.shadowOffsetX || 0) * refScale
    ctx.shadowOffsetY = (style.shadowOffsetY || 0) * refScale
  }

  for (let i = 0; i < lines.length; i++) {
    const y = startY + i * lineHeightPx
    if (style.strokeWidth > 0) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = style.strokeWidth * 2 * refScale
      ctx.strokeStyle = style.strokeColor || '#000000'
      drawSpacedLine(lines[i], xAnchor, y, true)
    }
    ctx.fillStyle = style.color || '#ffffff'
    drawSpacedLine(lines[i], xAnchor, y, false)
    if(style.underline||style.strike){
      const len=ctx.measureText(lines[i]).width+Math.max(0,Array.from(lines[i]).length-1)*style.letterSpacing*refScale
      const left=style.align==='left'?xAnchor:style.align==='right'?xAnchor-len:xAnchor-len/2
      if(style.underline)ctx.fillRect(left,y+style.fontSize*refScale*.54,len,Math.max(1,style.fontSize*refScale*.055))
      if(style.strike)ctx.fillRect(left,y,len,Math.max(1,style.fontSize*refScale*.055))
    }
  }

  ctx.restore()
  return { boxW: boxW * scale, boxH: boxH * scale, cx, cy }
}

/**
 * Composites a full non-destructive Creative Layer stack (bottom -> top) onto `targetCanvas`.
 * - `baseCanvas` already holds the oriented/cropped + base-chain graded base image.
 * - `adjustment` layers run their independent `effects[]` non-destructively over the composite of all layers below them!
 * - Uses shared WebGL2 `gpuEngine` when available, falling back seamlessly to shared CPU `runCpuEffectChain` (also used for exact export).
 */
export function compositeCreativeLayers(
  baseCanvas: HTMLCanvasElement,
  targetCanvas: HTMLCanvasElement,
  layers: readonly CreativeLayer[],
  lutRegistry: LutRegistry,
  gpuEngine?: ImageGpuEngine | null,
  onAsyncImageReady?: () => void
): void {
  const w = baseCanvas.width
  const h = baseCanvas.height
  if (targetCanvas.width !== w || targetCanvas.height !== h) {
    targetCanvas.width = w
    targetCanvas.height = h
  }
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  ctx.clearRect(0, 0, w, h)

  // Ensure base layer is drawn according to its visibility/opacity if present; otherwise draw baseCanvas directly
  const hasExplicitBase = layers.some(l => l.kind === 'base')
  if (!hasExplicitBase) {
    ctx.drawImage(baseCanvas, 0, 0)
  }

  let scratchCanvas: HTMLCanvasElement | null = null
  const getScratch = () => {
    if (!scratchCanvas) {
      scratchCanvas = document.createElement('canvas')
      scratchCanvas.width = w
      scratchCanvas.height = h
    }
    return scratchCanvas
  }

  try {
    for (const layer of layers) {
      if (!layer.visible || layer.opacity <= 0) continue

      function place(paint:(g:CanvasRenderingContext2D)=>void){
        ctx!.save()
        try{
          ctx!.globalAlpha = Math.min(1,layer.opacity / 100)
          ctx!.globalCompositeOperation = layer.blendMode || 'source-over'
          if(layer.mask?.enabled)drawWithLayerMask(ctx!,layer.mask,w,h,paint)
          else paint(ctx!)
        }finally{ctx!.restore()}
      }
      if (layer.kind === 'base') {
        place(dest=>dest.drawImage(baseCanvas,0,0))
        continue
      }
      if (layer.kind==='mark'&&layer.mark){
        place(dest=>drawMark(dest,layer,targetCanvas,w,h))
        continue
      }
      if (layer.kind === 'solid') {
        place(dest=>{dest.fillStyle=layer.solidColor||'#ffffff';dest.fillRect(0,0,w,h)})
        continue
      }

      if (layer.kind === 'image' && (layer.imageKey||layer.imageDataUrl)) {
        const img=layer.imageKey?imageByKey(layer.imageKey):getCachedOverlayImage(layer.imageDataUrl!,onAsyncImageReady)
        if(!img){if(layer.imageKey)throw Error('图片图层尚未载入 · '+layer.name);continue}
        const sc=(layer.scale??.6)*Math.min(w/img.naturalWidth,h/img.naturalHeight)
        const draw=(dest:CanvasRenderingContext2D)=>{
          dest.save()
          dest.translate((layer.x??.5)*w,(layer.y??.5)*h)
          dest.rotate((layer.rotation??0)*Math.PI/180);dest.scale(sc*(layer.stretchX??1),sc*(layer.stretchY??1))
          dest.drawImage(img,-img.naturalWidth*.5,-img.naturalHeight*.5)
          dest.restore()
        }
        const nodes=layer.effects?.filter(n=>n.enabled&&n.strength>0)??[]
        if(!nodes.length)place(draw)
        else{
          const input=getScratch(),g=input.getContext('2d',{willReadFrequently:true})!
          g.clearRect(0,0,w,h);draw(g)
          const out=document.createElement('canvas')
          out.width=w;out.height=h
          try{
            if(gpuEngine)gpuEngine.render(input,out,nodes,lutRegistry)
            else{
              const pixels=g.getImageData(0,0,w,h)
              const data=runCpuEffectChain(pixels.data,w,h,nodes,lutRegistry)
              pixels.data.set(data)
              out.getContext('2d')!.putImageData(pixels,0,0)
            }
            place(dest=>dest.drawImage(out,0,0))
          }finally{out.width=out.height=0}
        }
        continue
      }

      if (layer.kind === 'text') {
        if(layer.mask?.enabled)place(dest=>drawTextLayerToContext(dest,{...layer,blendMode:'source-over',opacity:100},w,h))
        else drawTextLayerToContext(ctx,layer,w,h)
        continue
      }

      if (layer.kind === 'adjustment') {
        const activeNodes = (layer.effects ?? []).filter(n => n.enabled && n.strength > 0)
        if (activeNodes.length === 0) continue

        // Snapshot composite of everything BELOW this adjustment layer
        const srcSnap = getScratch()
        const sctx = srcSnap.getContext('2d', { willReadFrequently: true })
        if (!sctx) continue
        sctx.clearRect(0, 0, w, h)
        sctx.drawImage(targetCanvas, 0, 0)

        let rendered: HTMLCanvasElement | null = null
        if (gpuEngine) {
          const outSnap = document.createElement('canvas')
          outSnap.width = w
          outSnap.height = h
          gpuEngine.render(srcSnap, outSnap, activeNodes, lutRegistry)
          rendered = outSnap
        } else {
          const imgData = sctx.getImageData(0, 0, w, h)
          const processed = runCpuEffectChain(imgData.data, w, h, activeNodes, lutRegistry)
          const outImg = new ImageData(new Uint8ClampedArray(processed.buffer as ArrayBuffer), w, h)
          sctx.putImageData(outImg, 0, 0)
          rendered = srcSnap
        }

        place(dest=>dest.drawImage(rendered!,0,0))

        if (rendered !== srcSnap) {
          rendered.width = rendered.height = 0
        }
      }
    }
  } finally {
    const sc = scratchCanvas as HTMLCanvasElement | null
    if (sc) {
      sc.width = sc.height = 0
    }
  }
}
