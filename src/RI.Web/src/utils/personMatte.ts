import { tr as ui } from './uiLanguage.ts'
import {buildEdgeFrame,remainingMask,validSteps,type EdgeFrame} from './refineMatte.ts'
import {maskCanvas,validLayerMask,type LayerMask} from './penPath.ts'

/** Compact, portable source-space alpha matte shared by stills and timeline images. */
export type PersonMatte = {maskUrl:string; enabled:boolean; softness:number; edge:number; repair?:LayerMask}
export type Segmentation = {maskUrl:string; width:number;height:number;model:string;device:string;elapsedMs:number}
export function validMatte(m:PersonMatte){
  return !!m&&typeof m.enabled==='boolean'&&typeof m.maskUrl==='string'&&m.maskUrl.length<=2000000&&
    m.maskUrl.startsWith('data:image/png;base64,iVBORw0KGgo')&&Number.isFinite(m.softness)&&m.softness>=0&&m.softness<=12&&
    Number.isFinite(m.edge)&&Math.abs(m.edge)<=60&&
    (m.repair===undefined||(validLayerMask(m.repair)&&validSteps(m.repair)))
}
const frames=new WeakMap<PersonMatte,EdgeFrame>()
export function matteSource<T extends CanvasImageSource>(m:PersonMatte|undefined,original:T):T|HTMLCanvasElement{
  return m?.enabled?frames.get(m)?.rgb??original:original
}
const prepared=new WeakMap<PersonMatte,HTMLCanvasElement>()
// Keep edge processing on the AI seed only. A repaired PNG would destroy the
// original matte, lose stroke history and cap the export at preview resolution.
export function withRepair(person:PersonMatte,repair:LayerMask,frame?:EdgeFrame):PersonMatte{
  if(!validLayerMask(repair)||!validSteps(repair))throw Error(ui("人物蒙版格式无效"))
  const {repair:_old,...base}=person
  const edited=repair.refinements?.length||repair.path.length||repair.strokes?.length||repair.invert||repair.opacity!==100
  const next=edited?{...base,repair}:base
  const seed=prepared.get(person)
  if(seed)prepared.set(next,seed)
  if(frame&&repair.refinements?.length)frames.set(next,frame)
  return next
}
export function repairHistory(mask:LayerMask):LayerMask[]{
  const history:LayerMask[]=[]
  let count=mask.strokes?.length??0,passes=mask.refinements?.length??0
  while((count||passes)&&history.length<60){
    if(passes&&mask.refinements![passes-1].after===count)passes--
    else count--
    const older={...mask,strokes:mask.strokes?.slice(0,count)}
    if(mask.refinements)older.refinements=mask.refinements.slice(0,passes)
    history.unshift(older)
  }
  return history
}
export function matteSeed(m:PersonMatte){
  const seed=prepared.get(m)
  if(!seed)throw Error(ui("正在准备人物蒙版"))
  return seed
}
const images=new Map<string,Promise<HTMLImageElement>>()
async function decode(mask:string){
  if(!images.has(mask)){
    const img=new Image();img.src=mask
    images.set(mask,img.decode().then(()=>img))
    if(images.size>4)images.delete(images.keys().next().value!)
  }
  return images.get(mask)!
}
export async function prepareMatte(m?:PersonMatte,source?:HTMLImageElement,signal?:AbortSignal){
  if(!m?.enabled)return
  await prepareSeed(m)
  if(m.repair?.refinements?.length&&!frames.has(m)){
    if(!source)throw Error(ui("请先载入精修所需的原图"))
    const frame=await buildEdgeFrame(matteSeed(m),source,m.repair,signal)
    if(frame)frames.set(m,frame)
  }
}
async function prepareSeed(m:PersonMatte){
  if(!m?.enabled||prepared.has(m))return
  if(!validMatte(m))throw Error(ui("人物蒙版格式无效"))
  const img=await decode(m.maskUrl)
  const can=document.createElement('canvas')
  if(!img.width||!img.height||img.width>2048||img.height>2048)throw Error(ui("人物蒙版尺寸无效"))
  can.width=img.width;can.height=img.height
  const ctx=can.getContext('2d')!
  if(m.softness)ctx.filter='blur('+m.softness+'px)'
  ctx.drawImage(img,0,0)
  if(m.edge){
    const rgba=ctx.getImageData(0,0,can.width,can.height)
    // Shift the transition while preserving fully transparent/opaque pixels.
    const t=Math.exp(m.edge/18)
    for(let i=3;i<rgba.data.length;i+=4){
      const a=rgba.data[i]/255
      rgba.data[i]=255*a/(a+(1-a)*t)
    }
    ctx.putImageData(rgba,0,0)
  }
  prepared.set(m,can)
}
export function applyMatte(ctx:CanvasRenderingContext2D,m:PersonMatte|undefined,x:number,y:number,w:number,h:number){
  if(!m?.enabled)return
  const frame=frames.get(m)
  if(m.repair?.refinements?.length&&!frame)throw Error(ui("精修尚未准备好"))
  const seed=frame?.seed??matteSeed(m)
  const repair=m.repair?.enabled?remainingMask(m.repair,frame):undefined
  // Keep the brush in original-image space, including when Prism draws
  // through a crop, a flip or a rotated preview transform.
  const tx=repair&&ctx.getTransform?.()
  const scale=tx?Math.min(1,Math.max(Math.hypot(tx.a,tx.b),Math.hypot(tx.c,tx.d))):1
  const alpha=repair&&(!frame||repair.strokes?.length||repair.invert)?maskCanvas(repair,Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)),seed):undefined
  ctx.save()
  try{
    ctx.globalCompositeOperation='destination-in';ctx.globalAlpha=(repair?.opacity??100)/100;ctx.filter='none'
    ctx.drawImage(alpha??seed,x,y,w,h)
  }finally{
    ctx.restore()
    if(alpha)alpha.width=alpha.height=0
  }
}
export function matteFrom(result:Segmentation):PersonMatte{
  const m={maskUrl:result.maskUrl,enabled:true,softness:0,edge:0}
  if(!validMatte(m))throw Error(ui("请检查本地模型或缩小素材后重试"))
  return m
}
