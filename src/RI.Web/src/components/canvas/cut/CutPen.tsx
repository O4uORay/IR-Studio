import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Check,Diamond,MousePointer2,PenTool as PenIcon,Redo2,Trash2,Undo2,X} from 'lucide-react'
import PathSurface,{closeContour,deleteNode,useDrawingHistory,type NodeRef,type PenTool} from '../editor/PathSurface'
import {validPenPath,type XY,type PenPath} from '../../../utils/penPath'
import {evaluate} from './automation'
import {bounds,transform} from './render'
import {replaceMask,visualMatrix} from './geometry'
import {withClip} from './timelineOps'
import {clamp,type Clip,type CutProps,type GeoMask} from './types'
import './CutPen.css'

type Props={api:CutProps;view:Parameters<NonNullable<CutProps['penOverlay']>>[0];exit:()=>void}
const modes=[
  ['pen','钢笔 · 点按添加，拖动创建手柄，单击首点闭合',PenIcon],
  ['direct','直接选择 · 移动锚点或手柄',MousePointer2],
  ['corner','转换顶点 · 单击变为折角，拖动创建手柄',Diamond],
  ['remove','删除顶点 · Delete',Trash2]
] as const

/** Map every absolute incoming/outgoing handle, not only the anchor point.
 * The stage and overlay both use normalized coordinates, so zoom/pan do not
 * rescale stored coordinates or shrink the handles on small pieces of media. */
function mapPath(path:PenPath,m:DOMMatrix):PenPath{
  const xy=({x,y}:XY)=>({x:m.a*x+m.c*y+m.e,y:m.b*x+m.d*y+m.f})
  return path.map(c=>({...c,points:c.points.map(k=>({...xy(k),a:k.a&&xy(k.a),b:k.b&&xy(k.b)}))}))
}
function updateMask(raw:Clip,path:PenPath,w:number,h:number):Clip{
  if(!path.length||!validPenPath(path))throw Error(ui("每条蒙版路径至少需要三个点并闭合"))
  if(raw.mask?.kind==='path')return {...raw,mask:{...raw.mask,path,enabled:true}}
  const mask:GeoMask={kind:'path',x:0,y:0,width:w,height:h,rotation:0,radius:0,feather:0,enabled:true,invert:false,opacity:100,path}
  return replaceMask(raw,mask)
}
type Ready=Props & {raw:Clip;toStage:DOMMatrix;toPath:DOMMatrix;w:number;h:number;monitor:HTMLElement}

function Drawing({api,view,exit,raw,toStage,toPath,w,h,monitor}:Ready){
  const [node,select]=useState<NodeRef>()
  const [mode,setMode]=useState<PenTool>('pen')
  const initial=raw.mask?.kind==='path'?raw.mask.path:undefined
  const drawing=useDrawingHistory<PenPath>(initial??[])
  const root=useRef<HTMLDivElement>(null),dragging=useRef(false)
  const open=drawing.now.at(-1)?.closed===false
  const total=drawing.now.reduce((n,c)=>n+c.points.length,0)
  const enabled=!!drawing.now.length&&drawing.now.every(c=>c.points.length>=3)
  const locked=api.seq.tracks[raw.track].locked
  function preview(path:PenPath){
    const complete=path.filter(c=>c.closed&&c.points.length>=3)
    if(!complete.length||!validPenPath(complete)){api.previewDraft?.(null);return}
    api.previewDraft?.(withClip(api.seq,updateMask(raw,complete,w,h)))
  }
  useEffect(()=>{
    root.current?.focus({preventScroll:true})
    const up=()=>{dragging.current=false}
    window.addEventListener('pointerup',up,true)
    window.addEventListener('pointercancel',up,true)
    return ()=>{
      window.removeEventListener('pointerup',up,true)
      window.removeEventListener('pointercancel',up,true)
      api.previewDraft?.(null)
    }
  },[])
  useEffect(()=>{if(drawing.canUndo||drawing.canRedo)preview(drawing.now)},[drawing.now])
  function finish(){
    if(locked)return api.notice(ui("轨道已锁定"))
    const path=closeContour(drawing.now)
    if(!path.length||!validPenPath(path))return api.notice(ui("请在每条路径上标出至少三个锚点，点击首点闭合"))
    if(initial!==path||!raw.mask?.enabled){
      api.previewDraft?.(null)
      api.commit(withClip(api.seq,updateMask(raw,path,w,h)))
    }
    exit()
  }
  function cancel(){api.previewDraft?.(null);exit()}
  function undo(){select(undefined);drawing.undo()}
  function redo(){select(undefined);drawing.redo()}
  function remove(){
    if(!node)return
    drawing.change(deleteNode(drawing.now,node));select(undefined)
  }
  function close(){
    const closed=closeContour(drawing.now)
    if(closed!==drawing.now){drawing.change(closed);select(undefined);setMode('pen')}
  }
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||e.code==='Space'||e.key===' ')return
      if((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true],.cut-modal,dialog[open],[data-shortcut-recorder]'))return
      if(document.querySelector('.cut-modal,dialog[open][data-path-dialog]'))return
      // The common path surface owns Escape while a handle is being dragged.
      if(dragging.current&&e.key==='Escape'){dragging.current=false;return}
      e.preventDefault();e.stopImmediatePropagation()
      if(dragging.current||e.repeat)return
      const k=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey
      if(k==='escape')cancel()
      else if(k==='enter')finish()
      else if(ctrl&&k==='z'){if(e.shiftKey)redo();else undo()}
      else if(ctrl&&k==='y')redo()
      else if(k==='delete'||k==='backspace')remove()
      else if(k==='v'&&!ctrl)setMode('direct')
      else if(k==='g'&&!ctrl)setMode('pen')
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  })
  return <>
    <div className="cut-pen" ref={root} tabIndex={-1} data-cut-pen data-pen-editor
      data-panning={!!api.spaceHeld} onPointerDownCapture={e=>{if(!api.spaceHeld&&e.button===0)dragging.current=true}}>
      <PathSurface path={mapPath(drawing.now,toStage)} width={api.seq.width*view.factor} height={api.seq.height*view.factor}
        selected={node} select={select} tool={mode} disabled={locked||api.spaceHeld}
        commit={path=>drawing.change(mapPath(path,toPath))}
        preview={path=>preview(path?mapPath(path,toPath):drawing.now)}/>
    </div>
    {createPortal(
      <div data-cut-pen-tools data-pen-editor className="cut-pen-tools" onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
        <span title={raw.name}>{total?ui("路径 ")+drawing.now.length+' · '+total+ui(" 点"):ui("钢笔蒙版")}</span>
        {modes.map(([id,title,Icon])=>
          <button type="button" key={id} aria-pressed={id===mode} title={ui(title)} data-cut-pen-mode={id} onClick={()=>setMode(id)}><Icon/></button>)}
        <i/>
        <button type="button" disabled={!drawing.canUndo} title={ui("撤销锚点 Ctrl+Z")} onClick={undo}><Undo2/></button>
        <button type="button" disabled={!drawing.canRedo} title={ui("重做锚点 Ctrl+Shift+Z")} onClick={redo}><Redo2/></button>
        <button type="button" disabled={!open||!enabled} title={ui("闭合后可继续绘制其他轮廓")} data-cut-pen-close onClick={close}>{ui("闭合")}</button>
        <button type="button" title={ui("取消 Esc")} data-cut-pen-cancel onClick={cancel}><X/></button>
        <button type="button" title={ui("应用钢笔蒙版 Enter")} disabled={!enabled||locked} data-cut-pen-apply onClick={finish}><Check/> {ui("应用")}</button>
      </div>,monitor)}
    {raw.mask&&raw.mask.kind!=='path'&&createPortal(<span className="cut-pen-warning">{ui("应用时将替换原几何蒙版，可撤销")}</span>,monitor)}
  </>
}

export default function CutPen(props:Props){
  const {api,view,exit}=props
  const {seq,selected,time}=api
  const raw=seq.clips.find(v=>v.id===selected[0]&&v.kind!=='audio')
  const monitor=view.canvas?.closest<HTMLElement>('.cut-view')
  const ctx=view.canvas?.getContext('2d')
  if(!monitor||!ctx||view.factor<=0)return null
  function message(text:string){
    return createPortal(<div className="cut-pen-tools" onPointerDown={e=>e.stopPropagation()}>
      <span>{text}</span><button type="button" title={ui("返回选择工具")} onClick={exit}><X/></button>
    </div>,monitor!)
  }
  if(api.playing)return null
  if(!raw||!seq.tracks[raw.track].visible||time<raw.start-1e-6||time>raw.start+raw.duration+1e-6)
    return message(ui("请选择播放头处的可见画面片段"))
  if(seq.tracks[raw.track].locked)return message(ui("请先解锁轨道"))
  const shown=evaluate(raw,clamp(time-raw.start,0,raw.duration))
  const {w,h}=raw.kind==='adjustment'?{w:seq.width,h:seq.height}:bounds(shown,seq,ctx)
  const mask=shown.mask?.kind==='path'?shown.mask:undefined
  const mw=mask?.width??w,mh=mask?.height??h
  // Adjustment masks are applied after the chain in output space.
  // Other masks are applied before the ordered transform effects.
  const base=raw.kind==='adjustment'?new DOMMatrix():visualMatrix(shown,seq).multiply(transform(shown,w,h))
  const toStage=new DOMMatrix().scale(1/seq.width,1/seq.height).multiply(base)
    .translate(w/2+(mask?.x??0),h/2+(mask?.y??0))
    .rotate(mask?.rotation??0).translate(-mw/2,-mh/2).scale(mw,mh)
  const toPath=toStage.inverse()
  if(!Number.isFinite(toPath.a)||mw<1||mh<1)return message(ui("当前缩放或蒙版尺寸过小"))
  return <Drawing key={raw.id} {...props} raw={raw} toStage={toStage} toPath={toPath} monitor={monitor} w={w} h={h}/>
}
