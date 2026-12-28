import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useEffect,useRef,useState,type PointerEvent } from 'react'
import { Brush,Eraser,Undo2,Redo2,Check,X } from 'lucide-react'
import { defaults } from '../../../utils/brushEngine'
import { createLiveInkSession,computeSurfaceViewBoxHeight,type LiveInkSession } from '../../../utils/inkSession'
import { paint,type Stroke } from '../../../utils/artRenderer'

export type Painting={source:HTMLImageElement;strokes:Stroke[];baseKey:string;id:string}
export default function PaintSession({session,close,apply}:{session:Painting;close:()=>void;apply:(png:string,strokes:Stroke[])=>Promise<void>}){
  const {source}=session
  const canvas=useRef<HTMLCanvasElement>(null),dlg=useRef<HTMLDialogElement>(null)
  const [pen,setPen]=useState<'pen'|'erase'>('pen')
  const [color,setColor]=useState('#f77d67'),[size,setSize]=useState(14)
  const [lines,change]=useState(session.strokes),[future,redo]=useState<Stroke[]>([])
  const [busy,lock]=useState(false),[error,fail]=useState('')
  const w=source.naturalWidth,h=source.naturalHeight,vb=computeSurfaceViewBoxHeight(w,h)
  const live=useRef<{id:number;input:LiveInkSession;cut:boolean}|null>(null)
  const throttle=useRef(0)
  const buffer=useRef<HTMLCanvasElement|null>(null)
  const ratio=Math.min(1,1800/Math.max(w,h)),pw=Math.round(w*ratio)||1,ph=Math.round(h*ratio)||1
  function fill(dest:HTMLCanvasElement,items:Stroke[]){
    const g=dest.getContext('2d')!
    g.clearRect(0,0,dest.width,dest.height)
    g.drawImage(source,0,0,dest.width,dest.height)
    for(const s of items)paint(g,s,{},vb,dest.width,dest.height,w,h)
  }
  function preview(stroke?:Stroke) {
    const c=canvas.current,base=buffer.current;if(!c||!base)return
    const g=c.getContext('2d')!
    g.clearRect(0,0,pw,ph);g.drawImage(base,0,0)
    if(stroke)paint(g,stroke,{},vb,pw,ph,w,h)
  }
  useEffect(()=>{
    const d=dlg.current!;d.showModal()
    const base=document.createElement('canvas');base.width=pw;base.height=ph;buffer.current=base
    return ()=>{d.close();cancelAnimationFrame(throttle.current);base.width=base.height=0;buffer.current=null}
  },[])
  useEffect(()=>{fill(buffer.current!,lines);preview()},[lines])
  function down(e:PointerEvent<HTMLCanvasElement>){
    if(busy||live.current||e.button!==0)return
    e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)
    const input=createLiveInkSession({...defaults,pen:{...defaults.pen,size,color}},'pen',0,w,h)
    live.current={id:e.pointerId,input,cut:pen==='erase'||e.buttons===32};move(e)
  }
  function move(e:PointerEvent<HTMLCanvasElement>){
    const current=live.current
    if(!current||current.id!==e.pointerId)return
    const points=current.input.pushEvent(e.nativeEvent,e.currentTarget.getBoundingClientRect()).points
    cancelAnimationFrame(throttle.current)
    throttle.current=requestAnimationFrame(()=>preview({...current.input.stroke,points,cut:current.cut,segmentCut:true}))
  }
  function finish(e:PointerEvent<HTMLCanvasElement>,cancel=false){
    const g=live.current
    if(!g||g.id!==e.pointerId)return
    cancelAnimationFrame(throttle.current);live.current=null
    if(cancel){preview();return}
    const completed={...g.input.finish(),cut:g.cut,segmentCut:true as const}
    if(completed.points.length){change([...lines,completed]);redo([])}
  }
  function step(forward=false){
    if(busy||live.current)return
    if(forward&&future.length){change([...lines,future[0]]);redo(future.slice(1))}
    else if(!forward&&lines.length){redo([lines.at(-1)!,...future]);change(lines.slice(0,-1))}
  }
  async function submit(){
    if(busy||live.current)return
    lock(true)
    const full=document.createElement('canvas')
    try{
      full.width=w;full.height=h;fill(full,lines)
      await apply(full.toDataURL('image/png'),lines)
    }catch(e){fail((e as Error).message);lock(false)}
    finally{full.width=full.height=0}
  }
  return <dialog className="ir-repair" data-return-paint ref={dlg} onCancel={e=>{e.preventDefault();if(!busy)close()}}
    onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>{
      e.stopPropagation()
      if(e.isDefaultPrevented()||e.nativeEvent.isComposing||(e.target as HTMLElement).closest('input'))return
      const key=e.key.toLowerCase()
      if(e.ctrlKey&&(key==='z'||key==='y')){e.preventDefault();step(e.shiftKey||key==='y')}
      else if(key==='e')setPen('erase')
      else if(key==='b')setPen('pen')
    }}>
    <header><strong>{ui("画册 · 修绘")}</strong>
      <button title={ui("画笔 B")} aria-pressed={pen==='pen'} onClick={()=>setPen('pen')}><Brush/>{ui("画笔")}</button>
      <button title={ui("橡皮 E")} aria-pressed={pen==='erase'} onClick={()=>setPen('erase')}><Eraser/>{ui("橡皮")}</button>
      <input type="color" value={color} aria-label={ui("颜色")} onChange={e=>setColor(e.target.value)}/>
      <label>{ui("直径")} <input type="range" min={1} max={120} value={size} onChange={e=>setSize(+e.target.value)}/>{size}</label>
      <button title={ui("撤销")} disabled={!lines.length||busy} onClick={()=>step()}><Undo2/></button>
      <button title={ui("重做")} disabled={!future.length||busy} onClick={()=>step(true)}><Redo2/></button>
      <i/>
      <button disabled={busy} onClick={close}><X/>{ui("取消")}</button>
      <button disabled={busy} className="ie-primary" data-paint-apply onClick={submit}><Check/>{ui("应用并返回")}</button>
    </header>
    <section><canvas ref={canvas} width={pw} height={ph} onPointerDown={down} onPointerMove={move}
      onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)} onPointerUp={e=>finish(e)}/></section>
    <footer>{error||(ui("修绘 ")+w+' × '+h+'　·　'+lines.length+ui(" 笔　·　应用后可再次修绘，原图层将保留"))}</footer>
  </dialog>
}
