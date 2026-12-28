import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useEffect,useState,type ReactNode} from 'react'
import {PanelLeft,PanelRight,Maximize,Minimize} from 'lucide-react'
import {safeGetJson,safeSetJson} from '../../utils/safeStorage'
export function ArtViewport({left,right,children,header}:{left:ReactNode;right:ReactNode;children:ReactNode;header:ReactNode}){
  useUiLocale()

 const [panes,set]=useState(()=>safeGetJson('artPanels',{left:true,right:true,l:188,r:284}))
 const [focus,hide]=useState(false),[wide,resize]=useState(window.innerWidth)
 useEffect(()=>{safeSetJson('artPanels',panes)},[panes])
 useEffect(()=>{
  const listener=()=>resize(window.innerWidth)
  const keys=(e:KeyboardEvent)=>{
   if(e.key!=='Tab'||e.altKey||e.ctrlKey||e.shiftKey||e.repeat||(e.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')||document.querySelector('.bk-shade'))return
   e.preventDefault();e.stopImmediatePropagation();hide(a=>!a)
  }
  window.addEventListener('keydown',keys,true);window.addEventListener('resize',listener)
  return ()=>{window.removeEventListener('keydown',keys,true);window.removeEventListener('resize',listener)}
 },[])
 const narrow=wide<panes.l+panes.r+375
 const showR=!focus&&panes.right
 const showL=!focus&&panes.left&&(!narrow||!showR)
 function grip(side:'l'|'r'){
  return <i className={'art-grip '+side} onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e=>{
   if(!e.currentTarget.hasPointerCapture(e.pointerId))return
   const v=side==='l'?Math.max(155,Math.min(310,e.clientX)):Math.max(250,Math.min(425,wide-e.clientX))
   set(a=>({...a,[side]:v}))
  }}/>
 }
 return <section className="sk-stage art-stage" data-sketchbook-view>
 <header className="art-top">
 <button title={ui("画页面板")} aria-pressed={showL} onClick={()=>{hide(false);set({...panes,left:!showL,right:narrow?false:panes.right})}}><PanelLeft/></button>
 {header}
 <button title={ui("沉浸绘制 (Tab)")} aria-pressed={focus} onClick={()=>hide(!focus)}>{focus?<Minimize/>:<Maximize/>}</button>
 <button title={ui("绘画面板")} aria-pressed={showR} onClick={()=>{hide(false);set({...panes,right:!showR})}}><PanelRight/></button>
 </header>
 <div className="art-body">
 {showL&&<aside style={{width:panes.l}} className="art-pages">{left}{grip('l')}</aside>}
 {children}
 <aside style={{width:panes.r,display:showR?'flex':'none'}} className="art-right">{grip('r')}{right}</aside>
 </div></section>
}
