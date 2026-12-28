import { tr as ui } from './uiLanguage.ts'

// These keys are serialized in v3 pages. The existing Canvas operations keep their
// original names and stay on the native path (no image readback).
export const blends = {
  get 'source-over'(){ return ui("正常") },
  get darken(){ return ui("变暗") },
  get multiply(){ return ui("正片叠底") },
  get 'color-burn'(){ return ui("颜色加深") },
  get 'linear-burn'(){ return ui("线性加深") },
  get lighten(){ return ui("变亮") },
  get screen(){ return ui("滤色") },
  get 'color-dodge'(){ return ui("颜色减淡") },
  get 'linear-dodge'(){ return ui("线性减淡") },
  get overlay(){ return ui("叠加") },
  get 'soft-light'(){ return ui("柔光") },
  get 'hard-light'(){ return ui("强光") },
  get 'vivid-light'(){ return ui("亮光") },
  get 'linear-light'(){ return ui("线性光") },
  get 'pin-light'(){ return ui("点光") },
  get 'hard-mix'(){ return ui("实色混合") },
  get difference(){ return ui("差值") },
  get exclusion(){ return ui("排除") },
  get subtract(){ return ui("减去") },
  get divide(){ return ui("划分") },
  get hue(){ return ui("色相") },
  get saturation(){ return ui("饱和度") },
  get color(){ return ui("颜色") },
  get luminosity(){ return ui("明度") },
  get 'stencil-alpha'(){ return ui("模板 Alpha") },
  get 'stencil-luma'(){ return ui("模板亮度") },
  get 'silhouette-alpha'(){ return ui("轮廓 Alpha") },
  get 'silhouette-luma'(){ return ui("轮廓亮度") }
}
export type ArtBlend = keyof typeof blends
export const blendGroups: readonly {label:string; modes:readonly ArtBlend[]}[] = [
  {get label(){return ui("基础")}, modes:['source-over']},
  {get label(){return ui("变暗")}, modes:['darken','multiply','color-burn','linear-burn']},
  {get label(){return ui("变亮")}, modes:['lighten','screen','color-dodge','linear-dodge']},
  {get label(){return ui("对比")}, modes:['overlay','soft-light','hard-light','vivid-light','linear-light','pin-light','hard-mix']},
  {get label(){return ui("差值")}, modes:['difference','exclusion','subtract','divide']},
  {get label(){return ui("颜色")}, modes:['hue','saturation','color','luminosity']},
  {get label(){return ui("Alpha 合成")}, modes:['stencil-alpha','stencil-luma','silhouette-alpha','silhouette-luma']}
]

type PixelBlend = Exclude<ArtBlend,GlobalCompositeOperation>
type Matte = Extract<PixelBlend, `stencil-${string}` | `silhouette-${string}`>
type ColorBlend = Exclude<PixelBlend,Matte>
function isMatte(mode:PixelBlend): mode is Matte {
  return mode === 'stencil-alpha' || mode === 'stencil-luma' || mode === 'silhouette-alpha' || mode === 'silhouette-luma'
}
export function isPixelBlend(mode?:ArtBlend | GlobalCompositeOperation): mode is PixelBlend {
  return !!mode && (Object.hasOwn(formulas,mode) || isMatte(mode as PixelBlend))
}

// One lazily built 64 KiB lookup per RGB mode, independent of page dimensions.
// Channel math uses unassociated sRGB bytes. Clamped assignment handles saturation.
const formulas:Record<ColorBlend,(back:number,source:number)=>number> = {
  'linear-burn':(b,s)=>b+s-255,
  'linear-dodge':(b,s)=>b+s,
  'vivid-light':(b,s)=>s<128
    ? b===255 ? 255 : s===0 ? 0 : 255-255*(255-b)/(2*s)
    : b===0 ? 0 : s===255 ? 255 : 255*b/(2*(255-s)),
  'linear-light':(b,s)=>b+2*s-255,
  'pin-light':(b,s)=>s<128 ? Math.min(b,2*s) : Math.max(b,2*s-255),
  'hard-mix':(b,s)=>b+s<255 ? 0 : 255,
  subtract:(b,s)=>b-s,
  divide:(b,s)=>s===0 ? 255 : 255*b/s
}
const tables = new Map<ColorBlend,Uint8ClampedArray>()
function lookup(mode:ColorBlend){
  const cached = tables.get(mode)
  if(cached)return cached
  const fn = formulas[mode], table = new Uint8ClampedArray(65536)
  for(let i=0;i<table.length;i++)table[i]=fn(i>>8,i&255)
  tables.set(mode,table)
  return table
}

export function blendPixels(dst:Uint8ClampedArray,src:Uint8ClampedArray,mode:PixelBlend,opacity:number){
  if(opacity<=0)return
  if(isMatte(mode)){
    // Opacity fades the matte's effect. Even a fully transparent source pixel
    // matters for a stencil, which retains only the covered backdrop.
    const luma=mode==='stencil-luma'||mode==='silhouette-luma'
    const stencil=mode==='stencil-alpha'||mode==='stencil-luma'
    for(let i=0;i<dst.length;i+=4){
      if(!dst[i+3])continue
      let coverage=src[i+3]/255
      if(luma)coverage*=(.2126*src[i]+.7152*src[i+1]+.0722*src[i+2])/255
      dst[i+3]*=1-opacity*(stencil?1-coverage:coverage)
      if(!dst[i+3])dst[i]=dst[i+1]=dst[i+2]=0
    }
    return
  }
  const table=lookup(mode)
  for(let i=0;i<dst.length;i+=4){
    const alpha=src[i+3]*opacity
    if(!alpha)continue
    const base=dst[i+3]
    if(base===255 && alpha===255){
      dst[i]=table[(dst[i]<<8)|src[i]]
      dst[i+1]=table[(dst[i+1]<<8)|src[i+1]]
      dst[i+2]=table[(dst[i+2]<<8)|src[i+2]]
      continue
    }
    // W3C source-over: apply the blend function only where the layers overlap.
    const overlap=base*alpha/255, back=base-overlap, front=alpha-overlap, out=back+alpha
    for(let k=i;k<i+3;k++){
      dst[k]=(back*dst[k]+front*src[k]+overlap*table[(dst[k]<<8)|src[k]])/out
    }
    dst[i+3]=out
  }
}

// Coordinates are already in backing-store pixels, even on translated preview tiles.
// At most two 1 MiB RGBA strips are needed per step, including at 4K.
export function drawPixelBlend(target:CanvasRenderingContext2D,source:HTMLCanvasElement,mode:PixelBlend,opacity:number,
  x=0,y=0,width=target.canvas.width,height=target.canvas.height,offsetX=0,offsetY=0){
  if(width<=0||height<=0||opacity<=0)return
  const src=source.getContext('2d')!
  const rows=Math.max(1,Math.floor(262144/width))
  for(let top=y;top<y+height;top+=rows){
    const count=Math.min(rows,y+height-top)
    const dst=target.getImageData(x,top,width,count)
    const front=src.getImageData(x+offsetX,top+offsetY,width,count)
    blendPixels(dst.data,front.data,mode,opacity)
    target.putImageData(dst,x,top)
  }
}
