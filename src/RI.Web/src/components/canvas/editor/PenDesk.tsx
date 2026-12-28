import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useRef,useState,type PointerEvent as Pointer} from 'react'
import {Brush,PenTool,MousePointer2,MinusCircle,CornerDownRight,Hand,Maximize2,Minimize2,Sparkles,Undo2,Redo2,X,Eye,EyeOff,Check} from 'lucide-react'
import './pen-desk.css'
import type {Asset} from '../../../types'
import {useCutoutViewport,CutoutZoom,type CutoutViewRef} from './CutoutViewport'
import RefinePanel,{type RefineTrial} from './RefinePanel'
import {buildEdgeFrame,remainingMask,type EdgeFrame,type Region} from '../../../utils/refineMatte'
import PathSurface,{type NodeRef,type PenTool as Tool,useDrawingHistory,closeContour,deleteNode} from './PathSurface'
import {repairHistory} from '../../../utils/personMatte'
import {tr} from '../../../utils/uiLanguage'
import {emptyMask,maskCanvas,brushPoint,type MaskStroke,type LayerMask,type PenPath,validLayerMask} from '../../../utils/penPath'
export type Action='apply'|'adjust'|'extract'|'copy'|'fill'|'stroke'|'clear'|'repair'
export type Style={color:string;size:number}
type Props={
  title:string;width:number;height:number;preview:HTMLCanvasElement|HTMLImageElement;initial?:LayerMask
  initialBrush?:boolean;seed?:HTMLCanvasElement;art?:boolean;close:()=>void
  asset?:Asset;source?:HTMLImageElement;viewportRef?:CutoutViewRef;startRefine?:boolean
  submit:(action:Action,mask:LayerMask,style:Style,frame?:EdgeFrame)=>Promise<void>
}
type Mode=Tool|'brush'|'hand'
const tools=[['pen',PenTool,'钢笔  P'],['direct',MousePointer2,'选择锚点  V'],['corner',CornerDownRight,'转换锚点 · Alt'],['remove',MinusCircle,'删除锚点'],['brush',Brush,'蒙版画笔  B / E'],['hand',Hand,'抓手  H / 空格']] as const
const actions:Record<Action,string>={apply:'应用图层蒙版',adjust:'创建局部调整图层',extract:'通过复制创建图层',copy:'复制透明选区',fill:'填充路径',stroke:'描边路径',clear:'移除图层蒙版',repair:'应用人物修边'}
export default function PenDesk({title,width,height,preview,initial,initialBrush,seed,art,close,submit,source,asset,viewportRef,startRefine}:Props){
 const dialog=useRef<HTMLDialogElement>(null),root=useRef<HTMLDivElement>(null),can=useRef<HTMLCanvasElement>(null)
 const tip=useRef<HTMLSpanElement>(null)
 // During a brush drag, rasterize prior strokes once, then only the new points.
 // Undo, cancel, view changes and unmount must release the scratch canvas.
 const live=useRef<{stroke:MaskStroke;alpha:HTMLCanvasElement;count:number}|undefined>(undefined)
 function dropLive(){
   if(live.current)live.current.alpha.width=live.current.alpha.height=0
   live.current=undefined
 }
 const camera=useCutoutViewport(root,width,height,viewportRef)
 const {scale:stage,pan}=camera
 const pos={x:camera.x,y:camera.y}
 const [refining,panel]=useState(!!startRefine),[operating,operate]=useState(false)
 const [trial,tryFrame]=useState<RefineTrial>(),[before,compare]=useState(false)
 const [hasRegion,drawRegion]=useState(false)
 const [region,area]=useState<Region>(),[boxing,box]=useState(false)
 const [resolved,resolve]=useState<{mask:LayerMask;frame:EdgeFrame}>()
 const taps=useRef<{mask:LayerMask;restore:()=>void;time:number;x:number;y:number;show:boolean}|undefined>(undefined)
 const [mode,tool]=useState<Mode>(initialBrush?'brush':'pen')
 const [holding,hold]=useState(false),[selected,select]=useState<NodeRef>()
 const [brush,setBrush]=useState({show:!!seed,size:48,hardness:.75,opacity:1})
 const [paint,setPaint]=useState({color:'#74baff',size:4})
 const [view,setView]=useState<'原图'|'选区'|'蒙版'|'叠加'>(initialBrush?'选区':'叠加')
 const [menu,popup]=useState<{x:number;y:number}>()
 const [error,notice]=useState(''),[working,busy]=useState(false)
 const [draft,show]=useState<LayerMask>()
 const history=useDrawingHistory<LayerMask>({...initial??emptyMask(),enabled:true},seed?repairHistory:undefined)
 const m=history.now
 const currentTrial=trial&&!before?trial:undefined
 const shown=currentTrial?.mask??draft??m
 const applied=m.refinements?.length&&resolved?.mask.refinements===m.refinements&&
   resolved.mask.path===m.path&&resolved.mask.invert===m.invert&&resolved.mask.feather===m.feather?resolved.frame:undefined
 const frameData=currentTrial?.frame??applied
 const replay=!!m.refinements?.length&&!applied
 const locked=operating||!!trial||working||replay
 const holdPaint=refining||boxing||locked
 useEffect(()=>{
   if(!m.refinements?.length){resolve(undefined);return}
   if(!seed||!source||applied)return
   const job=new AbortController()
   void buildEdgeFrame(seed,source,m,job.signal).then(frame=>{
     if(frame&&!job.signal.aborted)resolve({mask:m,frame})
   }).catch(e=>{if(!job.signal.aborted)notice(e.message)})
   return ()=>job.abort()
 },[m,seed,source,applied])
 function showPanel(value:boolean){
   if(locked)return
   if(value&&m.path.some(c=>!c.closed)){
     notice(ui("请先闭合或清空路径，再开始精修"));return
   }
   panel(value);box(false);popup(undefined);notice('');select(undefined)
   if(value){setView('选区');tool('brush')}
   if(dialog.current)dialog.current.querySelector('aside')?.scrollTo(0,0)
 }
 function previewTrial(next?:RefineTrial){
   tryFrame(next);compare(false)
   if(next){setView('选区');box(false)}
 }
 function accept(){
   if(!trial)return
   resolve(trial);history.change(trial.mask);previewTrial();notice(ui("精修已应用 · 可继续手动修补"))
 }
 const sw=Math.max(1,width*stage),sh=Math.max(1,height*stage)
 const change=(patch:Partial<LayerMask>)=>{history.change({...m,...patch});notice('')}
 const path=(path:PenPath)=>change({path})
 const has=m.path.some(c=>c.points.length>0)
 const ready=has||!!m.strokes?.length||!!m.shape||!!seed
 const end=()=>{if((m.path.at(-1)?.points.length??0)>=3)path(closeContour(m.path));else notice(ui("至少需要三个锚点"))}

 useEffect(()=>{
   const d=dialog.current!,dest=can.current
   d.showModal()
   return ()=>{dropLive();if(dest)dest.width=dest.height=0;d.close()}
 },[])
 useEffect(()=>{
   const frame=requestAnimationFrame(()=>{
     const dest=can.current;if(!dest||replay)return
     const w=source?.naturalWidth??preview.width,h=source?.naturalHeight??preview.height
     if(dest.width!==w||dest.height!==h){dest.width=w;dest.height=h}
     // Switching Canvas2D between GPU and CPU on repeated reads changes
     // rounding on semi-transparent pixels. Use one path for exact compares.
     const ctx=dest.getContext('2d',seed?{willReadFrequently:true}:undefined)!
     ctx.clearRect(0,0,w,h)
     const effective=remainingMask(shown,frameData)
     const base=frameData?.seed??seed
     const closed=effective.path.filter(c=>c.closed&&c.points.length>=3)
     const stroke=seed&&draft&&draft.strokes!==m.strokes&&view!=='原图'&&view!=='叠加'&&!shown.invert
       ?draft.strokes?.at(-1):undefined
     if(live.current&&live.current.stroke!==stroke)dropLive()
     if(view!=='蒙版')ctx.drawImage(view==='原图'?preview:frameData?.rgb??preview,0,0,w,h)
     if(view==='原图'||(!closed.length&&!shown.strokes?.length&&!shown.shape&&!seed))return
     if(stroke){
       const current=live.current??={stroke,alpha:maskCanvas({...remainingMask(m,frameData),path:closed},w,h,base),count:0}
       const g=current.alpha.getContext('2d')!
       while(current.count<stroke.points.length)brushPoint(g,stroke,w,h,current.count++)
     }
     const alpha=live.current?.alpha??maskCanvas({...effective,path:closed},w,h,base)
     ctx.save()
     if(view==='蒙版'){ctx.fillStyle='#000';ctx.fillRect(0,0,w,h);ctx.globalAlpha=shown.opacity/100;ctx.drawImage(alpha,0,0)}
     if(view==='选区'){ctx.globalCompositeOperation='destination-in';ctx.globalAlpha=shown.opacity/100;ctx.drawImage(alpha,0,0)}
     if(view==='叠加'){
       const g=alpha.getContext('2d')!
       g.globalCompositeOperation='source-out';g.fillStyle='#e34a54';g.fillRect(0,0,w,h)
       ctx.globalAlpha=.48;ctx.drawImage(alpha,0,0)
     }
     ctx.restore();if(!live.current)alpha.width=alpha.height=0
   })
   return ()=>cancelAnimationFrame(frame)
 },[shown,view,preview,source,seed,draft,m,replay,frameData])
 const actionsHere:Action[]=seed?['repair']:art?['fill','stroke','extract']:['apply','adjust','extract','copy','fill','stroke']
 async function finish(action:Action){
   if(locked)return
   popup(undefined)
   const mask=seed&&!m.path.length?m:{...m,path:closeContour(m.path)}
   if(action!=='clear'&&(!ready||!validLayerMask(mask))){notice(ui("请闭合轮廓，或用画笔修出选区"));return}
   if(['stroke','fill'].includes(action)&&!mask.path.length){notice(ui("请用钢笔勾出轮廓"));return}
   busy(true)
   try{
     const readyFrame=mask.refinements?.length&&seed&&source&&mask.path!==m.path
       ?await buildEdgeFrame(seed,source,mask):applied
     await submit(action,mask,paint,readyFrame);if(action==='copy')notice(ui('透明 PNG 已复制'))}
   catch(e){notice((e as Error).message)}
   finally{busy(false)}
 }
 function remove(){
   if(selected){path(deleteNode(m.path,selected));select(undefined)}
 }
 useEffect(()=>{
   function press(e:KeyboardEvent){
     if(e.isComposing||e.defaultPrevented||working)return
     if((e.target as HTMLElement)?.closest('input:not([type=range]),select,textarea,[contenteditable=true]'))return
     const k=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey
     if(ctrl&&(k==='0'||k==='1')){
       e.preventDefault();e.stopPropagation()
       if(k==='0')camera.fit();else camera.actual()
       return
     }
     if(k==='escape'&&(boxing||trial)){
       e.preventDefault();e.stopPropagation()
       box(false);previewTrial();return
     }
     if(locked&&k!==' '){
       if(ctrl||k==='escape'||k==='enter'){e.preventDefault();e.stopPropagation()}
       return
     }
     if(refining&&k==='h'){tool('hand');e.preventDefault();return}
     if(refining&&(k==='b'||k==='e'||k==='x'||k==='p'||k==='v'))showPanel(false)
     if(refining&&k==='enter')return
     if(ctrl&&k==='z'){e.shiftKey?history.redo():history.undo();select(undefined)}
     else if(ctrl&&k==='y')history.redo()
     else if(ctrl&&k==='j'&&!seed)void finish('extract')
     else if(ctrl&&k==='c'&&!seed&&!art)void finish('copy')
     else if(k==='enter'){end();if(ctrl)setView('选区')}
     else if(ctrl||e.altKey)return
     else if(k==='escape'){if(menu)popup(undefined);else if(m.path.at(-1)?.closed===false){path(m.path.slice(0,-1));select(undefined)}else close()}
     else if(k==='delete'||k==='backspace')remove()
     else if(k===' ')hold(true)
     else if(k==='v')tool('direct')
     else if(k==='h')tool('hand')
     else if(k==='p')tool('pen')
     else if(k==='b'||k==='e'||k==='x'){tool('brush');setBrush({...brush,show:k==='x'?!brush.show:k==='b'});setView('选区')}
     else if(k==='['||k===']')setBrush({...brush,size:Math.max(2,Math.min(600,brush.size+(k===']'?5:-5)))})
     else return
     e.preventDefault();e.stopPropagation()
   }
   const release=(e:KeyboardEvent)=>{if(e.key===' ')hold(false)}
   const releaseAll=()=>hold(false)
   window.addEventListener('keydown',press,true);window.addEventListener('keyup',release,true);window.addEventListener('blur',releaseAll)
   return ()=>{window.removeEventListener('keydown',press,true);window.removeEventListener('keyup',release,true);window.removeEventListener('blur',releaseAll)}
 })
 function gesture(e:Pointer<HTMLDivElement>){
   if((e.pointerType==='touch'&&!e.isPrimary)||!(holding||mode==='hand'||mode==='brush'||e.button===1)||e.button===2)return
   e.preventDefault();e.stopPropagation()
   const el=e.currentTarget,rect=can.current!.getBoundingClientRect()
   const moving=holding||mode==='hand'&&!boxing||e.button===1
   // Inversion is applied last. B always restores visible pixels even after it.
   if(seed&&!moving&&view==='原图')setView('选区')
   if(!moving&&holdPaint){
     if(!boxing||locked)return
     const bound=(v:number)=>Math.max(0,Math.min(1,v))
     const point=(v:{clientX:number;clientY:number})=>({x:bound((v.clientX-rect.x)/rect.width),y:bound((v.clientY-rect.y)/rect.height)})
     const start=point(e),prev=region
     const drag=(ev:globalThis.PointerEvent)=>{
       if(ev.pointerId!==e.pointerId)return
       const end=point(ev)
       const next={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),w:Math.abs(start.x-end.x),h:Math.abs(start.y-end.y)}
       const valid=next.w*width>=1&&next.h*height>=1
       area(valid&&ev.type!=='pointercancel'?next:prev)
       if(ev.type==='pointermove')return
       if(valid&&ev.type==='pointerup')box(false)
       el.removeEventListener('pointermove',drag);el.removeEventListener('pointerup',drag);el.removeEventListener('pointercancel',drag)
     }
     el.setPointerCapture(e.pointerId)
     el.addEventListener('pointermove',drag);el.addEventListener('pointerup',drag);el.addEventListener('pointercancel',drag)
     return
   }
   if(!moving&&(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom))return
   const stroke:MaskStroke={radius:Math.min(2,brush.size/2/Math.min(width,height)),show:seed&&m.invert?!brush.show:brush.show,opacity:brush.opacity,hardness:brush.hardness,points:[]}
   const move=(ev:globalThis.PointerEvent)=>{
     if(ev.pointerId!==e.pointerId)return
     if(moving){pan({x:pos.x+ev.clientX-e.clientX,y:pos.y+ev.clientY-e.clientY});return}
     const points=stroke.points
     const point={x:(ev.clientX-rect.x)/rect.width,y:(ev.clientY-rect.y)/rect.height,p:ev.pointerType==='pen'?ev.pressure||.5:1}
     const prev=points.at(-1)
     if(prev&&Math.hypot((point.x-prev.x)*rect.width,(point.y-prev.y)*rect.height)<1)return
     points.push(point);show({...m,strokes:[...(m.strokes??[]),stroke]})
   }
   const up=(ev:globalThis.PointerEvent)=>{
     if(ev.pointerId!==e.pointerId)return
     el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up)
     show(undefined)
     if(!moving&&ev.type==='pointerup'&&stroke.points.length){
       const tap=seed&&stroke.points.length===1&&ev.pointerType==='mouse'
       const prior=taps.current
       if(tap&&prior&&prior.mask===m&&prior.show===stroke.show&&ev.timeStamp-prior.time<480&&Math.hypot(ev.clientX-prior.x,ev.clientY-prior.y)<4){
         prior.restore();taps.current=undefined;return
       }
       const next={...m,strokes:[...(m.strokes??[]),stroke]}
       history.change(next);notice('')
       taps.current=tap?{mask:next,restore:history.restore,show:stroke.show,time:ev.timeStamp,x:ev.clientX,y:ev.clientY}:undefined
     }
   }
   el.setPointerCapture(e.pointerId)
   el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up)
   move(e.nativeEvent)
 }
 function openMenu(x:number,y:number){popup({x:Math.min(x,window.innerWidth-222),y:Math.max(10,Math.min(y,window.innerHeight-300))})}
 const slider=(name:string,value:number,set:(n:number)=>void,max:number,step=1)=><label className="pd-slider">{name}<output>{+value.toFixed(2)}</output><input type="range" aria-label={name} min="0" max={max} step={step} value={value} onChange={e=>set(+e.target.value)}/></label>
 const buttons=actionsHere.map(a=><button key={a} type="button" data-pen-action={a} className={a===actionsHere[0]?'pd-accent':''} disabled={locked||!ready} onClick={()=>void finish(a)}>{ui(actions[a])}{a==='extract'&&<kbd>Ctrl J</kbd>}</button>)
 return <dialog data-path-dialog data-pen-editor className="pd" data-portrait={seed?'yes':undefined} data-maximized={camera.maximized} ref={dialog}
   onPointerDown={e=>{if(!(e.target as HTMLElement).closest?.('.pd-menu'))popup(undefined)}}
   onCancel={e=>e.preventDefault()} onKeyDown={e=>e.stopPropagation()}>
   <header><PenTool size={16}/><strong>{seed?ui("人物蒙版修补"):art?ui("画册 · 钢笔"):ui("钢笔与选区")}</strong><span>{title}</span><i/>
     <button title={ui("撤销")} disabled={locked||!history.canUndo} onClick={()=>{select(undefined);history.undo()}}><Undo2/></button>
     <button title={ui("重做")} disabled={locked||!history.canRedo} onClick={()=>{select(undefined);history.redo()}}><Redo2/></button>
     <button data-pen-maximize title={camera.maximized?ui("还原窗口"):ui("最大化")} onClick={()=>camera.setMaximized(v=>!v)}>{camera.maximized?<Minimize2/>:<Maximize2/>}</button>
     <button title={ui("关闭")} disabled={working} onClick={close}><X/></button>
   </header>
   <nav>{tools.map(([k,I,title])=><button type="button" key={k} title={ui(title)} data-path-tool={k} disabled={locked} aria-pressed={!refining&&k===mode} onClick={()=>{showPanel(false);tool(k);if(k==='brush')setView('选区')}}><I/></button>)}
     <button onClick={end} disabled={locked||refining||m.path.at(-1)?.closed!==false}>{ui("闭合")}</button>
     <button disabled={locked||refining||!!seed&&!has} onClick={()=>{change(seed?{path:[]}:{path:[],strokes:[]});select(undefined)}}>{ui("清空路径")}</button>
     <i/>{(['原图','叠加','选区','蒙版'] as const).map(t=><button key={t} aria-pressed={view===t} onClick={()=>setView(t)}>{ui(t)}</button>)}
   </nav>
   <div className="pd-stage" ref={root} onPointerDown={gesture} style={{cursor:holding||mode==='hand'?'grab':boxing||!holdPaint&&mode==='brush'?'crosshair':'default'}}
     onDoubleClick={e=>{if(seed&&!boxing&&(refining||mode==='hand'||mode==='brush')){e.preventDefault();camera.toggleAt(e.clientX,e.clientY)}}}
     onPointerMove={e=>{
       const cursor=tip.current
       if(!cursor)return
       const r=e.currentTarget.getBoundingClientRect()
       cursor.style.transform='translate('+(e.clientX-r.left)+'px,'+(e.clientY-r.top)+'px) translate(-50%,-50%)'
       cursor.hidden=false
     }}
     onPointerLeave={()=>{if(tip.current)tip.current.hidden=true}}
     onContextMenu={e=>{e.preventDefault();if(!refining&&!locked)openMenu(e.clientX,e.clientY)}}>
     <div className="pd-sheet" style={{width:sw,height:sh,transform:'translate('+pos.x+'px,'+pos.y+'px)'}}>
       <canvas ref={can} style={{imageRendering:stage>=4?'pixelated':'auto'}}/>
       {refining&&hasRegion&&region&&!trial&&<div data-refine-region style={{left:region.x*100+'%',top:region.y*100+'%',width:region.w*100+'%',height:region.h*100+'%'}}/>}
       {mode!=='brush'&&mode!=='hand'&&<PathSurface path={m.path} width={sw} height={sh} disabled={holding} tool={mode}
         selected={selected} select={select} commit={path} onMenu={openMenu} preview={p=>show(p?{...m,path:p}:undefined)}/>}
     </div>
     {seed&&!holdPaint&&mode==='brush'&&!holding&&<span ref={tip} className="pd-repair-tip" data-restore={brush.show} aria-hidden="true"
       style={{width:Math.max(3,brush.size*stage),height:Math.max(3,brush.size*stage)}}/>}
   </div>
   <aside>
     {seed&&source&&<div className="pd-tabs">
       <button data-manual-tab disabled={locked} aria-pressed={!refining} onClick={()=>{showPanel(false);tool('brush')}}><Brush/>{ui("手动修补")}</button>
       <button data-refine-tab disabled={locked} aria-pressed={refining} onClick={()=>showPanel(true)}><Sparkles/>{ui("智能精修")}</button>
     </div>}
     {refining&&seed&&source?<RefinePanel {...{asset,seed,source,trial,before,region,boxing,box,accept}} mask={m}
       drawRegion={drawRegion} preview={previewTrial} setBefore={v=>{compare(v);setView('选区')}} busy={operate}/>:<>
     {mode==='brush'?<>
       <h4>{ui("蒙版画笔")}</h4>
       <div><button aria-pressed={brush.show} onClick={()=>setBrush({...brush,show:true})}>{ui("恢复 · B")}</button>
         <button aria-pressed={!brush.show} onClick={()=>setBrush({...brush,show:false})}>{ui("隐藏 · E")}</button></div>
       {slider(ui("直径"),brush.size,n=>setBrush({...brush,size:Math.max(1,n)}),600)}
       {slider(ui("硬度"),brush.hardness,n=>setBrush({...brush,hardness:n}),1,.01)}
       {slider(ui("流量"),brush.opacity,n=>setBrush({...brush,opacity:n}),1,.01)}
       <p>{ui("按 X 切换恢复与隐藏。方括号调节大小。")}{seed&&tr('仅可恢复原图中存在的像素')}</p>
     </>:<><h4>{ui("路径 ·")} {m.path.length} {ui("个轮廓")}</h4><p>{ui("单击落点，拖动拉出曲线。回到首点闭合，再次落点可创建新轮廓。单击线段可加点，Alt 拖动可拆开手柄。")}</p>
       <button disabled={!selected} onClick={remove}>{ui("删除所选锚点")}</button>
       <label>{ui("填充与描边")}<input type="color" value={paint.color} onChange={e=>setPaint({...paint,color:e.target.value})}/></label>
       {slider(ui("描边宽度"),paint.size,size=>setPaint({...paint,size}),80)}
     </>}
     <h4>{ui("选区与蒙版")}</h4>
     {slider(ui("羽化"),m.feather,feather=>change({feather}),150)}
     {slider(ui("不透明度"),m.opacity,opacity=>change({opacity}),100)}
     <button data-pen-invert aria-pressed={m.invert} onClick={()=>change({invert:!m.invert})}>{m.invert?<EyeOff/>:<Eye/>} {ui("反向")}</button>
     {seed&&<button data-pen-reset disabled={locked||!(has||m.refinements?.length||m.strokes?.length||m.invert||m.opacity!==100||m.feather)}
       onClick={()=>{history.change(emptyMask());select(undefined);setView('选区');notice('')}}>{tr('重置手修')}</button>}
     {!seed&&initial&&<button data-pen-clear onClick={()=>void finish('clear')}>{ui("移除蒙版")}</button>}
     {!seed&&<div className="pd-actions">{buttons}</div>}
     </>}
   </aside>
   <footer><CutoutZoom camera={camera}/>
     <span role="status">{error||(working||replay?ui("正在处理…"):trial?ui("预览中 · 请应用精修或放弃"):boxing?ui("拖动框选精修范围"):refining?ui("滚轮缩放 · 空格拖动 · 精修仅修改边缘"):ui("滚轮缩放 · 空格拖动画布 · 右键选区操作"))}</span><i/>
     <button onClick={()=>trial?previewTrial():close()} disabled={working||operating}>{trial?ui("放弃预览"):ui("取消")}</button>
     <button className="pd-accent" data-pen-apply disabled={!ready||locked} onClick={()=>void finish(actionsHere[0])}><Check/>{ui(actions[actionsHere[0]])}</button>
   </footer>
   {menu&&<div className="pd-menu" style={{left:menu.x,top:menu.y}}>{buttons}</div>}
 </dialog>
}
