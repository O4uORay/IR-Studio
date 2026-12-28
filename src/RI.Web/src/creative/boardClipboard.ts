import type {CreativeLayer as Layer} from '../utils/creativeLayers'
import {createBaseLayer} from '../utils/creativeLayers'
import {createPngLayer,prepareCreative,storeImage,writeLayers} from '../utils/creativeResources'
import {duplicateCreative,removeCreative} from '../utils/creativeOps'
import {encodeEditedPng,type ImageRecipe} from '../utils/imageEditing'
import type {LutRegistry} from '../utils/imageCpuPipeline'
import type {BoardDoc} from './boardModel'

// Keep the editable objects and produce the cross-editor PNGs only on copy or cut.
// The caller commits a removal only after the complete clipboard write succeeds.
export async function transferLayers(action:'copy'|'cut'|'duplicate',doc:BoardDoc,ids:string[],
 source:HTMLImageElement,recipe:ImageRecipe,registry:LutRegistry,check:()=>void){
     const cut=action==='cut'?removeCreative(doc.layers,ids):null
     const chosen=doc.layers.filter(l=>ids.includes(l.id))
     const base=chosen.find(l=>l.kind==='base')
     const bitmap=async(l:Layer)=>{
       const only={...l,visible:true,opacity:100,blendMode:'source-over' as const}
       const bottom=doc.layers.find(l=>l.kind==='base')??createBaseLayer()
       const layers=l===base?[only]:l.kind==='adjustment'?[...doc.layers.slice(0,doc.layers.indexOf(l)),only]:[{...bottom,visible:false},only]
       const release=await prepareCreative(layers)
       try{return 'data:image/png;base64,'+await encodeEditedPng(source,{...recipe,person:doc.person,layers},registry)}
       finally{release()}
     }
     const original=base?{...await createPngLayer(base.name,await bitmap(base)),opacity:base.opacity,visible:base.visible,blendMode:base.blendMode}:undefined
     check()
     if(action==='duplicate'){
       return duplicateCreative(doc.layers,ids,original)
     }
     const previews=[]
     for(const layer of chosen){
       const key=layer===base?original!.imageKey!:await storeImage(await bitmap(layer))
       previews.push({key,name:layer.name,opacity:layer.opacity,visible:layer.visible,blend:layer.blendMode})
     }
     check()
     await writeLayers({version:1,origin:'prism',layers:chosen.map(l=>l===base?original!:l),previews})
     check()
     return cut
}
