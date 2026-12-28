import {tr as ui} from '../utils/uiLanguage.ts'
import {composite,layer,uid,initialStack,type Layer,type Stack} from './artRenderer'
import {preserveClips,affected,rootSelection,selectedIds,validate,pick,ancestors} from './artTree'
import {BLEND_MODE_OPTIONS,cloneCreativeLayer,createImageOverlayLayer,sanitizeCreativeLayers,type CreativeLayer} from './creativeLayers'
import {storeImage,prepareArt,readLayers,writeLayers,prepareCreative} from './creativeResources'
import {blends} from './artFill'

export async function pasteToPrism(){
  const data=await readLayers()
  let layers:CreativeLayer[]
  if(data.origin==='prism'){
    const valid=sanitizeCreativeLayers(data.layers)
    if(!valid||valid.length!==data.layers.length||valid.some(l=>l.kind==='base'))throw Error(ui('复制图层不完整'))
    layers=valid.map(cloneCreativeLayer)
  }else{
    layers=data.previews.map(item=>{
      const {imageDataUrl,...raw}=createImageOverlayLayer(item.name,'')
      return {...raw,imageKey:item.key,scale:1,opacity:item.opacity,visible:item.visible,
        blendMode:BLEND_MODE_OPTIONS.find(o=>o.value===item.blend)?.value??raw.blendMode}
    })
  }
  const release=await prepareCreative(layers)
  return {layers,release}
}
export function renderArtLayer(page:Stack,l:Layer,width:number,height:number,vb:number){
  const canvas=document.createElement('canvas')
  try{
    canvas.width=width;canvas.height=height
    const group=affected(page.layers,[l.id]).map(item=>item===l?{...item,parent:undefined,clip:false,visible:true,opacity:100,blend:undefined}:item)
    composite(canvas.getContext('2d')!,{...page,layers:group},vb,undefined,width,height)
    return canvas.toDataURL('image/png')
  }finally{canvas.width=canvas.height=0}
}
export function detachedArt(page:Stack){
  const ids=selectedIds(page)
  const chosen=affected(page.layers,ids)
  const roots=rootSelection(page.layers,ids)
  const layers=chosen.map(l=>roots.includes(l)?{...l,parent:undefined,clip:!!l.clip&&chosen.some(p=>p.parent===l.parent&&!p.clip&&page.layers.indexOf(p)<page.layers.indexOf(l))}:l)
  return {layers,active:page.active,selection:ids,assets:page.assets}
}
export function removeArt(page:Stack){
  const selected=affected(page.layers,selectedIds(page))
  if(selected.some(l=>l.locked||ancestors(page.layers,l).some(p=>p.locked)))throw Error(ui('已锁定图层不可剪切'))
  const rest=page.layers.filter(l=>!selected.includes(l))
  if(!rest.length)return initialStack([])
  validate(rest);preserveClips(page.layers,rest)
  return {...page,layers:rest,active:rest.at(-1)!.id,selection:undefined}
}
export function duplicateArt(page:Stack,suffix=ui(' 副本')){
  const ids=selectedIds(page),roots=rootSelection(page.layers,ids),tree=affected(page.layers,ids)
  if(roots.some(l=>ancestors(page.layers,l).some(p=>p.locked)))throw Error(ui('请先解锁图层组'))
  const map=new Map(tree.map(l=>[l.id,uid()]))
  const copied=tree.map(l=>({...duplicateArtLayer(l),id:map.get(l.id)!,parent:l.parent?(map.get(l.parent)??l.parent):undefined,
    name:l.name+(roots.includes(l)?suffix:'')}))
  const next=page.layers.slice()
  next.splice(page.layers.indexOf(roots.at(-1)!)+1,0,...copied)
  validate(next);preserveClips(page.layers,next)
  return pick({...page,layers:next},ids.map(id=>map.get(id)!),map.get(page.active)!)
}
function duplicateArtLayer(l:Layer):Layer{
  return {...l,id:uid(),strokes:l.strokes.map(s=>({...s,id:uid()})),parts:l.parts?.map(duplicateArtLayer)}
}
export function placeArt(page:Stack,incoming:Stack){
  if(incoming.layers.length+page.layers.length>48)throw Error(ui('最多支持 48 个图层'))
  const idMap=new Map(incoming.layers.map(l=>[l.id,uid()]))
  const fresh=incoming.layers.map(l=>({...duplicateArtLayer(l),id:idMap.get(l.id)!,parent:l.parent?idMap.get(l.parent):undefined}))
  const next=[...page.layers,...fresh]
  validate(next);preserveClips(page.layers,next)
  return pick({...page,layers:next,assets:{...page.assets,...incoming.assets}},fresh.map(l=>l.id),fresh.at(-1)!.id)
}
export async function copyArt(page:Stack,width:number,height:number,vb:number){
  const previews=[]
  for(const l of rootSelection(page.layers,selectedIds(page))){
    const key=await storeImage(renderArtLayer(page,l,width,height,vb))
    previews.push({key,name:l.name,opacity:l.opacity,visible:l.visible,blend:l.blend})
  }
  await writeLayers({version:1,origin:'art',page:detachedArt(page),previews,width,height})
}
export async function pasteArt(page:Stack,width:number,height:number){
  const data=await readLayers()
  const incoming:Stack=data.origin==='art'&&width===data.width&&height===data.height?data.page:{
    layers:data.previews.map(p=>({...layer(p.name),raster:{key:p.key},opacity:p.opacity,visible:p.visible,
      blend:p.blend&&Object.hasOwn(blends,p.blend)?p.blend as keyof typeof blends:undefined})),assets:{},active:''}
  const next=placeArt(page,incoming)
  const release=await prepareArt(next)
  return {next,release}
}
