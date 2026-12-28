import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {memo,useRef,useState,type PointerEvent as PE} from 'react'
import {BookPlus,PenTool,Pencil,Highlighter,RotateCcw} from 'lucide-react'
import {type Book,type BookPageStroke as Stroke} from '../../utils/notebookBookshelfModel'
import {ribbons} from '../../utils/bookArt'
import {defaults,type Pen} from '../../utils/brushEngine'
import {computeSurfaceViewBoxHeight,createLiveInkSession} from '../../utils/inkSession'
import {setInk,setTip,useInk} from '../../utils/inkStore'
import {listExistingSketchbooks,saveTryPaperToSketchbook} from '../../utils/sketchbookStore'
import '../../styles/ink-island.css'
import '../../styles/sketchbook.css'

export const pens=[['pen','钢笔',PenTool],['pencil','铅笔',Pencil],['marker','荧光笔',Highlighter]] as const
export function Slider({label,value,set,max=100,min=0,unit='%'}:{label:string;value:number;set:(n:number)=>void;max?:number;min?:number;unit?:string}){
  return <label className="ir-ink-slider">{label}<input type="range" aria-label={label} min={min} max={max} value={value} onChange={e=>set(+e.target.value)}/><output>{value}{unit}</output></label>
}

const TryStroke=memo(function TryStroke({stroke,height}:{stroke:Stroke;height:number}){
  return <g fill={stroke.color}>{ribbons(stroke,height).map(({d,opacity},i)=><path key={i} d={d} opacity={opacity}/>)}</g>
})

function TryPaper({tool}:{tool:Pen}){
  useUiLocale()

  const cfg=useInk()
  const [height,resize]=useState(300)
  const [lines,update]=useState<Stroke[]>([])
  const [draft,setDraft]=useState<Stroke|null>(null)
  const [saveOpen,setSaveOpen]=useState(false)
  const [saveMode,setSaveMode]=useState<'existing'|'new'>('existing')
  const [sketchbooks,setSketchbooks]=useState<Book[]>([])
  const [selectedBookId,setSelectedBookId]=useState('')
  const [newTitle,setNewTitle]=useState(ui("试笔速写"))
  const [saving,setSaving]=useState(false)
  const [saveFeedback,setSaveFeedback]=useState<{kind:'ok'|'error';text:string}|null>(null)
  const surfaceSize=useRef({width:550,height:165})
  const active=useRef<{id:number;move:(e:PointerEvent)=>void;finish:()=>void}|null>(null)

  function begin(e:PE<SVGSVGElement>){
    if(active.current||e.button!==0)return
    const surface=e.currentTarget,r=surface.getBoundingClientRect()
    surfaceSize.current={width:Math.max(1,r.width),height:Math.max(1,r.height)}
    resize(computeSurfaceViewBoxHeight(r.width,r.height,300))
    try{surface.setPointerCapture(e.pointerId)}catch{/* synthetic or unsupported pointer */}
    const session=createLiveInkSession(cfg,tool,0,r.width,r.height)
    const move=(m:PointerEvent)=>{
      const res=session.pushEvent(m,r)
      setDraft({...session.stroke,points:[...res.points]})
    }
    active.current={
      id:e.pointerId,
      move,
      finish:()=>{
        const finished=session.finish()
        setDraft(null)
        if(finished.points.length){
          update(prev=>[...prev,finished])
          setSaveFeedback(null)
        }
      }
    }
    move(e.nativeEvent)
  }

  function openSavePanel(){
    if(saveOpen){setSaveOpen(false);return}
    const existing=listExistingSketchbooks()
    setSketchbooks(existing)
    if(existing.length){
      setSaveMode('existing')
      setSelectedBookId(prev=>existing.some(b=>b.id===prev)?prev:existing[0].id)
    }else{
      setSaveMode('new')
      setSelectedBookId('')
    }
    setSaveFeedback(null)
    setSaveOpen(true)
  }

  async function submitSave(){
    if(saving||!lines.length)return
    setSaving(true)
    setSaveFeedback(null)
    try{
      const result=await saveTryPaperToSketchbook({
        strokes:lines,
        sourceWidth:surfaceSize.current.width,
        sourceHeight:surfaceSize.current.height,
        targetBookId:saveMode==='existing'&&selectedBookId?selectedBookId:undefined,
        newBookTitle:saveMode==='new'?newTitle:undefined
      })
      const pageCount=result.book.sketchPages?.length??1
      setSketchbooks(listExistingSketchbooks())
      setSelectedBookId(result.book.id)
      setSaveFeedback({kind:'ok',text:ui("已保存 {} 笔至《{}》第 {} 页（保留可编辑笔迹）", lines.length, result.book.title, pageCount)})
    }catch(err){
      // Never clear TryPaper content when saving fails
      setSaveFeedback({kind:'error',text:ui("保存失败（笔迹已保留）：{}", err instanceof Error?err.message:String(err))})
    }finally{
      setSaving(false)
    }
  }

  return <div className="ir-try">
    <div>
      <strong>{ui("试笔纸")}</strong>
      <span>{lines.length?ui("已保留 {} 笔可编辑笔迹", lines.length):ui("仅在此处预览")}</span>
      <div className="ir-try-actions">
        <button type="button" className="ir-try-save-btn" data-try-save-btn="true" disabled={!lines.length} onClick={openSavePanel}>
          <BookPlus size={13}/>{ui("保存到画册")}
        </button>
        <button type="button" onClick={()=>{update([]);setDraft(null);setSaveFeedback(null);setSaveOpen(false)}}>{ui("清空试笔")}</button>
      </div>
    </div>
    <svg aria-label={ui("试笔区")} viewBox={'0 0 1000 '+height} preserveAspectRatio="none" onPointerDown={begin}
      onPointerMove={e=>{if(active.current?.id===e.pointerId)active.current.move(e.nativeEvent)}}
      onPointerUp={e=>{if(active.current?.id===e.pointerId){active.current.finish();active.current=null}}}
      onLostPointerCapture={e=>{if(active.current?.id===e.pointerId){active.current.finish();active.current=null}}}
      onContextMenu={e=>e.preventDefault()}>
      {lines.map(s=><TryStroke key={s.id} stroke={s} height={height}/>)}
      {draft&&<TryStroke stroke={draft} height={height}/>}
    </svg>
    {saveOpen&&<div className="ir-try-save-sheet" data-try-save-sheet="true">
      <div className="ir-try-save-row">
        {sketchbooks.length>0&&(
          <button type="button" aria-pressed={saveMode==='existing'} onClick={()=>setSaveMode('existing')}>{ui("保存到已有画册")}</button>
        )}
        <button type="button" aria-pressed={saveMode==='new'} onClick={()=>setSaveMode('new')}>{ui("新建画册")}</button>
      </div>
      <div className="ir-try-save-row">
        {saveMode==='existing'&&sketchbooks.length>0?(
          <select aria-label={ui("选择目标画册")} value={selectedBookId} onChange={e=>setSelectedBookId(e.target.value)}>
            {sketchbooks.map(b=><option key={b.id} value={b.id}>{b.title}（{b.sketchPages?.length??1} {ui("页）")}</option>)}
          </select>
        ):(
          <input type="text" aria-label={ui("新画册名称")} placeholder={ui("输入新画册名称")} maxLength={80} value={newTitle} onChange={e=>setNewTitle(e.target.value)}/>
        )}
        <button type="button" className="sk-mini-btn primary" data-try-save-confirm="true" disabled={saving||!lines.length||(saveMode==='new'&&!newTitle.trim())} onClick={()=>void submitSave()}>
          {saving?ui("保存中…"):ui("确认保存")}
        </button>
        <button type="button" className="sk-mini-btn" onClick={()=>setSaveOpen(false)}>{ui("关闭")}</button>
      </div>
      {saveFeedback&&<div className={`ir-try-save-status is-${saveFeedback.kind}`} data-try-save-feedback={saveFeedback.kind}>{saveFeedback.text}</div>}
    </div>}
  </div>
}
export function InkSettings(){
  useUiLocale()

  const cfg=useInk()
  const [tool,choose]=useState<Pen>('pen')
  return <section className="ir-ink-prefs">
    <div className="ir-ink-head"><strong>{ui("画笔与手写")}</strong><button onClick={()=>setInk({...defaults,stars:cfg.stars,recent:cfg.recent,open:cfg.open,mini:cfg.mini,folded:cfg.folded})}><RotateCcw size={13}/>{ui("恢复画笔默认值")}</button></div>
    <div className="ir-ink-tabs">{pens.map(([id,name,Icon])=><button key={id} aria-pressed={id===tool} onClick={()=>choose(id)}><Icon size={15}/>{ui(name)}</button>)}</div>
    <Slider label={ui("笔迹平滑")} value={cfg[tool].smooth} set={smooth=>setTip(tool,{smooth})}/>
    <small>{ui("每支笔单独记忆。越高越稳，快速书写时可适当调低。")}</small>
    <Slider label={ui("压感平滑")} value={cfg.pressure} set={pressure=>setInk({pressure})}/>
    <label className="ir-curve">{ui("压感曲线")}<select value={cfg.curve} onChange={e=>setInk({curve:e.target.value})}>
      <option value="soft">{ui("轻柔")}</option><option value="normal">{ui("标准")}</option><option value="hard">{ui("硬朗")}</option>
    </select></label>
    <div className="ir-ink-toggles">{([['adaptive',ui("速度自适应")],['corners',ui("保护拐角")],['start',ui("落笔防抖")],['end',ui("收笔跟随")],['refine',ui("松笔精修")]] as const).map(([id,label])=>
      <label key={id}><input type="checkbox" checked={cfg[id]} onChange={e=>setInk({[id]:e.target.checked})}/>{label}</label>)}</div>
    <TryPaper tool={tool}/>
  </section>
}
