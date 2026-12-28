import { tr, useInterfaceLanguage } from '../../utils/uiLanguage'
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { curveTable, diagonal, flat, limit, neutral, type Grade, type Histogram, type Point } from '../../utils/imageGrade'

const names=['RGB','红','绿','蓝']
const ink=['var(--text-primary)','#eb5259','#20ab78','#4989f7']
const labels=['输入黑场','中间调','输入白场','输出黑场','输出白场']
type Props={hist:Histogram, grade?:Grade, children?:ReactNode, compact?:boolean, initialTab?:0|1|2, draft:(grade:Grade)=>void,
  commit:()=>void, cancel:()=>void, replace:(grade:Grade)=>void}

function Distribution({hist,channel}:{hist:Histogram,channel:number}){
  const list=channel===0?[1,2,3]:[Math.max(channel,0)]
  const peak=Math.max(1,...list.map(i=>Math.max(...hist[i])))
  return <>{list.map(i=><path key={i} d={'M0 256 '+Array.from(hist[i],(n,x)=>
    'L'+x+' '+(256-246*Math.sqrt(n/peak)).toFixed(2)).join(' ')+' L255 256Z'}
    fill={ink[i]} fillOpacity={channel === 0 ? .38 : .48} />)}</>
}

function Grid(){
  return <path d="M64 0V256M128 0V256M192 0V256M0 64H256M0 128H256M0 192H256"
    stroke="currentColor" opacity=".16" vectorEffect="non-scaling-stroke" fill="none"/>
}

function NumberBox({label,value,min,max,step=1,onValue,commit,cancel}:{
 label:string,value:number,min:number,max:number,step?:number,onValue:(n:number)=>void,commit:()=>void,cancel:()=>void}){
  useInterfaceLanguage()

  const [text,setText]=useState<string>()
  const abort=useRef(false)
  function send(n:number){
    if(Number.isFinite(n))onValue(limit(step===1?Math.round(n):Math.round(n*100)/100,min,max))
  }
  return <input type="number" aria-label={label} title={label+'（'+min+tr(" 至 ")+max+'）'} min={min} max={max} step={step}
    value={text??(step===1?value:value.toFixed(2))}
    onChange={e=>{setText(e.target.value);send(e.target.valueAsNumber)}}
    onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();abort.current=true;e.currentTarget.blur()}
      else if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}
      else if(e.ctrlKey&&['s','z','y'].includes(e.key.toLowerCase()))e.currentTarget.blur()
    }}
    onBlur={()=>{setText(undefined);if(abort.current){abort.current=false;cancel()}else commit()}}/>
}

export function GradePanel({hist,grade=flat,children,compact=false,initialTab,draft,commit,cancel,replace}:Props){
  useInterfaceLanguage()
  const [tab,setTab]=useState<number>(initialTab ?? (compact ? 2 : 0)), [channel,choose]=useState(0), [mode,setMode]=useState(-1)
  const [selected,select]=useState(0), [sample,inspect]=useState<number>()
  const drag=useRef<{pointer:number,index:number,old:number}|null>(null)
  const level=grade.levels[channel], curve=grade.curves[channel], last=curve.length-1
  const index=Math.min(last,selected), point=curve[index]
  const editable=index>0&&index<last
  const color=ink[channel]
  function abort(){
    if(!drag.current)return
    select(drag.current.old);drag.current=null;cancel()
  }
  useEffect(()=>{
    const stop=()=>abort()
    window.addEventListener('blur',stop)
    return ()=>window.removeEventListener('blur',stop)
  })
  function setLevel(i:number,n:number){
    const levels=grade.levels.slice()
    levels[channel]=[...level];levels[channel][i]=n;draft({...grade,levels})
  }
  function setCurve(c:Point[],final=false){
    const curves=grade.curves.slice();curves[channel]=c
    ;(final?replace:draft)({...grade,curves})
  }
  function move(i:number,x:number,y:number){
    const points=curve.slice()
    points[i]=[i===0?0:i===last?255:limit(Math.round(x),curve[i-1][0]+1,curve[i+1][0]-1),limit(Math.round(y))]
    setCurve(points)
  }
  function remove(){
    if(!editable||drag.current)return
    setCurve(curve.filter((_,i)=>i!==index),true);select(index-1)
  }
  function reset(all:boolean){
    const result=structuredClone(grade)
    for(const i of all?[0,1,2,3]:[channel]){
      if(tab===1)result.levels[i]=neutral()
      else result.curves[i]=diagonal()
    }
    select(0);replace(result)
  }
  function coords(e:PointerEvent<SVGSVGElement>):Point{
    const r=e.currentTarget.getBoundingClientRect()
    return [limit(Math.round(255*(e.clientX-r.left)/r.width)),limit(Math.round(255*(r.bottom-e.clientY)/r.height))]
  }
  function start(e:PointerEvent<SVGSVGElement>){
    if(e.button!==0||drag.current||e.currentTarget.closest("fieldset")?.disabled)return
    e.preventDefault();e.currentTarget.focus({preventScroll:true})
    const [x,y]=coords(e)
    let i=curve.findIndex(p=>p[0]===x)
    const hit=(e.target as Element).getAttribute('data-index')
    if(hit!==null)i=Number(hit)
    if(i<0){
      i=curve.findIndex(p=>p[0]>x)
      if(i<1)return
      const next=curve.slice();next.splice(i,0,[x,y]);setCurve(next)
    }
    drag.current={pointer:e.pointerId,index:i,old:index}
    e.currentTarget.setPointerCapture(e.pointerId);select(i)
  }
  const table=curveTable(curve)
  const numeric={commit,cancel}
  return <div className="ie-grade" onKeyDownCapture={e=>{
    if(drag.current&&(e.key==='Escape'||e.ctrlKey)){e.stopPropagation();e.preventDefault();abort()}
  }}>
    {!compact && <>
      <div className="ig-line"><strong>{tr('直方图')}</strong>
        <select aria-label={tr('直方图通道')} value={mode} onChange={e=>setMode(+e.target.value)}>
          <option value="-1">{tr('亮度')}</option>{names.map((n,i)=><option key={n} value={i}>{i?tr(n):tr("RGB 叠加")}</option>)}
        </select>
      </div>
      <svg className="ig-hist" viewBox="0 0 256 256" preserveAspectRatio="none" role="img" aria-label={tr('调色结果直方图')}
        onPointerMove={e=>inspect(coords(e)[0])} onPointerLeave={()=>inspect(undefined)}>
        <Grid/><Distribution hist={hist} channel={mode}/>
        {sample!==undefined&&<path d={'M'+sample+' 0V256'} stroke="currentColor"/>}
      </svg>
      <div className="ig-line ig-note" title={tr("预览像素统计，按透明度加权，纵轴按平方根显示。悬停查看等效像素数。")}>
        <span>0</span><span>{sample===undefined?tr('预览统计 · 透明度加权'):sample+tr(" 级 · ")+(mode===0?[1,2,3]:[Math.max(0,mode)]).map(i=>(hist[i][sample]/255).toFixed(1)).join(' / ')}</span><span>255</span>
      </div>
    </>}
    <div className="ig-tabs">
      {(compact ? ([[tr("曲线"), 2], [tr("色阶"), 1]] as const) : ([[tr("基础"), 0], [tr("色阶"), 1], [tr("曲线"), 2]] as const)).map(([n, i]) => (
        <button key={n} type="button" aria-pressed={tab === i} onClick={() => setTab(i)}>{tr(n)}</button>
      ))}
    </div>
    {tab===0?children:<>
      <div className="ig-tabs">{names.map((n,i)=><button key={n} aria-pressed={channel===i} title={tr(n)+tr(" 通道")}
        onClick={()=>{choose(i);setMode(i);select(0)}}>{i>0&&<i style={{background:ink[i]}}/>}{tr(n)}</button>)}</div>
      {tab===1?<div key={channel}>{labels.map((label,i)=>{
        const min=[0,.1,level[0]+1,0,level[3]][i],max=[level[2]-1,10,255,level[4],255][i],step=i === 1 ? .01 : 1
        return <div className="ig-row" key={label}>
          <span>{label}</span>
          <input type="range" aria-label={label+tr("滑块")} title={label+(i===1?' Gamma':'')} min={min} max={max} step={step} value={level[i]}
            onChange={e=>setLevel(i,e.target.valueAsNumber)} onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerUp={commit} onPointerCancel={cancel} onBlur={commit}
            onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();cancel()}}} onKeyUp={commit}/>
          <NumberBox {...numeric} label={label} min={min} max={max} step={step} value={level[i]} onValue={v=>setLevel(i,v)}/>
        </div>
      })}</div>:<>
        <svg className="ig-curve" viewBox="0 0 255 255" tabIndex={0} role="group" aria-label={tr('曲线控制点')}
          onPointerDown={start}
          onPointerMove={e=>{if(drag.current?.pointer===e.pointerId)move(drag.current.index,...coords(e))}}
          onPointerUp={e=>{if(drag.current?.pointer===e.pointerId){drag.current=null;commit()}}}
          onPointerCancel={abort} onLostPointerCapture={abort} onBlur={abort}
          onKeyDown={e=>{
            if(e.ctrlKey||e.altKey||drag.current||e.currentTarget.closest("fieldset")?.disabled)return
            const k=e.key,step=e.shiftKey?10:1
            if(k==='Delete'||k==='Backspace'){e.preventDefault();remove()}
            if(k==='['||k===']')select(limit(index+(k==='['?-1:1),0,last))
            if(k.startsWith('Arrow')){
              e.preventDefault()
              move(index,point[0]+(k==='ArrowLeft'?-step:k==='ArrowRight'?step:0),point[1]+(k==='ArrowDown'?-step:k==='ArrowUp'?step:0))
              commit()
            }
          }}>
          <g opacity=".36"><Distribution hist={hist} channel={channel}/></g><Grid/>
          <path d="M0 255L255 0" stroke="currentColor" opacity=".35" strokeDasharray="4 4"/>
          <polyline fill="none" stroke={color} strokeWidth="2" points={Array.from(table,(y,x)=>x+','+(255-y)).join(' ')}/>
          {curve.map(([x,y],i)=><g key={i} transform={'translate('+x+' '+(255-y)+')'}>
            <circle r={i===index?5:3.7} stroke={color} strokeWidth="1.7" fill={i===index?'var(--accent)':'var(--ie-matte)'}/>
            <circle r="10" data-index={i} fill="transparent"><title>{x+' → '+y}</title></circle>
          </g>)}
        </svg>
        <div className="ig-line ig-pair">
          {tr('输入')}{editable?<NumberBox {...numeric} label={tr('曲线输入')} min={curve[index-1][0]+1} max={curve[index+1][0]-1} value={point[0]} onValue={x=>move(index,x,point[1])}/>:<output>{point[0]}</output>}
          {tr("输出")}<NumberBox {...numeric} label={tr('曲线输出')} min={0} max={255} value={point[1]} onValue={y=>move(index,point[0],y)}/>
          <button title={tr('删除选中点 (Delete)')} aria-label={tr('删除选中点')} disabled={!editable} onClick={remove}><Trash2 size={14}/></button>
        </div>
        <div className="ig-note">{tr('点击添加 · 拖动调整 · 方向键微调 · [ ] 选点')}</div>
      </>}
      <div className="ig-tabs"><button title={tr('重置当前工具的选中通道')} onClick={()=>reset(false)}><RotateCcw size={13}/>{tr('重置通道')}</button>
        <button title={tr('重置当前工具的所有通道')} onClick={()=>reset(true)}>{tr('重置全部')}</button></div>
    </>}
  </div>
}

