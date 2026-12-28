import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useLayoutEffect,useRef,useState,type PointerEvent as Pointer} from 'react'
import {ChevronDown,Maximize,Minus,Plus} from 'lucide-react'
import {clamp,frame,type Clip,type CutProps,type Key} from './types.ts'
import {getValue,evaluate} from './automation.ts'
import {keyIcon} from './propertyReset'
import {handles,pathTitle,replaceCurve,bounded} from './CurveOps.ts'
import {markKeys,useCurveDrag,useKeys} from './CurveSelection.ts'
import {editKeys,sameKey,withClip,type Point} from './timelineOps.ts'
import './Curve.css'

const colors=['#70bcff','#ff8270','#6ed7ad','#bfa0ff','#efbd61']
type Options={api:CutProps;c:Clip;head:number;resize:(e:Pointer)=>void}
function fmt(n:number){return +n.toFixed(3)}

export default function CurveGraph({api,c,head,resize}:Options){
  const {seq,time,seek,commit,notice,previewDraft}=api
  const svg=useRef<SVGSVGElement>(null)
  const [size,measure]=useState({w:840,h:240})
  const [draft,setDraft]=useState<Clip>()
  const [zoom,scale]=useState(1)
  const [offset,pan]=useState(0)
  const begin=useCurveDrag()
  const {points,path}=useKeys(c)
  const paths=Object.keys(c.keys).filter(p=>typeof getValue(c,p)==='number'&&c.keys[p]?.length)
  const active=path&&paths.includes(path)?path:paths[0]
  const list=c.keys[active]??[]
  const color=colors[paths.indexOf(active)%colors.length]||colors[0]
  const local=clamp(time-c.start,0,c.duration)
  const locked=seq.tracks[c.track].locked
  const chosen=draft??c
  const keys=chosen.keys[active]??[]
  const shown=evaluate(chosen,local)
  const firstX=60,lastX=Math.max(90,size.w-18),top=28,bottom=Math.max(45,size.h-21)
  const span=c.duration/zoom,start=clamp(offset,0,c.duration-span)
  const values=list.map(k=>Number(k.value))
  const max=Math.max(0,...values),min=Math.min(0,...values)
  const margin=Math.max(1,(max-min)*.15)
  const low=min-margin,high=max+margin
  const sx=(lastX-firstX)/span,sy=(bottom-top)/(high-low)
  const x=(sec:number)=>firstX+(sec-start)*sx
  const y=(v:number)=>bottom-(v-low)*sy
  const pt=(k:Key)=>({x:x(k.t),y:y(Number(k.value))})
  const localX=(clientX:number)=>(clientX-svg.current!.getBoundingClientRect().left-firstX)/sx+start
  function zoomTo(n:number,anchor=local){
    const change=clamp(n,1,Math.min(500,Math.max(1,c.duration*seq.fps/2)))
    scale(change);pan(clamp(anchor-(anchor-start)*zoom/change,0,c.duration-c.duration/change))
  }
  useLayoutEffect(()=>{
    if(!svg.current)return
    const observer=new ResizeObserver(([item])=>measure({w:item.contentRect.width,h:item.contentRect.height}))
    observer.observe(svg.current)
    return ()=>observer.disconnect()
  },[!!active])
  function focus(p:string){
    markKeys({id:c.id,path:p,points:[]})
  }
  function scrub(e:Pointer){
    const update=(client:number)=>seek(c.start+clamp(frame(localX(client),seq.fps),0,c.duration))
    update(e.clientX)
    begin(e,ev=>update(ev.clientX),()=>{},()=>{})
  }
  function startHandle(e:Pointer,ix:number,side:0|2){
    e.stopPropagation()
    if(locked||e.button!==0)return
    const a=list[ix],b=list[ix+1]
    const delta=Number(b.value)-Number(a.value)
    if(!delta)return
    markKeys({id:c.id,points:[{path:active,key:a},{path:active,key:b}]})
    const svgY=svg.current!.getBoundingClientRect().top
    let next:Clip|undefined
    const exit=()=>{setDraft(undefined);previewDraft?.(null)}
    begin(e,ev=>{
      const p=handles(a).slice() as ReturnType<typeof handles>
      p[side]=clamp((localX(ev.clientX)-a.t)/(b.t-a.t),0,1)
      p[side+1]=clamp((low+(bottom-(ev.clientY-svgY))/sy-Number(a.value))/delta,0,1)
      next=replaceCurve(c,[{path:active,index:ix}],p)
      setDraft(next);previewDraft?.(withClip(seq,next))
    },()=>{exit();if(next)commit(withClip(seq,next))},exit)
  }
  function startKey(e:Pointer,k:Key,i:number){
    e.stopPropagation()
    if(e.button!==0)return
    const point={path:active,key:k}
    const more=e.shiftKey||e.ctrlKey
    const current=points.some(p=>sameKey(p,point))
    const selection=current?(more?points.filter(p=>!sameKey(p,point)):points):[...(more?points:[]),point]
    markKeys({id:c.id,points:selection,path:active})
    seek(c.start+k.t)
    if(locked||more)return
    let updated:Point[]=[]
    const exit=()=>{setDraft(undefined);previewDraft?.(null)}
    const affected=selection.filter(p=>p.path===active)
    const indices=new Set(affected.map(p=>list.findIndex(n=>sameKey(p,{path:active,key:n}))))
    let min=-Infinity,max=Infinity
    for(const j of indices){
      min=Math.max(min,(j>0&&!indices.has(j-1)?list[j-1].t+1/seq.fps:0)-list[j].t)
      max=Math.min(max,(j+1<list.length&&!indices.has(j+1)?list[j+1].t-1/seq.fps:c.duration)-list[j].t)
    }
    min=Math.min(min,0);max=Math.max(max,0)
    begin(e,ev=>{
      const delta=ev.shiftKey?0:clamp(frame((ev.clientX-e.clientX)/sx,seq.fps),min,max)
      const dv=ev.ctrlKey?0:(e.clientY-ev.clientY)/sy
      updated=affected.map(({path,key})=>({path,key:{...key,t:clamp(key.t+delta,0,c.duration),value:bounded(path,Number(key.value)+dv)}}))
      const next=editKeys(seq,c,affected,updated)
      setDraft(next.clips.find(v=>v.id===c.id));previewDraft?.(next)
    },()=>{
      exit()
      if(updated.length){
        try{
          commit(editKeys(seq,c,affected,updated));markKeys({id:c.id,points:updated})
          const moved=updated[affected.findIndex(p=>p.key===list[i])]
          if(moved)seek(c.start+moved.key.t)
        }
        catch(err){notice(String(err))}
      }
    },exit)
  }
  const marked=points.filter(p=>p.path===active)
  const chosenIndex=clamp(keys.findIndex(k=>k.t>=local-1e-6),0,Math.max(0,keys.length-1))
  const isSelected=(k:Key)=>marked.some(p=>sameKey(p,{path:active,key:k}))
  const timeMarks=Math.max(2,Math.floor((lastX-firstX)/93))
  return <div className="icg-shell" style={{gridTemplateColumns:head+'px minmax(0,1fr)'}}>
    <div className="icg-sidebar">
      <div className="icg-title"><ChevronDown size={12}/><span>{c.name}</span><button aria-label={ui("还原图表缩放")} title={ui("适合所有关键帧")} onClick={()=>zoomTo(1)}><Maximize size={13}/></button>
      <button title={ui("缩小图表")} onClick={()=>zoomTo(zoom/1.6)}><Minus size={12}/></button>
      <button title={ui("放大图表")} onClick={()=>zoomTo(zoom*1.6)}><Plus size={12}/></button></div>
      {paths.map((p,i)=><button className="icg-property" key={p} onClick={()=>focus(p)} aria-pressed={active===p}>
        <b style={{background:colors[i%colors.length]}}/>
        <span title={pathTitle(c,p)}>{pathTitle(c,p)}</span><output>{fmt(Number(getValue(shown,p)))}</output>
      </button>)}
      <i className="ict-width" onPointerDown={resize}/>
    </div>
    {!active?<div className="icg-empty">{ui("请先给数值属性添加关键帧")}</div>:
      <svg ref={svg} data-curve-graph="true" className="icg-view" onPointerDown={scrub} onWheel={e=>{
        if(e.shiftKey)pan(clamp(start+e.deltaY/sx,0,c.duration-span))
        else zoomTo(zoom*(e.deltaY>0 ? .85 : 1.18),localX(e.clientX))
      }}>
        {Array.from({length:5},(_,i)=>low+(high-low)*i/4).map(v=><g key={v}>
          <path d={'M'+firstX+' '+y(v)+'H'+lastX} className="icc-grid"/>
          <text x={firstX-9} y={y(v)+3} textAnchor="end">{fmt(v)}</text>
        </g>)}
        {Array.from({length:timeMarks+1},(_,i)=>start+i*span/timeMarks).map((sec,i)=><g key={i}>
          <path d={'M'+x(sec)+' '+top+'V'+bottom} className="icc-grid"/>
          <text x={x(sec)} y={15} textAnchor={i===0?'start':i===timeMarks?'end':'middle'}>{fmt(c.start+sec)}s</text>
        </g>)}
        <defs><clipPath id="icg-bounds"><rect x={firstX-9} y="18" width={lastX-firstX+18} height={size.h-18}/></clipPath></defs>
        <g clipPath="url(#icg-bounds)">
          {!!keys.length&&<path d={'M'+x(0)+' '+pt(keys[0]).y+'H'+pt(keys[0]).x+' M'+pt(keys.at(-1)!).x+' '+pt(keys.at(-1)!).y+'H'+x(c.duration)} fill="none" stroke={color}/>}
          {keys.slice(0,-1).map((k,i)=>{
            const b=keys[i+1]
            const a1=pt(k),b1=pt(b)
            const p=handles(k),dx=b1.x-a1.x,dy=b1.y-a1.y
            const showHandles=!locked&&!!dy&&(marked.length?isSelected(k)||isSelected(b):chosenIndex===i||chosenIndex===i+1)
            const arm=(n:0|2)=>({x:a1.x+p[n]*dx,y:a1.y+p[n+1]*dy})
            const l=arm(0),r=arm(2)
            return <g key={i}>
              <path d={'M'+a1.x+' '+a1.y+(k.ease==='hold'?'H'+b1.x+'V'+b1.y:'C'+[l.x,l.y,r.x,r.y,b1.x,b1.y].join(' '))} stroke={color} fill="none" strokeWidth={1.7}/>
              {showHandles&&k.ease!=='hold'&&([0,2] as const).map(n=>{
                const grip=arm(n),origin=n?b1:a1
                return <g key={n}>
                  <line className="icc-arm" x1={origin.x} y1={origin.y} x2={grip.x} y2={grip.y}/>
                  <circle className="icc-grip" cx={grip.x} cy={grip.y} r={3.3}/>
                  <circle data-graph-handle={i+'-'+n} className="icc-hit" cx={grip.x} cy={grip.y} r={8} onPointerDown={e=>startHandle(e,i,n)}/>
                </g>
              })}
            </g>
          })}
          {keys.map((k,i)=>{
            const a=pt(k),symbol=keyIcon(keys,i)
            return <g key={i} transform={'translate('+a.x+' '+a.y+')'} data-graph-key={i} className="icg-key" onPointerDown={e=>startKey(e,k,i)}>
              <rect width={15} height={15} x={-7.5} y={-7.5} fill="transparent"/>
              <path data-key-icon={symbol} d={symbol==='hourglass'?'M-5 -5H5L1.5 0L5 5H-5L-1.5 0Z':symbol==='diamond'?'M0 -6L6 0L0 6L-6 0Z':'M-4 -4H4V4H-4Z'} fill={isSelected(k)?'#ffd066':color} stroke="var(--cut-bg)"/>
              <title>{fmt(k.t+c.start)} s · {fmt(Number(k.value))}</title>
            </g>
          })}
          <path className="icg-time" d={'M'+x(time-c.start)+' 0 V'+size.h}/>
        </g>
      </svg>}
  </div>
}
