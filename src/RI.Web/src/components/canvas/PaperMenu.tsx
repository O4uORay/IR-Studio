import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { clamp } from '../../utils/paperGeometry'

export type MenuAnchor = { x:number; top:number; bottom:number }
export function buttonAnchor(target:HTMLElement):MenuAnchor {
  const box=target.getBoundingClientRect()
  return {x:box.left,top:box.top,bottom:box.bottom}
}

export function PaperMenu({anchor,children,close}:{anchor:MenuAnchor;children:ReactNode;close:()=>void}){
  const menu=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const el=menu.current!
    function position(){
      const {width,height}=el.getBoundingClientRect()
      const right=window.innerWidth-width-8, bottom=window.innerHeight-height-8
      const x=anchor.x+5<=right ? anchor.x+5 : anchor.x-width-5
      const y=anchor.bottom+5<=bottom ? anchor.bottom+5 : anchor.top-height-5
      el.style.left=clamp(x,8,Math.max(8,right))+'px'
      el.style.top=clamp(y,8,Math.max(8,bottom))+'px'
    }
    const dismiss=(e:Event)=>{if(!el.contains(e.target as Node))close()}
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();close()}}
    position()
    const observer=new ResizeObserver(position)
    observer.observe(el)
    window.addEventListener('resize',position)
    // Layout can clamp scrollLeft when changing selection. Dismiss only on user input.
    window.addEventListener('wheel',dismiss,{capture:true,passive:true})
    window.addEventListener('keydown',esc,true)
    return ()=>{
      observer.disconnect()
      window.removeEventListener('resize',position)
      window.removeEventListener('wheel',dismiss,true)
      window.removeEventListener('keydown',esc,true)
    }
  },[anchor,close])
  return createPortal(<div className="cs-nb-workspace nb-popup-layer">
    <div ref={menu} className="nb-tools-popup" onContextMenu={e=>e.preventDefault()}>{children}</div>
  </div>,document.body)
}
