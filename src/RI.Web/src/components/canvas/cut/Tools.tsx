import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useEffect, useRef, useState } from 'react'
import {useEditorShortcuts,editorShortcutHint} from '../../../utils/editorShortcuts'
import {PenTool,MousePointer2,Hand,ZoomIn,Scissors,Crosshair,RotateCw,RectangleHorizontal,RectangleEllipsis,Circle,Type,Square,Blend,Captions,Spline,ScanFace,ChevronDown,Scan} from 'lucide-react'
import {startAssetDrag} from './Bin'
import type {CutProps,CutTool,ShapeTool,Kind} from './types'
export const shapes:ShapeTool[]=['rect','roundRect','ellipse']
export const isShape=(mode:CutTool):mode is ShapeTool=>shapes.includes(mode as ShapeTool)
const groups=[
  ['select','选择','V',MousePointer2],['hand','抓手','H',Hand],['zoom','缩放','Z',ZoomIn],
  ['razor','剃刀','C',Scissors],['anchor','锚点','Y',Crosshair],['rotate','旋转','W',RotateCw],['pen','钢笔蒙版','G',PenTool]
] as const
const shapesList=[
  ['rect','矩形',RectangleHorizontal],['roundRect','圆角矩形',RectangleEllipsis],['ellipse','椭圆',Circle]
] as const
export type ShapeOptions={fill:string;stroke:string;line:number}
type Props={api:CutProps;tool:CutTool;choose:(tool:CutTool)=>void;add:(k:Kind|'caption')=>void;mask:boolean;
  canMask:boolean;mode:(m:boolean)=>void;options:ShapeOptions;style:(o:ShapeOptions)=>void;guides:()=>void}
export default function Tools({api,tool,choose,add,mask,canMask,mode,options,style,guides}:Props){
  useEditorShortcuts()
  const hint=(s:string)=>editorShortcutHint('cut',s)
  const [menu,show]=useState(false),[last,keep]=useState<ShapeTool>('rect')
  const choice=isShape(tool)?tool:last
  const icon=shapesList.find(([k])=>k===choice)!
  const Icon=icon[2],trigger=useRef<HTMLDivElement>(null)
  const timer=useRef(0),held=useRef(false)
  const active=api.seq.clips.find(c=>c.id===api.selected[0])
  useEffect(()=>{
    const off=(e:PointerEvent)=>{if(!trigger.current?.contains(e.target as Node))show(false)}
    function escape(e:KeyboardEvent){if(e.key==='Escape')show(false)}
    window.addEventListener('pointerdown',off);window.addEventListener('keydown',escape)
    return ()=>{clearTimeout(timer.current);window.removeEventListener('pointerdown',off);window.removeEventListener('keydown',escape)}
  },[])
  function clicked(t:ShapeTool){choose(t);keep(t);show(false)}
  return <div className="cut-tools" role="toolbar" aria-label={ui("剪辑与绘图工具")}>
    {groups.map(([id,label,hot,I],index)=><button key={id} className={index===3?'ct-sep':''} title={ui(label)+'  '+hint(hot)} aria-label={ui(label)} data-tool={id} aria-pressed={tool===id} onClick={()=>choose(id)}><I/></button>)}
    <div ref={trigger} className="ct-shape ct-sep">
      <button title={ui(icon[1])+ui("工具  Q · 右键或长按切换")} data-tool="shape" aria-pressed={isShape(tool)} onClick={()=>{if(!held.current)clicked(choice)}}
        onPointerDown={e=>{held.current=false;if(!e.button)timer.current=window.setTimeout(()=>{held.current=true;show(true)},350)}}
        onPointerUp={()=>clearTimeout(timer.current)} onPointerLeave={()=>clearTimeout(timer.current)}
        onContextMenu={e=>{e.preventDefault();show(true)}}><Icon/></button>
      <button title={ui("选择形状工具")} data-shape-menu onClick={()=>show(!menu)}><ChevronDown/></button>
      {menu&&<div role="menu">{shapesList.map(([id,label,I])=>
        <button role="menuitem" key={id} data-cut-create={id} onClick={()=>clicked(id)}><I/>{ui(label)}{ui("工具")}<kbd>Q</kbd></button>)}</div>}
    </div>
    <button title={ui("文字工具  ")+hint('Ctrl+T')} data-tool="text" data-cut-create="text" aria-pressed={tool==='text'} onClick={()=>choose('text')}><Type/></button>
    {([['solid',ui("纯色"),'Ctrl+Y',Square],['adjustment',ui("调整图层"),'Ctrl+Alt+Y',Blend],['caption',ui("字幕"),'',Captions]] as const).map(([k,label,hot,I])=>
      <button key={k} title={ui(label)+'  '+hot} data-cut-create={k} draggable={k!=='caption'} onDragStart={e=>startAssetDrag(e,{kind:k})} onClick={()=>add(k)}><I/><span>{label}</span></button>)}
    {active?.kind==='image'&&<button title={ui("静态图片人物抠图")} onClick={()=>api.openCutout?.(active.id)}><ScanFace/><span>{ui("抠图")}</span></button>}
    {!isShape(tool)&&active?.mask&&canMask&&<button data-mode="mask" aria-pressed={mask} title={ui("在画面上编辑蒙版")} onClick={()=>{choose('select');mode(!mask)}}><Scan/>{ui("编辑蒙版")}</button>}
    {isShape(tool)&&<>
      <button className="ct-sep" data-mode="shape" aria-pressed={!mask} onClick={()=>mode(false)}>{ui("形状")}</button>
      <button data-mode="mask" disabled={!canMask} aria-pressed={mask} onClick={()=>mode(true)}>{ui("蒙版")}</button>
      {!mask&&<>
        <label>{ui("填充")}<input aria-label={ui("填充")} type="color" value={options.fill} onChange={e=>style({...options,fill:e.target.value})}/></label>
        <label>{ui("描边")}<input aria-label={ui("描边")} type="color" value={options.stroke} onChange={e=>style({...options,stroke:e.target.value})}/></label>
        <input title={ui("描边宽度")} type="number" min="0" max="100" value={options.line} onChange={e=>style({...options,line:Math.max(0,Math.min(100,+e.target.value))})}/>
      </>}
    </>}
    <i/>
    <button aria-pressed={api.showControls} title={ui("图层控制框  Ctrl+Shift+H")} onClick={guides}><Scan/></button>
    <button data-curve-toggle aria-pressed={api.curveVisible} title={ui("动画曲线 · 拖动手柄调整缓动")} onClick={api.toggleCurve}><Spline/>{ui("曲线")}</button>
  </div>
}
