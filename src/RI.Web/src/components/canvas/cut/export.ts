import { tr as ui } from '../../../utils/uiLanguage.ts'
import {invoke} from '../../../bridge'
import type {LutRegistry} from '../../../utils/imageCpuPipeline'
import type {Project} from './types'
import {Compositor} from './render'
import {validateProject} from './project'
import {activeSequence} from './session'
import {defaults,exportPlan,audioPlan,type ExportSettings} from './exportSettings'
export {audioPlan,type ExportSettings} from './exportSettings'

export async function exportCut(project:Project,registry:LutRegistry,format:ExportSettings|'mp4'|'wav',signal:AbortSignal,progress:(p:number)=>void){
  signal.throwIfAborted()
  validateProject(project)
  const s=activeSequence(project),media=project.media,name=project.name+' - '+s.name
  const settings=typeof format==='string'?defaults(s,format):format
  const plan=exportPlan(s,settings)
  const {width,height,start,end,frames,fps,audioOnly,alpha}=plan
  const requested=settings.onlyClipIds
  if(requested&&(!audioOnly||!Array.isArray(requested)||!requested.length||requested.some(id=>!s.clips.some(c=>c.id===id))))throw Error(ui("选中音频已变更，请重新选择"))
  const mix=requested?{...s,clips:s.clips.filter(c=>requested.includes(c.id))}:s
  if(media.some(m=>m.missing&&mix.clips.some(c=>c.mediaId===m.id&&c.start<end&&c.start+c.duration>start&&(!audioOnly||m.hasAudio))))throw Error(ui("请先重新链接导出范围内的离线素材"))
  const audio=settings.mute?[]:audioPlan(mix,media,plan,fps)
  if(!audio.length&&audioOnly)throw Error(ui("范围内没有可导出的音频，请确认素材与静音状态"))
  const result=await invoke<{id:string;path:string}|null>('cutBegin',{...settings,name,width,height,fps,frames,durationSec:end-start,sourcePaths:media.map(m=>m.path),audio})
  if(!result)return
  const {id}=result
  // Audio-only export does not initialize a compositor, a video element or a WebGL context.
  let engine:Compositor|undefined,canvas:HTMLCanvasElement|undefined,aligned:HTMLCanvasElement|undefined
  let done=false,cancelled:Promise<unknown>|undefined
  const release=()=>{engine?.dispose();engine=undefined}
  const cancel=()=>{cancelled??=invoke('cutCancel',{id}).catch(()=>{});release()}
  signal.addEventListener('abort',cancel)
  try{
    signal.throwIfAborted()
    if(!audioOnly){
      engine=new Compositor(true,alpha)
      canvas=document.createElement('canvas')
      for(let i=0;i<frames;i++){
        signal.throwIfAborted()
        await engine.render(canvas,s,media,start+i/fps,registry,settings.scale)
        signal.throwIfAborted()
        let image=canvas
        if(canvas.width!==width||canvas.height!==height){
          if(!aligned){aligned=document.createElement('canvas');aligned.width=width;aligned.height=height}
          const ctx=aligned.getContext('2d')!
          ctx.clearRect(0,0,width,height);ctx.drawImage(canvas,0,0,width,height);image=aligned
        }
        await invoke('cutFrame',{id,index:i,png:image.toDataURL('image/png')})
        if(i%3===0)progress(.98*(i+1)/frames)
      }
    }
    signal.throwIfAborted();progress(.99)
    const file=await invoke<{path:string;bytes:number}>('cutFinish',{id})
    done=true
    return file
  }finally{
    signal.removeEventListener('abort',cancel)
    if(!done){cancel();await cancelled}else release()
    if(canvas)canvas.width=canvas.height=0
    if(aligned)aligned.width=aligned.height=0
  }
}
