import { tr as ui } from '../../../utils/uiLanguage.ts'
import { useEffect,useRef,useState,type PointerEvent } from 'react'
import { ArrowLeftRight, BookmarkPlus, Check, ChevronLeft, ChevronRight, RotateCcw, Spline, X } from 'lucide-react'
import { useInterfaceLanguage } from '../../../utils/uiLanguage.ts'
import { clamp,type CutProps } from './types.ts'
import { type Curve } from './automation.ts'
import { handles,linear,smooth,segments,curveSelection,applyCurveSelection,parseCurve,pathTitle } from './CurveOps.ts'
import { markKeys,useCurveDrag,useKeys,useGroups } from './CurveSelection.ts'
import {curved} from './propertyReset'
import './Curve.css'

type Preset={name:string;value:Curve}
const presets:Preset[]=[
  {name:'Linear',value:linear},{name:'Ease in',value:[.42,0,1,1]},{name:'Ease out',value:[0,0,.58,1]},
  {name:'Smooth',value:smooth},{name:'Sine',value:[.37,0,.63,1]},{name:'Sharp',value:[.7,0,.3,1]},
  {name:'Quick',value:[.1,.65,.19,1]},{name:'Slow',value:[.8,0,.9,.35]},{name:'Step',value:[.85,0,.15,1]}
]
const savedKey='ir.cut.curves.v1'
function load():Preset[]{
  try{
    const list=JSON.parse(localStorage.getItem(savedKey)??'[]')
    return list.filter((p:Preset)=>typeof p?.name==='string'&&p.value?.length===4&&p.value.every(v=>v>=0&&v<=1))
  }catch{return []}
}
function path(p:Curve){
  return 'M0 100 C'+p[0]*100+' '+(100-p[1]*100)+' '+p[2]*100+' '+(100-p[3]*100)+' 100 0'
}

export default function CurvePanel(api:CutProps){
  const {seq,selected,time,commit,notice}=api
  const clip=seq.clips.find(c=>c.id===selected[0])
  const {points,path:preferred}=useKeys(clip)
  const groups=useGroups(seq.clips,clip?.id)
  const selection=curveSelection(seq,groups)
  const [saved,setSaved]=useState(load)
  const [draft,setDraft]=useState<Curve>()
  const [custom,setCustom]=useState<Curve>()
  const [manual,write]=useState<string>()
  const svg=useRef<SVGSVGElement>(null)
  const begin=useCurveDrag()
  const en=useInterfaceLanguage()==='en'
  // Only navigation may use the playhead as a fallback. Loading a new
  // selection never replaces an adjusted curve or changes the sequence.
  const base=clip?segments(clip,points,preferred??'',time-clip.start)[0]:undefined
  const list=clip?.keys[base?.path??'']??[]
  const source=base?list[base.index]:undefined
  const input=manual===undefined?undefined:parseCurve(manual)
  const invalid=manual!==undefined&&!input
  const curve=draft??input??custom??(source&&curved(source)&&selection.status==='ready'?handles(source):smooth)
  const locked=selection.status==='locked'||!!clip&&seq.tracks[clip.track].locked
  const editable=!invalid&&!locked&&!draft&&selection.status==='ready'
  const [applied,confirm]=useState(false)
  useEffect(()=>{
    if(!applied)return
    const timer=window.setTimeout(()=>confirm(false),1200)
    return ()=>window.clearTimeout(timer)
  },[applied])
  const targetId=selection.status==='ready'?JSON.stringify([...selection.targets]):''
  useEffect(()=>confirm(false),[targetId])
  function update(c:Curve){
    write(undefined);setCustom(c);confirm(false)
  }
  function apply(){
    if(!editable)return
    const next=applyCurveSelection(seq,selection,curve)
    if(next!==seq)commit(next)
    update(curve)
    confirm(true)
  }
  function start(e:PointerEvent<SVGCircleElement>,i:0|2){
    if(!svg.current)return
    const matrix=svg.current.getScreenCTM()?.inverse()
    if(!matrix)return
    let next:Curve|undefined
    const exit=()=>setDraft(undefined)
    begin(e,ev=>{
      const point=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(matrix)
      const p:Curve=[...curve]
      p[i]=clamp(point.x/100,0,1)
      p[i+1]=clamp(1-point.y/100,0,1)
      next=p;setDraft(p);confirm(false)
    },()=>{exit();if(next)update(next)},exit)
  }
  function selectSegment(dir:number){
    if(!base||!clip||!list[base.index+dir+1]||!list[base.index+dir])return
    const index=base.index+dir
    markKeys({id:clip.id,points:list.slice(index,index+2).map(key=>({key,path:base.path}))})
    api.seek(clip.start+list[index].t)
  }
  function persist(next:Preset[]){
    try{localStorage.setItem(savedKey,JSON.stringify(next));setSaved(next)}
    catch{notice(en?'Could not save preset':'未能保存预设')}
  }
  const title=locked?(en?'Track locked':'轨道已锁定'):
    invalid?(en?'Enter four values from 0 to 1':'请输入 4 个 0–1 的数'):
    selection.status==='unsupported'?(en?'Unsupported property':'此属性不支持缓动'):
    selection.status==='incomplete'?(en?'Select adjacent keys':'请选择同属性相邻关键帧'):
    selection.status==='ready'&&base&&clip?(selection.count>1?
      (en?selection.count+' selected segments':ui("已选 ")+selection.count+ui(" 个区间")):pathTitle(clip,base.path)):
    en?'Select two keyframes':'选择两个关键帧'
  const action=applied&&editable?(en?'Applied':'已应用'):(en?'Apply to keyframes':'应用至关键帧')
  const params=curve.map(v=>+v.toFixed(3)).join(', ')
  return <aside className="cut-curves" aria-label={en?'Animation curves':'动画曲线'}>
    <div className="icc-title"><Spline size={14}/>{en?'Curves':'动画曲线'}<i/>
      <button title={en?'Hide':'收起曲线'} onClick={()=>api.toggleCurve?.()}><X size={13}/></button></div>
    <div className="icc-scroll">
      <div className="icc-target">
        <button disabled={!base?.index} title={ui("上一区间")} onClick={()=>selectSegment(-1)}><ChevronLeft size={13}/></button>
        <span title={title}>{title}</span>
        <button disabled={!base||!list[base.index+2]} title={ui("下一区间")} onClick={()=>selectSegment(1)}><ChevronRight size={13}/></button>
      </div>
      <svg ref={svg} viewBox="-9 -9 118 118" className="icc-canvas" aria-label={ui("拖动橙色手柄调整曲线")}>
        {[0,25,50,75,100].map(n=><path key={n} className="icc-grid" d={'M'+n+' 0v100 M0 '+n+'h100'}/>)}
        <path d="M0 100L100 0" className="icc-line" strokeDasharray="2,3"/>
        <path d={path(curve)} className="icc-plot"/>
        {([0,2] as const).map(i=>{
          const x=curve[i]*100,y=(1-curve[i+1])*100
          return <g key={i}>
            <line className="icc-arm" x1={i?100:0} y1={i?0:100} x2={x} y2={y}/>
            <circle className="icc-anchor" cx={i?100:0} cy={i?0:100} r="1.6"/>
            <circle className="icc-grip" r="2.6" cx={x} cy={y}/>
            <circle data-curve-handle={i?'incoming':'outgoing'} className="icc-hit" r="6.3" cx={x} cy={y} onPointerDown={e=>start(e,i)}>
              <title>{i?ui("缓入手柄"):ui("缓出手柄")}</title>
            </circle>
          </g>
        })}
      </svg>
      <input aria-label={ui("贝塞尔控制点")} className="icc-params" value={manual??params} aria-invalid={invalid}
        onFocus={e=>e.currentTarget.select()} onChange={e=>{write(e.target.value);confirm(false)}}
        onBlur={()=>{if(input)update(input)}}
        onKeyDown={e=>{
          if(e.key==='Enter'&&!e.nativeEvent.isComposing)e.currentTarget.blur()
          else if(e.key==='Escape')write(undefined)
        }}/>
      <div className="icc-actions">
        <button title={ui("翻转曲线")} onClick={()=>update([1-curve[2],1-curve[3],1-curve[0],1-curve[1]])}><ArrowLeftRight size={14}/></button>
        <button title={ui("还原线性")} onClick={()=>update(linear)}><RotateCcw size={14}/></button>
        <i/>
        <button title={ui("保存曲线预设")} disabled={invalid} onClick={()=>{
          if(saved.some(p=>p.value.toString()===curve.toString()))return notice(ui("此曲线已保存"))
          persist([{name:ui("自定义 ")+(saved.length+1),value:curve},...saved])
        }}><BookmarkPlus size={15}/></button>
      </div>
      <button type="button" className="icc-apply" data-curve-apply disabled={!editable}
        title={editable?action:title} onClick={apply}>
        <Check size={14}/><span aria-live="polite">{action}</span>
      </button>
      <div className="icc-presets">
        {[...presets,...saved].map(({name,value},i)=><div key={i}>
          <button className="icc-tile" title={name} aria-pressed={curve.every((n,j)=>Math.abs(n-value[j])<.0001)} onClick={()=>update(value)}>
            <svg viewBox="-5 -5 110 110"><path d={path(value)}/></svg>
            <span>{name}</span>
          </button>
          {i>=presets.length&&<button className="icc-remove" title={ui("删除预设")} onClick={()=>persist(saved.filter((_,j)=>j!==i-presets.length))}><X size={10}/></button>}
        </div>)}
      </div>
    </div>
  </aside>
}
