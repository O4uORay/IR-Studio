import { tr as ui, useInterfaceLanguage as useUiLocale } from '../utils/uiLanguage.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, ScanSearch, ArrowLeftRight } from 'lucide-react'
import type { Asset } from '../types'
import { invoke } from '../bridge'
import { createBackdropDismissal } from '../utils/backdropDismissal'
import './dedupe.css'

type Photo = { id:number; path:string; name:string; width:number; height:number; bytes:number; ai:string; thumb:string; preview:string }
type Pair = { keep:Photo; copy:Photo; score:number }
type Summary = { revision:number; count:number; groups:number; stats:{ failed:number; cached:number; originals:number } }
type Props = {
  seed:number; excluded:Set<number>; close:()=>void; assets:Map<string,Asset>
  suspended:boolean; menuOpen:boolean; dismissMenu:()=>void
  preview:(asset:Asset)=>void; menu:(x:number,y:number,asset:Asset)=>void
  toast:{message:string;undo?:()=>void}|null
}
const size = (bytes:number) => bytes < 1048576 ? (bytes/1024).toFixed(1)+' KB' : (bytes/1048576).toFixed(2)+' MB'
const compressed = (p:Pair) => /\.jpe?g$/i.test(p.copy.name) &&
  p.copy.width*p.copy.height < p.keep.width*p.keep.height && p.copy.bytes < p.keep.bytes
const safe = (p:Pair) => p.score>=96 && !!p.keep.width && !!p.copy.width &&
  (p.copy.ai==='未发现' || (p.copy.ai==='待确认' && compressed(p) && p.keep.ai==='ComfyUI'))

function PhotoView({photo:p, hd=false}:{photo:Photo; hd?:boolean}) {
  useUiLocale()

  return <figure title={p.path} data-dd-asset={p.id} tabIndex={0}>
    <img src={hd?p.preview:p.thumb} alt={p.name} loading={hd?'eager':'lazy'} decoding="async"/>
    <figcaption><strong>{p.name}</strong>
      {p.width && p.height ? p.width+' × '+p.height : ui("尺寸待确认")} · {size(p.bytes)} · {p.name.split('.').pop()?.toUpperCase()}<br/>{p.ai==='ComfyUI'?ui("ComfyUI 生成参数"):p.ai==='AI'?ui("AI 生成参数"):ui("AI 参数 · ")+p.ai}
    </figcaption>
  </figure>
}

export function Dedupe({seed,excluded,close,assets,suspended,menuOpen,dismissMenu,preview,menu,toast}:Props) {
  useUiLocale()

  const ref=useRef<HTMLDialogElement>(null)
  const [threshold,setThreshold]=useState(seed?78:94)
  const [request,setRequest]=useState({threshold})
  const [progress,setProgress]=useState({done:0,total:0})
  const [summary,setSummary]=useState<Summary>()
  const [error,setError]=useState('')
  const [page,setPage]=useState(0)
  const [rows,setRows]=useState<Pair[]>([])
  const [picked,setPicked]=useState(new Map<number,Pair>())
  const [detail,setDetail]=useState<Pair>()
  const [review,setReview]=useState(false)
  const [confirmed,setConfirmed]=useState(false)
  const [flip,setFlip]=useState(0)
  const [ask,setAsk]=useState(false)
  const resolve=(p:Photo)=>{
    const item=assets.get(p.path)
    return item&&item.id===p.id&&!item.hidden&&!excluded.has(p.id)?item:undefined
  }
  const available=(p:Pair)=>!!resolve(p.keep)&&!!resolve(p.copy)
  function photoAt(target:EventTarget){
    const id=Number((target as Element).closest('figure[data-dd-asset]')?.getAttribute('data-dd-asset'))
    if(!id)return
    const p=rows.flatMap(a=>[a.keep,a.copy]).find(a=>a.id===id)
    if(p)return resolve(p)
  }
  const dismiss=()=>{ if(menuOpen)dismissMenu()
    else if(ask) setAsk(false)
    else if(detail) setDetail(undefined)
    else if(review) setReview(false)
    else if(picked.size) setAsk(true)
    else close() }
  const backdrop=useMemo(()=>createBackdropDismissal(dismiss),[ask,detail,review,picked,close,menuOpen,dismissMenu])
  useEffect(()=>{
    const dialog=ref.current!
    if(!suspended)dialog.showModal()
    return ()=>{if(dialog.open)dialog.close()}
  },[suspended])
  useEffect(()=>{
    let alive=true
    setPicked(new Map()); setDetail(undefined); setReview(false); setAsk(false); setConfirmed(false)
    setRows([]); setPage(0); setSummary(undefined); setError(''); setProgress({done:0,total:0})
    const poll=window.setInterval(()=>void invoke<typeof progress>('dedupeProgress').then(p=>{if(alive)setProgress(p)}).catch(()=>{}),250)
    void invoke<Summary>('dedupeRun',{seed,threshold:request.threshold,excluded:[...excluded]})
      .then(data=>{if(alive)setSummary(data)}).catch(e=>{if(alive)setError(String(e))})
      .finally(()=>clearInterval(poll))
    return ()=>{alive=false;clearInterval(poll);void invoke('dedupeCancel').catch(()=>{})}
  },[seed,request])
  useEffect(()=>{
    if(!summary)return
    let alive=true
    void invoke<Pair[]>('dedupePage',{revision:summary.revision,offset:page*12})
      .then(data=>{if(alive)setRows(data)}).catch(e=>{if(alive)setError(String(e))})
    return ()=>{alive=false}
  },[summary,page])
  // Drop missing IDs immediately, including checked pairs on previous pages.
  // Prune the native result cache rather than rescanning thousands of originals.
  const pruning=useRef(false)
  useEffect(()=>{
    if(!summary||pruning.current)return
    const all=[...rows,...picked.values(),...(detail?[detail]:[])]
    const ids=[...new Set(all.flatMap(p=>[p.keep,p.copy]).filter(p=>!resolve(p)).map(p=>p.id))]
    if(!ids.length)return
    if(detail&&!available(detail))setDetail(undefined)
    setPicked(prev=>new Map([...prev].filter(([,p])=>available(p))))
    setRows(prev=>prev.filter(available));setConfirmed(false)
    pruning.current=true
    void invoke<Summary>('dedupePrune',{revision:summary.revision,ids}).then(data=>{
      setSummary(prev=>prev?.revision===summary.revision?data:prev)
      setPage(n=>Math.min(n,Math.max(0,Math.ceil(data.count/12)-1)))
    }).catch(e=>setError(String(e))).finally(()=>{pruning.current=false})
  },[assets,excluded,rows,summary,detail,picked])
  const groups=useMemo(()=>rows.filter(available).reduce((groups,p)=>{
    const group=groups.get(p.keep.id)
    if(group) group.push(p)
    else groups.set(p.keep.id,[p])
    return groups
  },new Map<number,Pair[]>()),[rows,assets,excluded])
  function select(list:Pair[],value:boolean){
    const next=new Map(picked)
    for(const pair of list) if(value) next.set(pair.copy.id,pair); else next.delete(pair.copy.id)
    setPicked(next);setConfirmed(false)
  }
  const pages=Math.max(1,Math.ceil((summary?.count??0)/12))
  const chosen=[...picked.values()].filter(available)
  const list=!review?'':chosen.map(p=>[p.score+'%',p.keep.path,p.copy.path,p.copy.ai].join('\t')).join('\n')
  return createPortal(<dialog ref={ref} className="ir-dedupe" aria-label={ui("图片相似度")} {...backdrop}
    onCancel={e=>{e.preventDefault();dismiss()}}
    onKeyDown={e=>{
      e.stopPropagation()
      const asset=photoAt(e.target)
      if(!asset)return
      if(e.key==='Enter'){e.preventDefault();preview(asset)}
      if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
        e.preventDefault();const rect=(e.target as Element).getBoundingClientRect()
        menu(rect.left+18,rect.top+14,asset)
      }
    }}
    onContextMenu={e=>{
      const item=photoAt(e.target)
      if(item){e.preventDefault();e.stopPropagation();menu(e.clientX,e.clientY,item)}
    }}
    onDoubleClick={e=>{const item=photoAt(e.target);if(item){e.preventDefault();preview(item)}}}>
    <section>
      <header><ScanSearch size={19}/><h2>{detail?ui("高清对比"):review?ui("整理清单"):seed?ui("查找相似图片"):ui("智能去重")}</h2>
        { (detail||review) && <button onClick={dismiss}>{ui("返回结果")}</button>}
        <button aria-label={ui("关闭")} onClick={dismiss}><X size={16}/></button>
      </header>
      {ask ? <main><p>{ui("关闭将放弃本次勾选。原文件不受影响。")}</p>
        <button onClick={()=>setAsk(false)}>{ui("继续查看")}</button> <button onClick={close}>{ui("放弃并关闭")}</button></main>
      : detail && available(detail) ? <>
        <nav>{ui("相似度")} {detail.score}% <button onClick={()=>setFlip((flip+1)%3)}><ArrowLeftRight size={14}/>{[ui("并排"),ui("仅左图"),ui("仅右图")][flip]}</button></nav>
        <main className="dd-hd">{flip!==2&&<PhotoView photo={detail.keep} hd/>}{flip!==1&&<PhotoView photo={detail.copy} hd/>}</main></>
      : review ? <main><h3>{chosen.length} {ui("个候选副本 ·")} {size(chosen.reduce((n,p)=>n+p.copy.bytes,0))}</h3>
        <p>{ui("依次列出相似度、建议保留路径、副本路径和 AI 状态。仅生成文本清单，不会移动或删除文件。")}</p>
        <textarea readOnly value={confirmed?ui("相似度\t建议保留\t候选副本\tAI 状态\n")+list:list} aria-label={ui("候选清单")} onFocus={e=>e.target.select()}/>
        <button className="dd-primary" onClick={()=>setConfirmed(true)}>{confirmed?ui("已确认 · 可选中文本复制"):ui("确认生成清单")}</button></main>
      : <>
        <nav><label>{ui("最低相似度")} {threshold}% <input type="range" min={seed?55:85} max="100" value={threshold} onChange={e=>setThreshold(+e.target.value)}/></label>
          {picked.size>0&&<span>{ui("清空勾选后可重新扫描")}</span>}
          <button className="dd-primary" disabled={!!picked.size||(!summary&&!error)} onClick={()=>setRequest({threshold})}>{threshold===request.threshold?ui("重新扫描"):ui("应用阈值")}</button>
          {summary&&<span>{seed?'':summary.groups+ui(" 组 · ")}{summary.count} {ui("张 · 已应用")} {request.threshold}%{summary.stats.failed?ui(" · 跳过 ")+summary.stats.failed+ui(" 张"):''}</span>}
        </nav>
        <main key={page}>
          {error?<p role="alert">{error}</p>:!summary?<p>{ui("正在")}{progress.done===progress.total?ui("核对索引与匹配图片"):ui("建立索引 ")+progress.done+' / '+progress.total}… <button onClick={close}>{ui("取消")}</button></p>
            :!summary.count?<p>{ui("没有达到当前阈值的图片，可尝试降低相似度。")}</p>:null}
          {[...groups].map(([id,pairs])=><article key={id}>
            <div className="dd-row"><b>{seed?ui("参考图片"):ui("建议保留 · ")+pairs[0].keep.name}</b><span>{pairs.at(-1)!.score}%{pairs[0].score!==pairs.at(-1)!.score?' – '+pairs[0].score+'%':''}</span>
              {!seed&&<button disabled={!pairs.some(safe)} onClick={()=>select(pairs.filter(safe),true)}>{ui("勾选本组本页可信副本")}</button>}</div>
            <div className="dd-grid"><div className="dd-keep"><PhotoView photo={pairs[0].keep}/></div>
            {pairs.map(p=><div key={p.copy.id}><PhotoView photo={p.copy}/>
              <div className="dd-row">{!seed&&<label><input type="checkbox" checked={picked.has(p.copy.id)} onChange={e=>select([p],e.target.checked)}/>{safe(p)?ui("可清理副本"):ui("需复核")}</label>}
                <button onClick={()=>{setFlip(0);setDetail(p)}}>{p.score}{ui("% 对比")}</button></div></div>)}</div>
          </article>)}
        </main>
        <footer>{!seed&&<><button disabled={!rows.some(safe)} onClick={()=>select(rows.filter(p=>available(p)&&safe(p)),true)}>{ui("勾选本页可信副本")}</button>
          <button disabled={!picked.size} onClick={()=>select(chosen,false)}>{ui("清空")}</button>
          <button className="dd-primary" disabled={!picked.size} onClick={()=>setReview(true)}>{ui("复核清单 ·")} {picked.size}</button></>}
          <span/><button disabled={!page} onClick={()=>{setRows([]);setPage(page-1)}}>{ui("上一页")}</button>{page+1} / {pages}
          <button disabled={page+1>=pages} onClick={()=>{setRows([]);setPage(page+1)}}>{ui("下一页")}</button></footer>
      </>}
    </section>
    {toast&&<div className="dd-feedback" role="status">{toast.message}{toast.undo&&<button onClick={toast.undo}>{ui("撤销")}</button>}</div>}
  </dialog>,document.body)
}
