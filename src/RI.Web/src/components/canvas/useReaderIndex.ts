import {useLayoutEffect, useRef, useState} from 'react'

// Measure the reader, not the outer window. Docking and temporarily opening
// a narrow contents panel are independent choices, so resizing is reversible.
export function useReaderIndex() {
  const spread=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const nav=useRef<HTMLElement>(null)
  const [compact,setCompact]=useState(false)
  const [docked,setDocked]=useState(true)
  const [popup,showPopup]=useState(false)
  useLayoutEffect(()=>{
    const el=spread.current!
    const sync=()=>{
      const narrow=el.clientWidth<880
      setCompact(narrow)
      if(!narrow)showPopup(false)
    }
    sync()
    const observer=new ResizeObserver(sync)
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    if(!popup)return
    const panel=nav.current!
    const focus=panel.querySelector<HTMLElement>('[aria-current="location"]')??
      panel.querySelector<HTMLElement>('[data-toc-jump]')??panel
    focus.focus({preventScroll:true})
    const outside=(event:Event)=>{
      const node=event.target as Node
      if(!panel.contains(node)&&!trigger.current?.contains(node))showPopup(false)
    }
    const key=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.isComposing)return
      event.stopImmediatePropagation()
      event.preventDefault()
      showPopup(false)
      trigger.current?.focus({preventScroll:true})
    }
    window.addEventListener('keydown',key,true)
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside)
    return ()=>{
      window.removeEventListener('keydown',key,true)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside)
    }
  },[popup])
  const visible=compact?popup:docked
  function setVisible(show:boolean){
    if(compact)showPopup(show)
    else setDocked(show)
  }
  function dismiss(restoreFocus=false){
    if(!popup)return
    showPopup(false)
    if(restoreFocus)trigger.current?.focus({preventScroll:true})
  }
  return {spread,nav,trigger,compact,visible,popup,setVisible,dismiss}
}
