import {tr as ui} from '../utils/uiLanguage.ts'
import {invoke} from '../bridge'
import {createImageOverlayLayer, prepareLegacyOverlay, type CreativeLayer} from './creativeLayers'
import {decodeImageKey, holdImages, validImageKey} from './creativeImages'
import type { Layer, Stack } from './artRenderer'
import type { ImageRecipe } from './imageEditing'

export type ReturnSession={
  pngUrl:string
  recipe?: ImageRecipe
  onApply:(pngUrl:string,recipe:ImageRecipe)=>Promise<void>
  onCancel:()=>void
}

export function loadImageKey(key:string){
  return decodeImageKey(key,()=>invoke<string>('creativeReadImage',{key}))
}
export async function storeImage(url:string){
  const key=await invoke<string>('creativeStoreImage',{dataUrl:url})
  if(!validImageKey(key))throw Error(ui('图层图片保存失败'))
  await decodeImageKey(key,async()=>url)
  return key
}
export async function createPngLayer(name:string,pngUrl:string,scale=1):Promise<CreativeLayer>{
  const imageKey=await storeImage(pngUrl)
  const {imageDataUrl,...layer}=createImageOverlayLayer(name,'')
  return {...layer,imageKey,scale}
}
function mediaUrl(path:string){
  const ascii=btoa(String.fromCharCode(...new TextEncoder().encode(path))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
  return 'https://ir-media.local/asset?path='+ascii
}
export async function importImageSource(item:string|File){
  const url=typeof item==='string'?mediaUrl(item):URL.createObjectURL(item)
  const name=typeof item==='string'?item.split(/[\\/]/).at(-1)!:item.name
  const image=new Image()
  const canvas=document.createElement('canvas')
  try{
    image.crossOrigin='anonymous'
    image.src=url
    await image.decode()
    const w=image.naturalWidth,h=image.naturalHeight
    if(!w||!h||Math.max(w,h)>8192||w*h>32*1024*1024)throw Error(ui('超出 8192 边长或 32 兆像素上限'))
    canvas.width=w;canvas.height=h
    canvas.getContext('2d')!.drawImage(image,0,0)
    return await createPngLayer((name||'粘贴图片').replace(/\.[^.]+$/,'').slice(0,48),canvas.toDataURL('image/png'))
  }catch(error){throw Error((name||'图片')+' · '+(error as Error).message)}
  finally{
    canvas.width=canvas.height=0
    if(typeof item!=='string')URL.revokeObjectURL(url)
  }
}
export async function prepareCreative(layers:readonly CreativeLayer[]){
  const keys=layers.flatMap(l=>l.imageKey?[l.imageKey]:[])
  const release=holdImages(keys)
  try{
    for(const l of layers){
      if(l.imageKey)await loadImageKey(l.imageKey)
      else if(l.kind==='image'&&l.imageDataUrl)await prepareLegacyOverlay(l.imageDataUrl)
    }
    return release
  }catch(err){release();throw err}
}
export function artKeys(page:Stack){
  const keys=new Set<string>()
  function visit(l:Layer){
    if(l.raster)keys.add(l.raster.key)
    l.parts?.forEach(visit)
  }
  page.layers.forEach(visit)
  return [...keys]
}
export async function prepareArt(page:Stack){
  const ids=artKeys(page),release=holdImages(ids)
  try{for(const key of ids)await loadImageKey(key);return release}
  catch(e){release();throw e}
}
export type TransferPreview={key:string;name:string;opacity:number;visible:boolean;blend?:GlobalCompositeOperation|Layer['blend']}
export type LayerClipboard={version:1,previews:TransferPreview[]} & (
  {origin:'prism';layers:CreativeLayer[]} | {origin:'art';page:Stack;width:number;height:number}
)
export async function writeLayers(payload:LayerClipboard){
  if(!payload.previews.length||payload.previews.length>48)throw Error(ui('请选择图层'))
  if(!await invoke<boolean>('creativeWriteClipboard',{payload}))throw Error(ui('无法复制图层'))
}
export async function readLayers():Promise<LayerClipboard>{
  const payload=await invoke<LayerClipboard|null>('creativeReadClipboard')
  if(!payload||payload.version!==1||!payload.previews?.length)throw Error(ui('IR 图层剪贴板为空'))
  return payload
}
