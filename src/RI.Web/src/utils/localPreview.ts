import type {CutSession} from '../components/canvas/cut/session'
import {captureFrame} from '../components/canvas/cut/render'
import {composite,type Stack} from './artRenderer'
import {affected} from './artTree'
import {originalRecipe,renderImageEdit,type ImageRecipe} from './imageEditing'
import type {LutRegistry} from './imageCpuPipeline'
import {requireTarget,localJob,type DocumentTarget,type Grant} from './localWorkspace'

type Source=
 | {kind:'cut';session:CutSession;frame:number;registry?:LutRegistry}
 | {kind:'art';stack:Stack;width:number;height:number;vbHeight:number;layer?:string}
 | {kind:'image';image:HTMLImageElement;recipe?:ImageRecipe;registry?:LutRegistry}
 | {kind:'canvas';canvas:HTMLCanvasElement}
// Sources are supplied by the trusted owner of an open document. The owner
// prepares fonts, masks, LUTs and local images before granting access.
export function localPreview(target:DocumentTarget,current:()=>DocumentTarget,grant:Grant,source:Source,maxEdge:number){
  const guard=()=>{
    requireTarget(target,current(),'preview',grant)
    if(source.kind==='cut'&&source.session.revision!==target.revision)throw Error('预览版本已变更')
  }
  guard()
  if(!Number.isInteger(maxEdge)||maxEdge<16||maxEdge>2048)throw Error('无效的预览尺寸')
  const fit=(w:number,h:number)=>{
    if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1)throw Error('画布未准备好')
    return Math.min(1,maxEdge/Math.max(w,h))
  }
  return localJob(async(signal,report)=>{
    guard()
    report(10)
    if(source.kind==='cut'){
      const project=source.session.read(),s=project.sequences.find(item=>item.id===project.active)!
      const blob=await captureFrame(project,{frame:source.frame,scale:fit(s.width,s.height),registry:source.registry,signal})
      guard()
      return blob
    }
    const canvas=document.createElement('canvas')
    try{
      if(source.kind==='image'){
        renderImageEdit(canvas,source.image,source.recipe??originalRecipe,maxEdge,source.registry,undefined,true)
      }else{
        const {width,height}=source.kind==='canvas'?source.canvas:source
        const scale=fit(width,height)
        canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale))
        const g=canvas.getContext('2d')!
        if(source.kind==='canvas')g.drawImage(source.canvas,0,0,canvas.width,canvas.height)
        else{
          let stack=source.stack
          if(source.layer!==undefined){
            const l=stack.layers.find(a=>a.id===source.layer)
            if(!l)throw Error('图层不存在')
            const layers=l.group?affected(stack.layers,[l.id]):[l]
            stack={...stack,layers:layers.map(a=>a===l?{...a,parent:undefined,clip:false,blend:undefined}:a)}
          }
          composite(g,stack,source.vbHeight,undefined,width,height)
        }
      }
      report(80)
      const blob=await new Promise<Blob>((ok,fail)=>canvas.toBlob(b=>b?ok(b):fail(Error('预览失败')),'image/png'))
      guard()
      return blob
    }finally{canvas.width=canvas.height=0}
  })
}
