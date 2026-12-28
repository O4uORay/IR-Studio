import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useRef,useState} from 'react'
import {Check,Scan,Send,SlidersHorizontal,Sparkles,Square,Undo2} from 'lucide-react'
import type {Asset} from '../../../types'
import type {LayerMask} from '../../../utils/penPath'
import type {RefineMode,RefineOptions} from '../../../utils/refineKernel'
import {buildEdgeFrame,type EdgeFrame,type Region} from '../../../utils/refineMatte'
import {parseRefineInstruction,type RefineSuggestion} from '../../../assistant/refineIntent'
import {suggestRefine} from '../../../assistant/refineVision'
import './refine-panel.css'

export type RefineTrial={mask:LayerMask;frame:EdgeFrame}
type Props={
 mask:LayerMask;asset?:Asset;source:HTMLImageElement;seed:HTMLCanvasElement
 trial?:RefineTrial;before:boolean;setBefore:(v:boolean)=>void
 preview:(value?:RefineTrial)=>void;accept:()=>void;busy:(v:boolean)=>void
 drawRegion:(v:boolean)=>void;region?:Region;boxing:boolean;box:(value:boolean)=>void
}
const choices:[RefineMode,string,string][]=[
 ['smart','智能贴边','根据原图色差修整轮廓，减轻锯齿'],
 ['hair','发丝精修','保留细线与半透明过渡'],
 ['clean','清理残留','减弱边缘附近的背景碎点'],
 ['defringe','去白边杂色','校正边缘颜色，减轻背景溢色']
]
const toggles=[['protectKeep','保护恢复笔触'],['protectHide','保护擦除笔触'],['preserveSoft','保留半透明细节']] as const
export default function RefinePanel({mask,asset,source,seed,trial,before,setBefore,preview,accept,busy,region,boxing,box,drawRegion}:Props){
 const edited=!!mask.strokes?.length
 const [options,set]=useState<RefineOptions>({mode:'smart',scope:edited?'edits':'all',strength:50,protectKeep:true,protectHide:true,preserveSoft:true})
 const [text,type]=useState(''),[message,notice]=useState(''),[error,fail]=useState('')
 const [status,progress]=useState('')
 const job=useRef<AbortController|null>(null)
 const locked=!!status
 useEffect(()=>drawRegion(options.scope==="selection"),[options.scope,drawRegion])
 useEffect(()=>()=>{job.current?.abort()},[])
 function update(patch:Partial<RefineOptions>){
   if(locked)return
   preview(undefined);notice('');fail('')
   set({...options,...patch})
   if(patch.scope)box(patch.scope==='selection'&&!region)
 }
 function stop(){
   job.current?.abort();job.current=null;progress('');busy(false);notice(ui("已取消，当前蒙版未改变"))
 }
 async function run(action:'preview'|'instruction'|'vision'){
   if(job.current)return
   const controller=new AbortController(),signal=controller.signal
   job.current=controller
   notice('');fail('');busy(true);preview(undefined);box(false)
   try{
     let config=options
     if(action!=='preview'){
       let advice:RefineSuggestion
       if(action==='vision'){
         if(!asset)throw Error(ui("请从图库的单张图片打开识图建议"))
         progress(ui("正在请求视觉建议…"))
         advice=await suggestRefine(asset,text,signal)
       }else advice=parseRefineInstruction(text)
       signal.throwIfAborted()
       config={...options,mode:advice.mode,scope:advice.scope??options.scope,strength:advice.strength??options.strength}
       set(config)
       notice(advice.reason)
       if(action==='vision'){
         if(config.scope==='selection'&&!region)box(true)
         return
       }
     }
     if(config.scope==='edits'&&!edited)throw Error(ui("先用恢复或隐藏画笔修补一笔，再精修手修区。"))
     if(config.scope==='selection'&&!region){box(true);throw Error(ui("请在画面拖出选框，然后预览。"))}
     if(!config.strength)throw Error(ui("强度为 0，未调整边缘。"))
     progress(ui("正在精修…"))
     await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
     signal.throwIfAborted()
     const step={...config,after:mask.strokes?.length??0,region:config.scope==='selection'?region:undefined}
     const next={...mask,refinements:[...mask.refinements??[],step]}
     const frame=await buildEdgeFrame(seed,source,next,signal,n=>progress(ui("正在精修 ")+Math.round(n*100)+'%'))
     signal.throwIfAborted()
     if(!frame?.changed){notice(ui("范围内没有可优化的边缘，当前蒙版未改变。"));return}
     preview({frame,mask:next});setBefore(false)
     notice(ui("已预览 · ")+frame.changed.toLocaleString()+ui(" 个像素有变化"))
   }catch(e){if(!signal.aborted)fail(e instanceof Error?e.message:String(e))}
   finally{if(job.current===controller){job.current=null;progress('');busy(false)}}
 }
 return <div className="pd-refine" data-refine-panel>
   <div className="pr-modes">{choices.map(([id,name,tip])=><button key={id} disabled={locked} type="button"
     data-refine-mode={id} title={ui(tip)} aria-pressed={options.mode===id} onClick={()=>update({mode:id})}>{ui(name)}</button>)}</div>
   <p>{choices.find(c=>c[0]===options.mode)?.[2]}</p>
   <div className="pr-scopes">{([['edits',ui("手修区")],['selection',ui("框选")],['all',ui("全部边缘")]] as const).map(([scope,title])=>
     <button type="button" disabled={locked} data-refine-scope={scope} aria-pressed={scope===options.scope} key={scope}
       onClick={()=>update({scope})}>{title}</button>)}</div>
   {options.scope==='selection'?<button className="pr-box" disabled={locked} aria-pressed={boxing} data-refine-box onClick={()=>{preview(undefined);box(!boxing);fail('')}}>
     <Scan/>{boxing?ui("在画面上拖出选框"):region?ui("重新框选"):ui("开始框选")}</button>:options.scope==='edits'&&<p>{ui('只优化画笔经过的区域及其附近')}</p>}
   <label className="pd-slider">{ui("优化强度")}<output>{options.strength}%</output>
     <input type="range" aria-label={ui("优化强度")} value={options.strength} min={0} max={100} disabled={locked}
       onChange={e=>update({strength:+e.target.value})}/></label>
   {toggles.map(([k,name])=><label key={k} className="pr-check">
     <input type="checkbox" disabled={locked} checked={options[k]} data-refine-guard={k} onChange={e=>update({[k]:e.target.checked})}/>{ui(name)}</label>)}
   <div className="pr-actions">
    {locked?<button data-refine-stop onClick={stop}><Square/>{status} {ui("· 停止")}</button>:trial?<div className="pr-comparison">
      <div><button data-refine-before aria-pressed={before} onClick={()=>setBefore(true)}>{ui("精修前")}</button>
        <button data-refine-after aria-pressed={!before} onClick={()=>setBefore(false)}>{ui("精修后")}</button></div>
      <div><button data-refine-discard onClick={()=>{preview(undefined);notice(ui("已放弃预览"))}}><Undo2/>{ui("放弃")}</button>
        <button className="pd-accent" data-refine-accept onClick={()=>{accept();notice(ui("已应用。可继续修补，或点右下角「应用人物修边」返回。"))}}><Check/>{ui("应用精修")}</button></div>
    </div>:<button className="pd-accent" data-refine-preview onClick={()=>void run('preview')}><SlidersHorizontal/>{ui("预览精修")}</button>}
    {error?<p role="alert">{error}</p>:message&&<p role="status">{message}</p>}
   </div>
   <h4>{ui("精修指令")}</h4>
   <textarea rows={2} aria-label={ui("精修指令")} data-refine-input value={text} disabled={locked} maxLength={800}
      placeholder={ui("清理刚补回的衣袖边缘")} onChange={e=>type(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void run('instruction')}}}/>
   <div className="pr-ask"><button disabled={locked||!text.trim()} data-refine-parse onClick={()=>void run('instruction')}><Send/>{ui("本地预览")}</button>
    {asset&&<button disabled={locked} data-refine-vision onClick={()=>void run('vision')}><Sparkles/>{ui("AI 建议")}</button>}</div>
   <p>{asset?ui("AI 建议会发送原图缩略图和指令，不含蒙版。仅推荐参数。"):ui("本地解析指令，精修不会发送图片。")}</p>
 </div>
}
