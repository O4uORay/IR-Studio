import {useState} from 'react'
import {RotateCcw,RotateCw,FlipHorizontal2,FlipVertical2} from 'lucide-react'
import {ASPECT_OPTIONS,ColorSliders} from '../components/canvas/ViewerQuickEditBar'
import {DEFAULT_VIEWER_QUICK_COLOR,type NormalizedCropRect as Rect} from '../utils/prismHandoff'
import type {ViewerQuickCropAspect} from '../hooks/useViewerQuickEdit'
import {blankExtent,validExtent,type Extent} from './marks'
import {grow,type BoardDoc} from './boardModel'
import { tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import {sanitizeCreativeLayers} from '../utils/creativeLayers'

export type CropState={rect:Rect;aspect:ViewerQuickCropAspect}
export const fullCrop=():CropState=>({rect:{x:0,y:0,width:1,height:1},aspect:'free'})
type Bounds={width:number;height:number}
export function canvasChange(doc:BoardDoc,size:Bounds,original:Bounds,w:number,h:number,x:number,y:number,fill?:Partial<Extent>){
 const frame=doc.layers.find(l=>l.kind==='base')?.frame??blankExtent
 const left=Math.round(original.width*frame.left)+x,top=Math.round(original.height*frame.top)+y
 const next:Extent={...frame,...fill,canvas:true,left:left/original.width,top:top/original.height,
   right:(w-left-original.width)/original.width,bottom:(h-top-original.height)/original.height}
 if(!validExtent(next)||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||Math.max(w,h)>32767||w*h>100000000)
    throw Error(ui('画布尺寸超出范围'))
 const layers=grow(doc.layers,next,size.width,size.height)
 // Reject impossible transforms before committing to history or the recovery store.
 sanitizeCreativeLayers(layers)
 return {...doc,layers}
}
export function CanvasSize({size,frame,commit,cancel}:{size:Bounds;frame?:Extent;
  commit:(w:number,h:number,x:number,y:number,fill:Partial<Extent>)=>void;cancel:()=>void}){
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:ui(z)
 const [w,width]=useState(size.width),[h,height]=useState(size.height),[at,anchor]=useState(4)
 const [clear,transparent]=useState(frame?.transparent??!frame),[color,paint]=useState(frame?.color??'#FFFFFF')
 return <form className="cb-size" onSubmit={e=>{
   e.preventDefault()
   commit(w,h,Math.round((w-size.width)*(at%3)/2),Math.round((h-size.height)*Math.floor(at/3)/2),{transparent:clear,color})
 }}>
   <h3>{t('画布大小','Canvas size')}</h3>
   <p>{t('调整边界，保留原图像素。','Change the bounds and keep the original pixels.')}</p>
   <label>{t('宽度','Width')}<input autoFocus required type="number" min="1" max="32767" data-canvas-width value={w||''} onChange={e=>width(+e.target.value)}/> px</label>
   <label>{t('高度','Height')}<input required type="number" min="1" max="32767" data-canvas-height value={h||''} onChange={e=>height(+e.target.value)}/> px</label>
   <p>{t('原画面的位置','Anchor the existing artwork')}</p>
   <div className="cb-anchor-grid">{['↖','↑','↗','←','•','→','↙','↓','↘'].map((a,i)=>
     <button key={i} type="button" aria-pressed={at===i} onClick={()=>anchor(i)}>{a}</button>)}</div>
   <label><input type="checkbox" checked={clear} onChange={e=>transparent(e.target.checked)}/>{t('透明背景','Transparent background')}</label>
   {!clear&&<label>{t('扩展底色','Fill')}<input type="color" value={color} onChange={e=>paint(e.target.value)}/></label>}
   <div className="cb-row"><button type="button" onClick={cancel}>{ui('取消')}</button><button type="submit" data-canvas-apply className="cb-apply">{ui('应用')}</button></div>
 </form>
}
export function CropPanel({crop,size,set,apply,cancel}:{crop:CropState;size:Bounds;set:(c:CropState)=>void;apply:()=>void;cancel:()=>void}){
 const en=useInterfaceLanguage()==='en'
 return <section className="cb-crop-panel">
   <h3>{ui('裁剪')}　{Math.round(size.width*crop.rect.width)} × {Math.round(size.height*crop.rect.height)}</h3>
   <div className="cb-row">{ASPECT_OPTIONS.map(a=><button key={a.key} aria-pressed={crop.aspect===a.key} onClick={()=>{
     if(!a.ratio){set({...crop,aspect:'free'});return}
     const ratio=a.ratio*size.height/size.width
     const width=Math.min(1,ratio)*.9,height=Math.min(1,1/ratio)*.9
     set({aspect:a.key,rect:{x:(1-width)/2,y:(1-height)/2,width,height}})
   }}>{a.label}</button>)}</div>
   <div className="cb-row"><button data-crop-cancel onClick={cancel}>{ui('取消')}</button>
     <button onClick={()=>set(fullCrop())}>{ui('复位')}</button>
     <button className="cb-apply" data-crop-apply onClick={apply}>{ui('完成裁剪')}</button></div>
   <p>{en?'Enter to apply · Esc to cancel':ui('Enter 确认 · Esc 取消')}</p>
 </section>
}
export function ColorPanel({doc,change}:{doc:BoardDoc;change:(next:BoardDoc,group?:string)=>void}){
 const a=doc.adjust??{},color={...DEFAULT_VIEWER_QUICK_COLOR,...a.colorBasic}
 const patch=(p:BoardDoc['adjust'],group?:string)=>change({...doc,adjust:{...a,...p}},group)
 return <div className="cb-color">
   <div className="cb-row">
     <button title={ui('向左旋转 90°')} onClick={()=>patch({angle:((a.angle??0)+3)%4})}><RotateCcw size={16}/></button>
     <button title={ui('向右旋转 90°')} onClick={()=>patch({angle:((a.angle??0)+1)%4})}><RotateCw size={16}/></button>
     <button title={ui('水平翻转')} onClick={()=>patch({flipX:!a.flipX})}><FlipHorizontal2 size={16}/></button>
     <button title={ui('垂直翻转')} onClick={()=>patch({flipY:!a.flipY})}><FlipVertical2 size={16}/></button>
     <button onClick={()=>patch({colorBasic:undefined})}>{ui('复位')}</button>
   </div>
   <ColorSliders color={color} onChangeColor={p=>patch({colorBasic:{...color,...p}},Object.keys(p)[0])}/>
 </div>
}
