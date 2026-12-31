import {useEffect,useLayoutEffect,useRef,useState,useMemo} from 'react'
import {createPortal} from 'react-dom'
import {CanvasSize,ColorPanel,CropPanel,canvasChange,fullCrop,type CropState} from './CanvasTools'
import {applyPrismHandoffToRecipe} from '../utils/prismHandoff'
import {originalRecipe} from '../utils/imageEditing'
import {Crop,Scaling,Scan,ArrowUpRight,MousePointer2,Square,Circle,PenLine,Highlighter,Type,ListOrdered,Grid3X3,Droplet,ScanEye,ZoomIn,Pipette,Eraser,Minus,Plus,
 ImagePlus,Layers,SlidersHorizontal,X,Check,Copy,Undo2,Redo2,Scissors,LayoutTemplate} from 'lucide-react'
import {invoke} from '../bridge'
import type {Asset} from '../types'
import { tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import {type CreativeLayer as Layer} from '../utils/creativeLayers'
import {selectCreative,removeCreative,moveCreative,spliceCreative,transformCreative,transformable} from '../utils/creativeOps'
import {pasteToPrism} from '../utils/creativeExchange'
import {transferLayers} from './boardClipboard'
import {importImageSource,prepareCreative} from '../utils/creativeResources'
import {runCutout} from '../utils/runCutout'
import {encodeEditedPng,imageEditGeometry,type ImageRecipe} from '../utils/imageEditing'
import type {LutRegistry} from '../utils/imageCpuPipeline'
import PrismSelection from '../components/canvas/editor/PrismSelection'
import {BoardStage} from './BoardStage'
import {useNativeViewerDrag,isViewerDragControl} from '../hooks/useViewerWindowPresentation'
import {useBoardHistory,type History} from './useBoardHistory'
import {BoardTemplates} from './BoardTemplates'
import {BoardLayers,LayerControls,MarkControls} from './BoardControls'
import {labels,layerTitle,caption,modes,drawingLayers,arrange,type Arrangement,type Tool,type BoardDoc} from './boardModel'
import {clamp,defaultPen,type MarkStyle} from './marks'
import './board.css'

type BoardAction='preview'|'export'
export type ViewerBoard={
 start:'layers'|'color'|'crop'|'size';adjust:BoardDoc['adjust']
 update:(doc:BoardDoc,history:History)=>void;guard:(blocked:boolean)=>void
 navigate:(by:number)=>void;prev:boolean;next:boolean;save:()=>void;openPrism:()=>void
}
type Props={
 viewer?:ViewerBoard
 resume?:History
 asset:Asset;source:HTMLImageElement;recipe:ImageRecipe;registry:LutRegistry
 close:()=>void;apply:(doc:BoardDoc,history:History,action:BoardAction)=>void;initialId?:string;startTool?:Tool
}
const icons={select:MousePointer2,arrow:ArrowUpRight,rect:Square,ellipse:Circle,line:Minus,ink:PenLine,
 highlight:Highlighter,text:Type,number:ListOrdered,mosaic:Grid3X3,blur:Droplet,spot:ScanEye,lens:ZoomIn,erase:Eraser,picker:Pipette}
const shortcuts:Partial<Record<Tool,string>>={select:'V',arrow:'A',ellipse:'O',rect:'R',text:'T',ink:'P',mosaic:'M',picker:'I',erase:'E',line:'L',number:'N'}
function initialPen():MarkStyle{
 try{
   const {color,width}=JSON.parse(localStorage.getItem('ir.annotation.pen.v1')||'{}')
   if(/^#[a-fA-F0-9]{6}$/.test(color)&&typeof width==='number')return {...defaultPen,color,width:clamp(width,1,90)}
 }catch{}
 return defaultPen
}
export function CreativeBoard({asset,source,recipe:input,registry,close,apply,initialId,startTool,viewer,resume}:Props){
 const drag=useNativeViewerDrag()
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:ui(z)
 const [initial]=useState<BoardDoc>(()=>({layers:drawingLayers(input.layers),person:input.person,...(viewer?{adjust:viewer.adjust}:{})}))
 const {history,doc,send}=useBoardHistory(initial,resume)
 const [crop,setCrop]=useState<CropState|undefined>(()=>viewer?.start==='crop'?fullCrop():undefined)
 const [sizeOpen,sizePanel]=useState(viewer?.start==='size'),[quiet,hide]=useState(false)
 const [percent,setPercent]=useState(100)
 const pendingPaste=useRef(0)
 useEffect(()=>()=>clearTimeout(pendingPaste.current),[])
 const view=useRef<{fit:()=>void;actual:()=>void}|null>(null)
 const recipe=useMemo(()=>!viewer?input:applyPrismHandoffToRecipe(originalRecipe,doc.adjust,{
   naturalWidth:source.naturalWidth,naturalHeight:source.naturalHeight
 }).recipe,[!!viewer,input,doc.adjust,source])
 const [tool,setTool]=useState<Tool>(startTool??'select'),[pen,setPen]=useState(initialPen)
 const [multiple,setMultiple]=useState<string[]>([])
 const [id,focusLayer]=useState(initialId??initial.layers.at(-1)!.id),[scale,zoom]=useState(1)
 const [section,show]=useState<'edit'|'layers'|'color'|'layout'>(viewer?.start==='color'?'color':viewer?'layers':'edit')
 const [busy,wait]=useState(false),[message,warn]=useState(''),[confirm,ask]=useState(false)
 const [mask,editMask]=useState<boolean>()
 const stage=useRef<HTMLDivElement>(null),controller=useRef<AbortController|null>(null)
 const documentRef=useRef(doc);documentRef.current=doc
 const selected=doc.layers.find(l=>l.id===id)??doc.layers.find(l=>l.kind==='base')??doc.layers[0]
 const ids=multiple.length&&multiple.includes(selected.id)?multiple.filter(i=>doc.layers.some(l=>l.id===i)):[selected.id]
 function select(value:string){focusLayer(value);setMultiple([])}
 function group(values:string[]){if(values.length){setMultiple(values);focusLayer(values.at(-1)!)}}
 function chooseRow(value:string,e:React.MouseEvent){
   if(!e.shiftKey&&!e.ctrlKey&&!e.metaKey){select(value);setTool('select');if(e.detail===2)show('edit');return}
   group(selectCreative(doc.layers,ids,selected.id,value,e.shiftKey,e.ctrlKey||e.metaKey))
 }
 const drawing=!['select','text','picker','erase'].includes(tool)
 const geom=imageEditGeometry({...recipe,...doc},source.naturalWidth,source.naturalHeight)
 const dirty=history.present!==(resume?.present??initial)
 const finish=(action:BoardAction)=>{
   if(busy||history.draft||confirm||mask!==undefined||crop)return
   if(viewer)apply(doc,history,action)
   else apply({layers:doc.layers,person:doc.person},history,action)
 }
 useLayoutEffect(()=>{
   if(viewer) viewer.update(history.present,history)
 },[history.present])
 useLayoutEffect(()=>{
   viewer?.guard(busy||mask!==undefined||!!history.draft||!!crop)
 },[busy,mask,history.draft,crop])
 function resizeCanvas(w:number,h:number,x:number,y:number,fill?:Partial<import('./marks').Extent>){
   try{
     const base=imageEditGeometry({...recipe,layers:undefined},source.naturalWidth,source.naturalHeight)
     const updated=canvasChange(doc,geom,base,w,h,x,y,fill)
     send('edit',updated);setCrop(undefined);sizePanel(false);view.current?.fit()
   }catch(e){fail(e)}
 }
 function applyCrop(){
   if(!crop)return
   const r=crop.rect
   if(r.width===1&&r.height===1){setCrop(undefined);return}
   resizeCanvas(Math.round(r.width*geom.width),Math.round(r.height*geom.height),-Math.round(r.x*geom.width),-Math.round(r.y*geom.height))
 }
 function toggleCrop(){
   sizePanel(false)
   if(crop){setCrop(undefined);return}
   setTool('select');view.current?.fit();setCrop(fullCrop())
 }
 function toggleSize(){setCrop(undefined);sizePanel(!sizeOpen)}
 const closeBoard=()=>{if(busy)return;if(crop){setCrop(undefined);return}if(sizeOpen){sizePanel(false);return}if(viewer)finish('preview');else if(dirty)ask(true);else close()}
 useEffect(()=>{
  const leave=()=>{if(!viewer&&!crop&&!busy&&mask===undefined)finish('preview');else closeBoard()}
  window.addEventListener('ir-close-board',leave)
  return ()=>window.removeEventListener('ir-close-board',leave)
 })
 const fail=(e:unknown)=>warn(e instanceof Error?e.message:String(e))
 const update=(patch:Partial<Layer>,group?:string)=>{
   if(selected.locked||busy)return
   const moving=transformable(selected)&&[patch.x,patch.y,patch.scale,patch.rotation].some(v=>v!==undefined)
   const x=selected.x??.5,y=selected.y??.5
   const layers=moving?transformCreative(doc.layers,[selected.id],geom.width,geom.height,
      ((patch.x??x)-x)*geom.width,((patch.y??y)-y)*geom.height,
      patch.scale===undefined?1:patch.scale/(selected.scale??1),
      patch.rotation===undefined?0:patch.rotation-(selected.rotation??0)):doc.layers
   send('edit',{...doc,layers:layers.map(l=>l.id===selected.id?{...l,...patch}:l)},group&&selected.id+':'+group)
 }
 const choose=(item:string)=>{select(item);setTool('select');show('edit')}
 function commit(layers:Layer[],focus=false,group?:string){
   if(layers.length>32){warn(t('最多可使用 32 个图层','Maximum 32 layers'));return}
   const bounds=imageEditGeometry({...recipe,layers},source.naturalWidth,source.naturalHeight)
   if(bounds.width*bounds.height>100000000||Math.max(bounds.width,bounds.height)>32767){warn(t('扩展后尺寸过大','Resulting canvas is too large'));return}
   send('edit',{...doc,layers},group)
   if(focus)choose(layers.at(-1)!.id)
 }
 const addText=(x:number,y:number)=>commit([...doc.layers,caption(t('双击编辑文字','Edit this text'),x,y)],true)
 async function operation(fn:(signal:AbortSignal)=>Promise<void>){
  if(controller.current)return
  const c=controller.current=new AbortController()
  wait(true);warn('')
  try{await fn(c.signal)}catch(e){if(!c.signal.aborted)fail(e)}
  finally{if(controller.current===c){controller.current=null;wait(false)}}
 }
 const batch=(files:(File|string)[]|undefined,layout?:Arrangement,gap=.03,radius=.08,replace=false)=>{
  void operation(async signal=>{
    const input=files??await invoke<string[]>('creativePickImages')
    if(!input?.length)return
    if(!replace&&input.length+doc.layers.length>32)throw Error(t('最多 32 个图层','Maximum 32 layers'))
    const items:Layer[]=[]
    for(const file of replace?input.slice(0,1):input){
      signal.throwIfAborted();items.push(await importImageSource(file))
    }
    signal.throwIfAborted()
    if(documentRef.current!==doc)throw Error(t('画面已变化，请重试','Canvas changed. Try again.'))
    if(replace){
      const next=doc.layers.map(l=>l===selected?{...l,name:items[0].name,imageDataUrl:undefined,imageKey:items[0].imageKey,paintSession:undefined}:l)
      commit(next);return
    }
    if(layout){
      const release=await prepareCreative([...doc.layers,...items])
      try{
        signal.throwIfAborted()
        if(documentRef.current!==doc)throw Error(t('画面已变化，请重试','Canvas changed. Try again.'))
        const size=imageEditGeometry({...recipe,layers:undefined},source.naturalWidth,source.naturalHeight)
        commit(arrange(doc.layers,items,layout,size.width,size.height,gap,radius))
      }finally{release()}
    }else commit(spliceCreative(doc.layers,[],items).layers,true)
  })
 }
 function remove(){
   try{const next=removeCreative(doc.layers,ids);commit(next.layers);select(next.ids[0])}catch(e){fail(e)}
 }
 function duplicate(){transfer('duplicate')}
 function move(by:number,from?:number,to?:number){
   const indices=doc.layers.map((l,i)=>ids.includes(l.id)?i:-1).filter(i=>i>=0)
   const origin=from??(by>0?indices.at(-1)!:indices[0])
   const dest=to??origin+by
   if(!doc.layers[dest]||!doc.layers[origin])return
   try{
     const layers=moveCreative(doc.layers,ids,origin,dest)
     if(layers!==doc.layers)commit(layers)
     if(!ids.includes(doc.layers[origin].id))select(doc.layers[origin].id)
   }catch(e){fail(e)}
 }
 function transfer(action:'copy'|'duplicate'|'cut'|'paste'){
   void operation(async signal=>{
     const check=()=>{
       signal.throwIfAborted()
       if(documentRef.current!==doc)throw Error(t('画面已变化，请重试','Canvas changed. Try again.'))
     }
     if(action==='paste'){
       const incoming=await pasteToPrism()
       try{
         check()
         const result=spliceCreative(doc.layers,ids,incoming.layers)
         commit(result.layers);group(result.ids);setTool('select');show('layers')
       }finally{setTimeout(incoming.release,1000)}
       return
     }
     const next=await transferLayers(action,doc,ids,source,recipe,registry,check)
     if(next){commit(next.layers);group(next.ids);setTool('select')}
     if(action==='duplicate')return
     warn(action==='cut'?t('已剪切图层','Layers cut'):t('已复制图层','Layers copied'))
   })
 }
 function copy(){
  void operation(async signal=>{
   const release=await prepareCreative(doc.layers.filter(l=>l.visible))
   try{
    const base64=await encodeEditedPng(source,{...recipe,...doc},registry)
    signal.throwIfAborted()
    await invoke('cutoutCopy',{base64})
    warn(t('已复制合成图','Image copied'))
   }finally{release()}
  })
 }
 function cutout(){
  if(doc.person){send('edit',{...doc,person:{...doc.person,enabled:!doc.person.enabled}});return}
  void operation(async signal=>{
    const person=await runCutout(asset.path,signal)
    signal.throwIfAborted()
    if(documentRef.current===doc)send('edit',{...doc,person})
  })
 }
 useEffect(()=>{stage.current?.focus();return ()=>controller.current?.abort()},[])
 useEffect(()=>{
  try{localStorage.setItem('ir.annotation.pen.v1',JSON.stringify({color:pen.color,width:pen.width}))}catch{}
 },[pen.color,pen.width])
 useEffect(()=>{
   if(!message)return
   const timer=setTimeout(()=>warn(''),4200)
   return ()=>clearTimeout(timer)
 },[message])
 useEffect(()=>{
   if(mask!==undefined||confirm||busy)return
   const paste=(e:ClipboardEvent)=>{
    if((e.target as Element)?.closest('input,textarea,[contenteditable=true]'))return
    const files=Array.from(e.clipboardData?.files??[]).filter(f=>f.type.startsWith('image/'))
    if(files.length){
      clearTimeout(pendingPaste.current);e.preventDefault();e.stopImmediatePropagation()
      // An older system bitmap may still be on the clipboard after Ctrl+X
      // in the internal layer clipboard. Only prefer it after a real change.
      void invoke<boolean>('creativeClipboardCurrent').then(fresh=>fresh?transfer('paste'):batch(files),()=>batch(files))
    }
   }
   const key=(e:KeyboardEvent)=>{
    if(e.isComposing||e.defaultPrevented||document.querySelector('[data-font-popup],[data-output-layer],[data-draft-list],[data-draft-prompt],.iv-info,[data-look-editor]'))return
    if((sizeOpen||crop)&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();setCrop(undefined);sizePanel(false);return}
    if((e.target as Element)?.closest('input:not([type=range]):not([type=checkbox]):not([type=color]),textarea,select,[contenteditable=true]'))return
    const k=e.key.toLowerCase(),ctrl=e.metaKey||e.ctrlKey
    const consume=()=>{e.preventDefault();e.stopImmediatePropagation()}
    if(crop){if(e.key==='Enter'){consume();applyCrop()}return}
    if(sizeOpen)return
    if(e.key==='Tab'&&!ctrl&&!e.altKey){consume();hide(!quiet);return}
    if(e.key==='Escape'&&quiet){consume();hide(false);return}
    if(viewer&&ctrl&&e.shiftKey&&k==='e'){consume();viewer.openPrism();return}
    if(ctrl&&k==='0'){consume();view.current?.fit();return}
    if(ctrl&&k==='1'){consume();view.current?.actual();return}
    if(ctrl&&e.altKey&&k==='c'){consume();toggleSize();return}
    if(viewer&&ctrl&&e.altKey&&k==='i'){consume();finish('export');return}
    if(e.key==='Escape'){consume();tool==='select'?closeBoard():setTool('select');return}
    if(ctrl&&k==='v'){clearTimeout(pendingPaste.current);pendingPaste.current=window.setTimeout(()=>transfer('paste'),100);return}
    if(ctrl&&(k==='c'||k==='x')){consume();if(!e.repeat)transfer(k==='c'?'copy':'cut');return}
    if(ctrl&&k==='a'){consume();group(doc.layers.filter(l=>l.kind!=='base'&&!l.locked).map(l=>l.id));show('layers');return}
    if(ctrl&&(k==='['||k===']')){consume();move(k==='['?-1:1);return}
    if(ctrl&&k==='d'){consume();if(!e.repeat)duplicate();return}
    if(ctrl&&(k==='z'||k==='y')){consume();send(k==='y'||e.shiftKey?'redo':'undo');return}
    if(ctrl&&k==='s'){consume();if(viewer)viewer.save();else finish('preview');return}
    if(e.key==='Delete'||e.key==='Backspace'){consume();remove();return}
    if(ctrl||e.altKey)return
    const mode=modes.find(m=>shortcuts[m]?.toLowerCase()===k)
    if(mode){consume();setTool(mode);show('edit');return}
    if(transformable(selected)&&e.key.startsWith('Arrow')){
      consume()
      const n=e.shiftKey?10:1
      send('edit',{...doc,layers:transformCreative(doc.layers,ids,geom.width,geom.height,
        k==='arrowleft'?-n:k==='arrowright'?n:0,k==='arrowup'?-n:k==='arrowdown'?n:0)},'move')
    }
   }
   window.addEventListener('paste',paste,true);window.addEventListener('keydown',key,true)
   return ()=>{window.removeEventListener('paste',paste,true);window.removeEventListener('keydown',key,true)}
 })
 const editor=<div ref={stage} data-edit-board data-quiet={quiet} tabIndex={-1} role="dialog" aria-modal="true" className="creative-board"
   onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.stopPropagation();e.preventDefault()}}}
   onDrop={e=>{e.stopPropagation();e.preventDefault();const list=Array.from(e.dataTransfer.files).filter(f=>f.type.startsWith('image/'));if(list.length)batch(list)}}>
  <header className="cb-title" onPointerDown={drag.down} onPointerMove={drag.move}
    onPointerCancel={drag.clear} onPointerUp={drag.clear}
    onDoubleClick={e=>{if(!isViewerDragControl(e.target))void invoke('windowMaximize')}}>
    <span className="cb-brand">IR <b>Prism</b></span>
    <span className="cb-heading">{t('图片编辑','Image editor')}</span>
    <i/>
    <button disabled={!!crop||busy||!history.past.length} onClick={()=>send('undo')} title={t('撤销','Undo')}><Undo2 size={16}/></button>
    <button disabled={!!crop||busy||!history.future.length} onClick={()=>send('redo')} title={t('重做','Redo')}><Redo2 size={16}/></button>
    <span className="cb-filename">{asset.name}</span>
    <button data-board-add-image disabled={busy||!!crop} onClick={()=>batch(undefined)} title={t('添加图片 · 也可拖入或粘贴','Add image · drop or paste')}><ImagePlus size={16}/><span>{t('图片','Image')}</span></button>
    <button data-board-cutout disabled={busy||!!crop} onClick={cutout} aria-pressed={!!doc.person?.enabled} title={t('本地人像抠图','Local portrait cutout')}><Scissors size={16}/><span>{t('抠图','Cutout')}</span></button>
    <button onClick={copy} disabled={busy||!!crop} title={t('复制合成图','Copy merged image')}><Copy size={15}/><span>{ui('复制')}</span></button>
    <button className="cb-apply" data-board-apply disabled={busy||!!history.draft||!!crop} onClick={()=>finish('preview')}><Check size={16}/>{t('应用','Apply')}</button>
    <button onClick={closeBoard} disabled={busy} title={viewer?t('收起工具','Hide tools'):t('关闭','Close')}><X size={16}/></button>
  </header>
  <div className="cb-body" inert={busy||confirm||mask!==undefined}>
   <nav className="cb-tools">
     <button data-vqe-crop-btn aria-pressed={!!crop} title={ui('裁剪')} onClick={toggleCrop}><Crop size={17}/></button>
     <button data-canvas-size aria-pressed={sizeOpen} title={t('画布大小','Canvas size')+' · Ctrl+Alt+C'} onClick={toggleSize}><Scaling size={17}/></button>
     {modes.map(k=>{
     const Icon=icons[k]
     const name=labels[k][Number(en)]
     return <button key={k} title={name+(shortcuts[k]?' · '+shortcuts[k]:'')} aria-label={name} data-tool={k}
       disabled={!!crop} aria-pressed={!crop&&tool===k} onClick={()=>{sizePanel(false);setTool(k);show('edit')}}><Icon size={17}/></button>
   })}</nav>
   <div className="cb-center">
    <BoardStage {...{view,quiet,setPercent,crop,setCrop,source,recipe,registry,doc,id:selected.id,ids,en,tool,pen,select,setTool,setPen,send,addText,fail,scale,zoom}}/>
    <footer><span>{geom.width} × {geom.height}</span>
      <span className="cb-tip">{tool==='select'?t('空格拖动 · 滚轮缩放 · Tab 看图','Space to pan · Scroll to zoom · Tab to view'):tool==='text'?t('单击画布添加文字','Click to add text'):t('Shift 锁定方向或比例 · Alt 从中心绘制','Shift snaps · Alt draws from center')}</span>
      {viewer&&<>
        <button data-board-prev disabled={!viewer.prev||!!crop} title={t('上一张','Previous')} onClick={()=>viewer.navigate(-1)}>‹</button>
        <button data-board-next disabled={!viewer.next||!!crop} title={t('下一张','Next')} onClick={()=>viewer.navigate(1)}>›</button>
      </>}
      <button onClick={()=>zoom(clamp(scale*.8,.1,32))}><Minus size={14}/></button>
      <button data-actual title="1:1 · Ctrl+1" onClick={()=>view.current?.actual()}>{percent}%</button>
      <button data-fit-view title={t('适应窗口','Fit')+' · Ctrl+0'} onClick={()=>view.current?.fit()}><Scan size={14}/></button>
      <button onClick={()=>zoom(clamp(scale*1.25,.1,32))}><Plus size={14}/></button>
      {viewer&&<>
        <button data-board-export disabled={!!crop} onClick={()=>finish('export')}>{ui('导出')}</button>
        <button data-board-save disabled={!!crop} onClick={viewer.save}>{t('保存副本','Save copy')}</button>
        <button data-viewer-open-prism disabled={!!crop} onClick={viewer.openPrism}>IR Prism</button>
      </>}
    </footer>
   </div>
   <aside className="cb-side">
     <nav inert={!!crop}>{viewer&&<button data-panel="color" aria-pressed={section==='color'&&!sizeOpen} onClick={()=>{sizePanel(false);show('color')}}>{ui('调色')}</button>}{(['edit','layers','layout'] as const).map((tab,n)=>{
      const Icon=[SlidersHorizontal,Layers,LayoutTemplate][n]
      return <button key={tab} data-panel={tab} onClick={()=>{sizePanel(false);show(tab)}} aria-pressed={tab===section&&!sizeOpen}><Icon size={15}/>{[t('属性','Style'),t('图层','Layers'),t('模板','Layouts')][n]}</button>
     })}</nav>
     <div className="cb-inside" key={section+id+tool}>
      {crop?<CropPanel crop={crop} size={geom} set={setCrop} apply={applyCrop} cancel={()=>setCrop(undefined)}/>:
       sizeOpen?<CanvasSize size={geom} frame={doc.layers.find(l=>l.kind==='base')?.frame} commit={resizeCanvas} cancel={()=>sizePanel(false)}/>:<>
      {section==='color'&&<ColorPanel doc={doc} change={(d,g)=>send('edit',d,g)}/>}
      {section==='edit'&&<>
       <h3>{drawing?labels[tool][Number(en)]:layerTitle(selected,en)}</h3>
       {drawing||tool==='picker'?<MarkControls kind={tool} t={t} style={pen} update={v=>setPen({...pen,...v})}/>:
       selected.locked?<p>{t('图层已锁定','Layer locked')}</p>:
       <LayerControls layer={selected} t={t} change={update} pen={editMask} replace={()=>batch(undefined,undefined,0,0,true)}/>}
       <button className="cb-summary" onClick={()=>show('layers')}><Layers size={14}/>{t('全部图层','All layers')}<b>{doc.layers.length}</b></button>
      </>}
      {section==='layers'&&<BoardLayers items={doc.layers} id={selected.id} t={t} en={en} ids={ids} choose={chooseRow}
        toggle={(l,k)=>commit(doc.layers.map(x=>x===l?{...l,[k]:!l[k]}:x))} move={move} duplicate={duplicate} remove={remove}/>}
      {section==='layout'&&<BoardTemplates w={geom.width} h={geom.height} doc={doc} commit={commit} t={t} batch={batch} fail={fail}/>}
      </>}
     </div>
   </aside>
  </div>
  {mask!==undefined&&<PrismSelection source={source} recipe={{...recipe,...doc}} layers={doc.layers} activeId={selected.id} registry={registry}
    initialBrush={mask} onClose={()=>editMask(undefined)} onLayers={(layers,active)=>{commit(layers);choose(active);editMask(undefined)}}/>}
  {message&&<div className="cb-notice" role="status">{message}</div>}
  {busy&&<div className="cb-shade"><button onClick={()=>controller.current?.abort()}>{t('处理中 · 取消','Working · Cancel')}</button></div>}
  {confirm&&<div className="cb-shade"><div><p>{t('放弃本次图片编辑？','Discard this editing session?')}</p>
    <button onClick={()=>ask(false)}>{t('继续编辑','Keep editing')}</button>
    <button onClick={close}>{t('放弃修改','Discard')}</button>
  </div></div>}
 </div>
 return viewer?editor:createPortal(editor,document.body)
}
