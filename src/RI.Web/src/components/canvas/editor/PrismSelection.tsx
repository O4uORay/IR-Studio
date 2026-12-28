import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useState} from 'react'
import {invoke} from '../../../bridge'
import {imageEditGeometry, renderImageEdit, type ImageRecipe} from '../../../utils/imageEditing'
import type {LutRegistry} from '../../../utils/imageCpuPipeline'
import {createAdjustmentLayer,type CreativeLayer} from '../../../utils/creativeLayers'
import {prepareCreative,createPngLayer} from '../../../utils/creativeResources'
import {createEffectNode} from '../../../utils/imageEffects'
import {drawWithLayerMask,maskCanvas,tracePath,type LayerMask} from '../../../utils/penPath'
import PenDesk,{type Action,type Style} from './PenDesk'
type Props={source:HTMLImageElement;recipe:ImageRecipe;layers:CreativeLayer[];activeId:string;registry:LutRegistry;
 initialBrush?:boolean;onClose:()=>void;onLayers:(layers:CreativeLayer[],id:string)=>void}
export function drawShape(width:number,height:number,mask:LayerMask,style:Style,fill:boolean){
 const can=document.createElement('canvas');can.width=width;can.height=height
 const ctx=can.getContext('2d')!
 ctx.fillStyle=ctx.strokeStyle=style.color;ctx.lineWidth=Math.max(1,style.size);ctx.lineJoin='round';ctx.lineCap='round'
 ctx.globalAlpha=mask.opacity/100
 ctx.beginPath();tracePath(ctx,mask.path,width,height)
 if(fill){
  ctx.fillRect(0,0,width,height)
  const alpha=maskCanvas(mask,width,height)
  ctx.globalAlpha=1;ctx.globalCompositeOperation='destination-in';ctx.drawImage(alpha,0,0)
  alpha.width=alpha.height=0
 }else ctx.stroke()
 return can
}
export default function PrismSelection({source,recipe,layers,activeId,registry,initialBrush,onClose,onLayers}:Props){
 const idx=Math.max(0,layers.findIndex(l=>l.id===activeId)),active=layers[idx]
 const geometry=imageEditGeometry(recipe,source.naturalWidth,source.naturalHeight)
 const [previewCanvas,set]=useState<HTMLCanvasElement>()
 const [error,fail]=useState('')
 useEffect(()=>{
   let live=true,release:(()=>void)|undefined
   const preview=document.createElement('canvas')
   async function build(){
     const ready=await prepareCreative(layers)
     if(!live){ready();return}
     release=ready
     renderImageEdit(preview,source,{...recipe,layers:layers.map(l=>l.id===active.id?{...l,mask:undefined,visible:true}:l)},1700,registry)
     if(live)set(preview)
   }
   void build().catch(e=>{if(live)fail(e.message)})
   return ()=>{live=false;release?.();preview.width=preview.height=0}
 },[])
 async function submit(action:Action,mask:LayerMask,style:Style){
   if(!previewCanvas)return
   if(action==='apply'||action==='clear'){
     onLayers(layers.map(l=>l===active?{...l,mask:action==='apply'?mask:undefined}:l),active.id)
     return
   }
   if(layers.length>=32&&action!=='copy')throw Error(ui("图层数量已达 32 层上限"))
   let layer:CreativeLayer
   if(action==='adjust'){
     layer={...createAdjustmentLayer(ui("局部调色"),[createEffectNode('colorBasic')]),mask}
   }else{
     const {width:w,height:h}=geometry
     const bitmap=action==='fill'||action==='stroke'?drawShape(w,h,mask,style,action==='fill'):document.createElement('canvas')
     if(action==='extract'||action==='copy'){
       const full=document.createElement('canvas')
       const layerStack=active.kind==='adjustment'?layers.slice(0,idx+1):layers.map(item=>({...item,visible:item===active,opacity:100,blendMode:'source-over' as const,mask:undefined}))
       renderImageEdit(full,source,{...recipe,layers:layerStack},Infinity,registry)
       bitmap.width=w;bitmap.height=h
       drawWithLayerMask(bitmap.getContext('2d')!,mask,w,h,ctx=>ctx.drawImage(full,0,0))
       full.width=full.height=0
     }
     const dataUrl=bitmap.toDataURL('image/png')
     bitmap.width=bitmap.height=0
     if(action==='copy'){await invoke('creativeSaveClipboardPng',{dataUrl});return}
     layer=await createPngLayer(action==='extract'?ui("选区 · ")+active.name:action==='fill'?ui("钢笔填充"):ui("钢笔描边"),dataUrl)
   }
   const next=layers.slice();next.splice(idx+1,0,layer)
   onLayers(next,layer.id)
 }
 if(!previewCanvas)return <div data-pen-editor className="pd-loading">{error||ui("正在准备画布…")} <button onClick={onClose}>{ui("返回")}</button></div>
 return <PenDesk title={active.name} close={onClose} submit={submit}
   width={geometry.width} height={geometry.height}
   preview={previewCanvas} initialBrush={initialBrush} initial={active.mask}/>
}
