import {useLayoutEffect,useRef,useState} from 'react'
import {prepareCreative} from '../utils/creativeResources'
import {createProPreview,imageEditGeometry,type ImageRecipe} from '../utils/imageEditing'
import type {LutRegistry} from '../utils/imageCpuPipeline'

type Inputs=(ignoreCrop:boolean)=>Promise<{source:HTMLImageElement;recipe:ImageRecipe;registry:LutRegistry}>
type Frame={width:number;height:number;path:string}

// Keep the decoded source and a single preview surface. A cancelled job must
// never paint into a new session. Export always uses the full-size recipe.
export function useEditPreview(path:string|undefined,inputs:Inputs,crop:boolean,zoom:number,notify?:(text:string)=>void){
  const [frame,show]=useState<Frame>()
  const canvas=useRef<HTMLCanvasElement>(null)
  const engine=useRef<ReturnType<typeof createProPreview>|undefined>(undefined)
  const revision=useRef(0)
  const error=useRef(notify)
  error.current=notify
  const edge=zoom<=1.02?1440:zoom<=2?2400:4096
  useLayoutEffect(()=>{
    if(!path){show(undefined);return}
    const session=createProPreview()
    engine.current=session
    const target=canvas.current
    return ()=>{
      engine.current=undefined
      session.dispose()
      if(target)target.width=target.height=0
    }
  },[path])
  useLayoutEffect(()=>{
    if(!path)return
    let active=true
    const id=requestAnimationFrame(async()=>{
      let release:(()=>void)|undefined
      try{
        const {source,recipe,registry}=await inputs(crop)
        if(!active)return
        const layers=recipe.layers?.filter(l=>l.visible)
        if(layers?.length)release=await prepareCreative(layers)
        const target=canvas.current
        if(!active||!engine.current||!target)return
        const {width,height}=imageEditGeometry(recipe,source.naturalWidth,source.naturalHeight)
        engine.current.render(target,source,recipe,edge,{lutRegistry:registry,skipHistogram:true})
        target.dataset.previewFrame=String(++revision.current)
        show(previous=>previous?.path===path&&previous.width===width&&previous.height===height
          ?previous:{path,width,height})
      }catch(e){
        if(active)error.current?.(String(e))
      }finally{release?.()}
    })
    return ()=>{active=false;cancelAnimationFrame(id)}
  },[path,crop,inputs,edge])
  function seed(image:HTMLCanvasElement,frame:Frame){
    const target=canvas.current
    if(!target||!image.width||!image.height)return
    target.width=image.width;target.height=image.height
    target.getContext('2d')?.drawImage(image,0,0)
    show(frame)
  }
  return {canvas,seed,frame:path&&path===frame?.path?frame:undefined}
}
