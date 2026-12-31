import { tr as ui } from '../../utils/uiLanguage.ts'
import { useEffect,useLayoutEffect,useRef,useState } from 'react'
import { Brush, ClipboardCopy, Download, LoaderCircle, Maximize2, Minimize2, ScanFace, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { invoke } from '../../bridge'
import type { Asset } from '../../types'
import { applyMatte, matteSource, prepareMatte, type PersonMatte } from '../../utils/personMatte'
import { runCutout } from '../../utils/runCutout'
import PersonRepair from './editor/PersonRepair'
import {tr,useInterfaceLanguage} from '../../utils/uiLanguage'
import {CutoutZoom,useCutoutViewport,type CutoutViewRef} from './editor/CutoutViewport'
import '../../styles/person-cutout.css'

type Props={asset:Asset;onClose:()=>void;onSaved?:(path:string)=>void}
type Source={image:HTMLImageElement;person:PersonMatte}
function paint(can:HTMLCanvasElement,{image,person}:Source,maxEdge:number,original=false){
  const ratio=Math.min(1,maxEdge/Math.max(image.naturalWidth,image.naturalHeight))
  can.width=Math.max(1,Math.round(image.naturalWidth*ratio))
  can.height=Math.max(1,Math.round(image.naturalHeight*ratio))
  const ctx=can.getContext('2d',{willReadFrequently:true})!
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(original?image:matteSource(person,image),0,0,can.width,can.height)
  if(!original)applyMatte(ctx,person,0,0,can.width,can.height)
}
async function encode(src:Source){
  const can=document.createElement('canvas')
  try{
    await prepareMatte(src.person,src.image)
    paint(can,src,Infinity)
    const url=can.toDataURL('image/png')
    if(!url.startsWith('data:image/png;base64,'))throw Error(ui("无法编码透明图片，请检查原图尺寸"))
    return url.split(',')[1]
  }finally{can.width=can.height=0}
}
export default function CutoutDialog({asset,onClose,onSaved}:Props){
  const [src,show]=useState<Source>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const [bg,background]=useState('grid'),[original,compare]=useState(false)
  const [repairing,repair]=useState<'manual'|'refine'>()
  const [prepared,ready]=useState<Source>()
  const [grabbing,grab]=useState(false)
  const jobQueue=useRef<Promise<void>>(Promise.resolve())
  const stage=useRef<HTMLDivElement>(null)
  const viewportRef:CutoutViewRef=useRef(null)
  const drag=useRef<{id:number;x:number;y:number}|null>(null)
  const en=useInterfaceLanguage()==='en'
  const width=src?.image.naturalWidth??0,height=src?.image.naturalHeight??0
  const camera=useCutoutViewport(stage,width,height,viewportRef)
  const pending=!!src&&prepared!==src
  const maxLabel=camera.maximized?(en?'Restore':ui('还原窗口')):(en?'Maximize':ui('最大化'))
  const [error,fail]=useState(''),[retry,again]=useState(0)
  const canvas=useRef<HTMLCanvasElement>(null),dlg=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const d=dlg.current!,job=new AbortController()
    d.showModal()
    async function start(){
      if(job.signal.aborted)return
      fail('');show(undefined)
      const image=new Image();image.crossOrigin='anonymous'
      image.src=await invoke<string>('cutoutImage',{assetId:asset.id,filePath:asset.path})
      await image.decode()
      if(image.naturalWidth*image.naturalHeight>33554432||Math.max(image.naturalWidth,image.naturalHeight)>8192)
        throw Error(ui("图片超过 8192 像素边长或 32 兆像素面积上限，请先缩小副本"))
      const person=await runCutout(asset.path,job.signal)
      if(!job.signal.aborted)show({image,person})
    }
    queueMicrotask(()=>void start().catch(e=>{if(!job.signal.aborted)fail(e.message)}))
    return ()=>{job.abort();d.close()}
  },[asset.path,retry])
  // Coalesce slider changes before replaying detailed refinements. Only the
  // latest requested revision can reach the preview or enable an export.
  useEffect(()=>{
    if(!src)return
    const task=new AbortController()
    const timeout=window.setTimeout(()=>{
      jobQueue.current=jobQueue.current.then(async()=>{
        if(task.signal.aborted)return
        await prepareMatte(src.person,src.image,task.signal)
        if(!task.signal.aborted)ready(src)
      }).catch(e=>{if(!task.signal.aborted)fail(e.message)})
    },src.person.repair?.refinements?.length?120:0)
    return ()=>{task.abort();clearTimeout(timeout)}
  },[src])
  // Grow in steps to avoid re-rasterizing on each wheel tick. At 100% and
  // above, each displayed pixel comes from the full source, not a thumbnail.
  const longest=Math.max(width,height)
  const previewEdge=Math.min(longest,Math.max(1536,Math.ceil(
    longest*camera.scale*(window.devicePixelRatio||1)/1024)*1024))
  useEffect(()=>{
    if(!prepared||repairing||pending)return
    const frame=requestAnimationFrame(()=>{
      try{if(canvas.current)paint(canvas.current,prepared,previewEdge,original)}
      catch(e){fail((e as Error).message)}
    })
    return ()=>cancelAnimationFrame(frame)
  },[prepared,original,previewEdge,repairing,pending])
  useLayoutEffect(()=>{
    const dest=canvas.current
    return ()=>{if(dest)dest.width=dest.height=0}
  },[])
  async function beginRepair(mode:'manual'|'refine'){
    if(!src||busy||pending)return
    setBusy(true);setMessage('')
    try{await prepareMatte(src.person,src.image);repair(mode)}
    catch(e){setMessage((e as Error).message)}
    finally{setBusy(false)}
  }
  async function output(mode:'copy'|'save'|'prism'){
    if(!src||busy||pending)return
    setBusy(true);setMessage('')
    try{
      if(mode==='prism'){
        await invoke('openPrismWindow',{asset,cutout:src.person})
        onClose();return
      }
      const base64=await encode(src)
      if(mode==='copy'){
        await invoke('cutoutCopy',{base64});setMessage(ui("已复制透明 PNG"))
      }else{
        const fileName=asset.name.replace(/\.[^.]+$/,'')+ui(" - 人物.png")
        const path=await invoke<string|null>('imageEditorExport',{assetId:asset.id,filePath:asset.path,base64,fileName,chooseLocation:true})
        if(path){setMessage(ui("已保存 · ")+path);onSaved?.(path)}
      }
    }catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
  }
  const expanded=camera.maximized
  const maximize=()=>camera.setMaximized(v=>!v)
  const stopDrag=()=>{drag.current=null;grab(false)}
  return <><dialog className="person-cutout" data-maximized={expanded} ref={dlg}
    onKeyDown={e=>{
      e.stopPropagation()
      if(repairing||e.nativeEvent.isComposing||!src)return
      if((e.ctrlKey||e.metaKey)&&(e.key==='0'||e.key==='1')){
        e.preventDefault();if(e.key==='0')camera.fit();else camera.actual()
      }else if(e.key===' '&&(e.target===stage.current||stage.current?.matches(':hover')))e.preventDefault()
    }} onCancel={e=>{e.preventDefault();if(!busy&&!repairing)onClose()}}>
    <header onDoubleClick={e=>{if(!(e.target as Element).closest('button'))maximize()}}>
      <ScanFace size={18}/><strong>{ui("人物抠图")}</strong><span>{asset.name}</span>
      <button type="button" data-cutout-maximize title={maxLabel} aria-label={maxLabel} aria-pressed={expanded} onClick={maximize}>
        {expanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}
      </button>
      <button type="button" data-cutout-close title={ui("关闭")} disabled={busy} onClick={onClose}><X size={16}/></button>
    </header>
    <div className="pc-work">
      <div className="pc-canvas">
      <div className={'pc-stage pc-'+bg} ref={stage} tabIndex={0} data-grabbing={grabbing}
        onDoubleClick={e=>{if(src&&e.button===0)camera.toggleAt(e.clientX,e.clientY)}}
        onPointerDown={e=>{
          if(!src||drag.current||(e.button!==0&&e.button!==1))return
          e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId)
          drag.current={id:e.pointerId,x:e.clientX-camera.x,y:e.clientY-camera.y}
        }}
        onPointerMove={e=>{
          const start=drag.current
          if(!start||start.id!==e.pointerId)return
          const x=e.clientX-start.x,y=e.clientY-start.y
          if(!grabbing&&Math.hypot(x-camera.x,y-camera.y)<2)return
          grab(true);camera.pan({x,y})
        }}
        onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}>
        <canvas ref={canvas} data-cutout-preview hidden={!src}
          style={{width:width*camera.scale,height:height*camera.scale,
            transform:'translate('+camera.x+'px,'+camera.y+'px)',imageRendering:camera.scale>=4?'pixelated':'auto'}}/>
        {!src&&<div className="pc-status">{error?<><span>{error}</span><button onClick={()=>again(n=>n+1)}>{ui("重试")}</button></>:<><LoaderCircle size={26}/>{ui("正在本机分离主体…")}<button type="button" data-cutout-cancel onClick={onClose}>{tr("取消处理")}</button></>}</div>}
      </div>
      {src&&<div className="pc-zoom-bar">
        <CutoutZoom camera={camera}/>
        <span>{en?'Scroll to zoom · Drag to pan · Double-click for 100%':ui('滚轮缩放 · 拖动画布 · 双击切换原大')}</span>
      </div>}
      </div>
      <aside>
        <b>{ui("预览")}</b>
        <div>{[false,true].map(x=><button key={String(x)} aria-pressed={x===original} onClick={()=>compare(x)}>{x?ui("原图"):ui("抠图结果")}</button>)}</div>
        <div className="pc-swatches">{[['grid',ui("棋盘格")],['white',ui("白色")],['black',ui("黑色")],['blue',ui("蓝色")]].map(([key,s])=><button key={key} className={'pc-'+key} aria-label={s} title={s} aria-pressed={key===bg} onClick={()=>background(key)}/>)}</div>
        <button type="button" data-cutout-repair title={tr('恢复误删部分或隐藏背景')} disabled={!src||busy||pending} onClick={()=>void beginRepair('manual')}>
          <Brush size={15}/>{src?.person.repair?tr('继续修补'):tr('修补蒙版')}
        </button>
        <button type="button" data-cutout-refine disabled={!src||busy||pending}
          title={en?'Refine edges while preserving brush edits':ui('保护手动修补区域，精修人物边缘')} onClick={()=>void beginRepair('refine')}>
          <Sparkles size={15}/>{en?'Refine edges':ui('智能精修')}
        </button>
        <b>{ui("边缘调整")}</b>
        {src&&(['softness','edge'] as const).map(k=><label key={k}>{k==='edge'?ui("边缘收缩"):ui("边缘柔化")}<output>{src.person[k]}</output>
          <input type="range" min={k==='edge'?-60:0} max={k==='edge'?60:12} step={k==='edge'?1:.25} disabled={busy} value={src.person[k]}
            onChange={e=>{compare(false);fail('');show({...src,person:{...src.person,[k]:+e.target.value}})}}/></label>)}
        {src&&<small>{src.image.naturalWidth} × {src.image.naturalHeight}　PNG<br/>{ui("背景色仅用于预览")}</small>}
      </aside>
    </div>
    <footer><span role="status">{(src&&error)||(pending?(en?'Updating preview…':ui('正在更新预览…')):message||ui("本地处理 · 保留原图"))}</span>
      <button data-cutout-copy disabled={!src||busy||pending} onClick={()=>void output('copy')}><ClipboardCopy size={14}/>{ui("复制透明图片")}</button>
      <button data-cutout-prism disabled={!src||busy||pending} onClick={()=>void output('prism')}><SlidersHorizontal size={14}/>{ui("用 Prism 编辑")}</button>
      <button data-cutout-save disabled={!src||busy||pending} onClick={()=>void output('save')}><Download size={14}/>{ui("保存 PNG")}</button>
    </footer>
  </dialog>
  {repairing&&src&&<PersonRepair title={asset.name} asset={asset} viewportRef={viewportRef} startRefine={repairing==='refine'} source={src.image} person={src.person} close={()=>repair(undefined)}
    apply={person=>{show({...src,person});compare(false);repair(undefined)}}/>}
  </>
}


