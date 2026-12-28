import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react'
import { Check, Copy, RotateCcw, X } from 'lucide-react'
import { invoke } from '../../bridge'
import { tr, useInterfaceLanguage } from '../../utils/uiLanguage.ts'
import { hexToHsl, hslToHex, wheelPoint, type Hsl } from '../../utils/wheelColor.ts'
import './background-color.css'

export function BackgroundColor({color,dark,change}:{
  color:string
  dark:boolean
  change:(color:string)=>void
}) {
  useInterfaceLanguage()
  const [hsl,setHsl] = useState<Hsl>(()=>hexToHsl(color))
  const [draft,setDraft] = useState(color)
  const [message,notify] = useState('')
  const [open,setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const live = useRef(hsl)
  const last = useRef(color)
  const frame = useRef(0)
  const [h,s,l] = hsl
  const hex = hslToHex(hsl)

  useEffect(()=>{
    if (color === last.current) return
    last.current = color
    setHsl(live.current = hexToHsl(color))
    setDraft(color)
  },[color])
  useEffect(()=>()=>cancelAnimationFrame(frame.current),[])
  useEffect(()=>{
    if(!message)return
    const t=window.setTimeout(()=>notify(''),1500)
    return ()=>clearTimeout(t)
  },[message])

  useLayoutEffect(()=>{
    if (!open) return
    const node=panel.current!
    const anchor=trigger.current!
    function place(){
      const r=anchor.getBoundingClientRect()
      const top=r.top>node.offsetHeight+16 ? r.top-node.offsetHeight-8 : r.bottom+8
      node.style.left=Math.max(8,Math.min(r.right-node.offsetWidth,innerWidth-node.offsetWidth-8))+'px'
      node.style.top=Math.max(8,Math.min(top,innerHeight-node.offsetHeight-8))+'px'
    }
    node.showPopover()
    place()
    const toggle=()=>setOpen(node.matches(':popover-open'))
    const escape=(e:globalThis.KeyboardEvent)=>{
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();node.hidePopover();anchor.focus()}
    }
    node.addEventListener('toggle',toggle)
    window.addEventListener('keydown',escape,true)
    window.addEventListener('resize',place)
    window.addEventListener('scroll',place,true)
    return ()=>{
      node.removeEventListener('toggle',toggle)
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('resize',place)
      window.removeEventListener('scroll',place,true)
      if(node.matches(':popover-open'))node.hidePopover()
    }
  },[open])

  function commit(){
    cancelAnimationFrame(frame.current)
    frame.current=0
    const value=hslToHex(live.current)
    if(value!==last.current){last.current=value;change(value)}
  }
  function pick(next:Hsl,drag=false){
    live.current=next
    setHsl(next)
    setDraft(hslToHex(next))
    notify('')
    if(!drag)commit()
    else if(!frame.current)frame.current=requestAnimationFrame(commit)
  }
  function point(e:PointerEvent<HTMLDivElement>){
    const rect=e.currentTarget.getBoundingClientRect()
    pick(wheelPoint(2*(e.clientX-rect.left)/rect.width-1,2*(e.clientY-rect.top)/rect.height-1,live.current),true)
  }
  function key(e:KeyboardEvent<HTMLDivElement>){
    const step=e.shiftKey?10:1
    const dx=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0
    const dy=e.key==='ArrowDown'?-1:e.key==='ArrowUp'?1:0
    if(!dx&&!dy)return
    e.preventDefault()
    e.stopPropagation()
    pick([(h+dx*step/360+1)%1,Math.min(1,Math.max(0,s+dy*step/100)),l])
  }
  async function copy(){
    try{
      if(window.chrome?.webview)await invoke('copyText',{text:hex})
      else await navigator.clipboard.writeText(hex)
      notify(tr('色值已复制'))
    }catch{notify(tr('复制失败'))}
  }
  const invalid=!/^#?[0-9a-f]{6}$/i.test(draft)
  const angle=h*Math.PI*2
  const reset=()=>pick(hexToHsl(dark?'#20232B':'#F5F6F8'))
  return <div className="ir-bg-picker">
    <span>{tr('浅色与深色的设置会分别保存。')}</span>
    <button type="button" ref={trigger} className="ir-bg-trigger" aria-haspopup="dialog" aria-expanded={open}
      aria-label={tr('自定义背景颜色')} onClick={()=>setOpen(!open)}>
      <i style={{background:hex}}/>{hex}
    </button>
    <div popover="auto" role="dialog" aria-label={tr('背景颜色')} className="ir-bg-pop" ref={panel}
      onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
      <header><strong>{tr('背景颜色')}</strong>
        <button type="button" title={tr('恢复默认')} aria-label={tr('恢复默认')} onClick={reset}><RotateCcw size={15}/></button>
        <button type="button" aria-label={tr('关闭')} onClick={()=>{setOpen(false);trigger.current?.focus()}}><X size={16}/></button>
      </header>
      <div className="ir-bg-wheel" tabIndex={0} role="slider" aria-label={tr('色相与饱和度')}
        aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(h*360)}
        aria-valuetext={tr('色相')+' '+Math.round(h*360)+'°, '+tr('饱和度')+' '+Math.round(s*100)+'%'}
        title={tr('方向键调整色相与饱和度')} onKeyDown={key}
        onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);point(e)}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))point(e)}}
        onLostPointerCapture={commit} onPointerUp={commit}>
        <i style={{left:(50+50*s*Math.cos(angle))+'%',top:(50+50*s*Math.sin(angle))+'%',background:hex}}/>
      </div>
      <label className="ir-bg-light"><span>{tr('明度')}</span>
        <input type="range" min="0" max="1000" value={Math.round(l*1000)}
          style={{background:'linear-gradient(to right,black,'+hslToHex([h,s,.5])+',white)'}}
          onChange={e=>pick([h,s,+e.target.value/1000],true)} onPointerUp={commit}/>
        <output>{Math.round(l*100)}%</output>
      </label>
      <div className="ir-bg-code">
        <i style={{background:hex}}/>
        <input className="ir-solid-hex" aria-label={tr('背景色值')} spellCheck={false}
          title={tr('输入六位十六进制色值')} maxLength={7} aria-invalid={invalid} value={draft}
          onChange={e=>{const v=e.target.value;setDraft(v);if(/^#?[0-9a-f]{6}$/i.test(v))pick(hexToHsl('#'+v.replace('#','')))}}
          onFocus={e=>e.target.select()} onBlur={()=>setDraft(hex)}
          onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
        <button type="button" title={tr('复制色值')} aria-label={tr('复制色值')} onClick={copy}>
          {message===tr('色值已复制')?<Check size={15}/>:<Copy size={15}/>}
        </button>
        <span role="status">{message}</span>
      </div>
    </div>
  </div>
}
