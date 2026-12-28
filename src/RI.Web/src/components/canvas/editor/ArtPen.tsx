import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useEffect,useState} from 'react'
import {drawWithLayerMask,type LayerMask} from '../../../utils/penPath'
import PenDesk,{type Action,type Style} from './PenDesk'
import {drawShape} from './PrismSelection'
type Props={width:number;height:number;sourceUrl?:string;onApply:(pngUrl:string)=>Promise<void>;onClose:()=>void}
export default function ArtPen({width,height,sourceUrl,onApply,onClose}:Props){
 const [preview,set]=useState<HTMLCanvasElement>(),[error,fail]=useState('')
 useEffect(()=>{
  let live=true
  async function init(){
   const can=document.createElement('canvas')
   can.width=width;can.height=height
   if(sourceUrl){
    const image=new Image();image.src=sourceUrl
    await image.decode();can.getContext('2d')!.drawImage(image,0,0,width,height)
   }
   if(live)set(can)
  }
  void init().catch(e=>{if(live)fail(e.message)})
  return ()=>{live=false}
 },[width,height,sourceUrl])
 async function apply(action:Action,mask:LayerMask,style:Style){
  if(!preview)return
  const result=action==='extract'?document.createElement('canvas'):drawShape(width,height,mask,style,action==='fill')
  if(action==='extract'){
   result.width=width;result.height=height
   drawWithLayerMask(result.getContext('2d')!,mask,width,height,ctx=>ctx.drawImage(preview,0,0))
  }
  try{await onApply(result.toDataURL('image/png'))}finally{result.width=result.height=0}
 }
 return preview?<PenDesk title={ui("新建透明图层")} close={onClose} art submit={apply} width={width} height={height} preview={preview}/>
  :<div className="pd-loading" data-pen-editor>{error||ui("准备画册…")} <button onClick={onClose}>{ui("返回")}</button></div>
}
