import {useEffect,useRef,useState,type PointerEvent} from 'react'
import {clampViewerDragOffset,computeViewerFramePlacement} from '../utils/viewerFrameGeometry'
import {isViewerDragControl,useNativeViewerDrag} from '../hooks/useViewerWindowPresentation'

type Frame={width:number;height:number;video:boolean}
export function useEmbeddedFrame(base:Frame|undefined,side:number,maximized:boolean,fullscreen:boolean,restore:()=>void){
 const [viewport,resize]=useState(()=>({w:innerWidth,h:innerHeight}))
 const [offset,move]=useState({x:0,y:0})
 const pointer=useRef<{id:number;x:number;y:number}|undefined>(undefined)
 const native=useNativeViewerDrag()
 useEffect(()=>{
   if(!base)return
   const changed=()=>resize({w:innerWidth,h:innerHeight})
   window.addEventListener('resize',changed)
   return ()=>window.removeEventListener('resize',changed)
 },[base])
 if(!base)return
 const {w,h}=viewport
 const frame=computeViewerFramePlacement({viewportWidth:w,viewportHeight:h,
   mediaWidth:base.width,mediaHeight:base.height,isVideo:base.video,isAudio:false,
   sidePanelWidth:w>710?side:0,maximized},offset)
 const {left,top,width,height,mainWidth}=frame
 const down=(e:PointerEvent<HTMLElement>)=>{
   if(fullscreen){native.down(e);return}
   if(e.button!==0||isViewerDragControl(e.target))return
   e.currentTarget.setPointerCapture(e.pointerId)
   pointer.current={id:e.pointerId,x:e.clientX-left+Math.round((w-mainWidth)/2),y:e.clientY-top+Math.round((h-height)/2)}
 }
 const drag=(e:PointerEvent<HTMLElement>)=>{
   const start=pointer.current
   if(!start||start.id!==e.pointerId){native.move(e);return}
   if(!(e.buttons&1)){clear(e);return}
   const x=e.clientX-start.x,y=e.clientY-start.y
   if(maximized){if(Math.hypot(x,y)<4)return;restore()}
   move(clampViewerDragOffset({x,y},mainWidth,height,w,h))
 }
 function clear(e:PointerEvent<HTMLElement>){
   native.clear(e)
   if(pointer.current?.id===e.pointerId)pointer.current=undefined
   if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)
 }
 return {style:{left,top,width,height},portrait:frame.isPortrait,drag:{down,move:drag,clear}}
}
