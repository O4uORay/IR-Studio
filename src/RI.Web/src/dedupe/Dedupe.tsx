import {useEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {CheckCheck, ClipboardList, Files, Images, ListChecks, RefreshCw, RotateCcw, ScanSearch, Trash2, X} from 'lucide-react'
import {tr, useInterfaceLanguage} from '../utils/uiLanguage'
import {formatBytes} from '../utils/formatBytes'
import {createBackdropDismissal} from '../utils/backdropDismissal'
import {Compare, GroupRail, Pages} from './Compare'
import {useDedupe, usePage, type DedupeState} from './useDedupe'
import {canShow, pageCount, reviewLimit, type Mode, type Options, type Review} from './reviewModel'
import './dedupe.css'

function ReviewSelection({state,options}:{state:DedupeState;options:Options}){
  const [at,setPage]=useState(0)
  const [list,showList]=useState(false)
  const pages=pageCount(state.ids.length,reviewLimit)
  const page=Math.min(at,pages-1)
  const current=usePage<Review>('dedupeReview',{revision:state.summary!.revision,ids:state.ids,
    offset:page*reviewLimit,limit:reviewLimit})
  const reviewed=current?.value
  const authorized=reviewed?.items.every(p=>canShow(p,options.assets,options.excluded))
  return <section className="dd-review" aria-busy={!current||state.busy}>
    <div className="dd-review-head">
      <h3>{tr('确认将 {} 张图片移至 IR 回收站？',state.ids.length)}</h3>
      <div>{tr('所选文件合计 {}',reviewed?formatBytes(reviewed.bytes):'…')} · {tr('预计释放原文件空间：0 B')}</div>
      <p>{tr('仅从图库移至 IR 回收站，可随时恢复。磁盘上的原文件保留。')}</p>
    </div>
    <div className="dd-review-items">
      {current?.error?<p role="alert">{current.error}</p>:reviewed&&!authorized?
        <p role="alert">{tr('素材或复核清单已变化，请重新扫描。')}</p>:list?
        <textarea readOnly aria-label={tr('候选清单')} onFocus={e=>e.target.select()}
          value={reviewed?.items.map(p=>p.path).join('\n')??''}/>:
        reviewed?.items.map(p=><div key={p.id}>
          <img src={p.thumb} alt="" loading="lazy" decoding="async"/>
          <div><strong>{p.name}</strong><small title={p.path}>{p.path}</small></div>
          {state.picked.get(p.id)?.keep&&<small className="dd-alert">{tr('已勾选建议保留项')}</small>}
          <span>{formatBytes(p.bytes)}</span>
          <button type="button" aria-label={tr('从清单移除')+' '+p.name} disabled={state.busy}
            onClick={()=>state.unpick(p.id)}><X size={15}/></button>
        </div>)}
    </div>
    <footer>
      <button type="button" onClick={()=>showList(!list)} disabled={!authorized||state.busy}><ClipboardList size={15}/>
        {list?tr('返回清单'):tr('本页路径清单')}</button>
      <Pages page={page} count={pages} go={setPage}/>
      <span className="dd-space"/>
      <button type="button" data-dd-dismiss disabled={state.busy} onClick={state.dismiss}>{tr('取消')}</button>
      <button type="button" data-dd-submit className="dd-trash" disabled={state.busy||!authorized||!reviewed?.ticket}
        onClick={()=>reviewed&&state.confirm(reviewed)}><Trash2 size={15}/>{state.busy?tr('正在移到回收站…'):tr('移至 IR 回收站')}</button>
    </footer>
  </section>
}

function Empty({state}:{state:DedupeState}){
  const {summary,error,progress:{done,total}}=state
  const loading=!summary&&!error
  return <div className="dd-empty" role={error?'alert':'status'}>
    <ScanSearch size={34} strokeWidth={1.5}/>
    <strong>{error||(loading?(done<total?tr('建立索引 {} / {}',done,total):tr('核对索引与匹配图片')):
      tr('没有找到可复核的图片'))}</strong>
    {loading?<><progress value={total&&done<total?done:undefined} max={Math.max(total,1)}/>
      <button type="button" data-dd-cancel onClick={state.dismiss}>{tr('取消')}</button></>
      :<small>{state.summary?.ignored?tr('已忽略的组不会再次列出。'):tr('可更换匹配强度后重新扫描。')}</small>}
  </div>
}

export function Dedupe(options:Options){
  useInterfaceLanguage()
  const {seed,suspended,toast}=options
  const state=useDedupe(options)
  const {summary,busy,kind,group,picked,overlay}=state
  const dialog=useRef<HTMLDialogElement>(null)
  const dismiss=useRef(state.dismiss)
  dismiss.current=state.dismiss
  const [backdrop]=useState(()=>createBackdropDismissal(()=>dismiss.current()))
  useEffect(()=>{
    const el=dialog.current!
    if(!suspended&&!el.open)el.showModal()
    return ()=>{if(el.open)el.close()}
  },[suspended])
  useEffect(()=>{
    if(!suspended&&overlay)dialog.current?.querySelector<HTMLElement>('[data-dd-dismiss]')?.focus()
  },[overlay,suspended])
  const clearIgnored=overlay==='resetIgnored'
  const decision=clearIgnored||overlay==='discard'
  const scanning=!summary&&!state.error
  const locked=busy||scanning||picked.size>0
  return createPortal(<dialog ref={dialog} className="ir-dedupe" data-dd-reviewer
    aria-label={seed?tr('查找相似图片'):tr('智能去重')} {...backdrop}
    onCancel={e=>{e.preventDefault();state.dismiss()}} onKeyDown={e=>e.stopPropagation()}>
    <div className="dd-shell">
      <header className="dd-header">
        <h2><ScanSearch size={20}/>{overlay==='review'?tr('复核清单'):seed?tr('查找相似图片'):tr('智能去重')}</h2>
        {!overlay&&<>
          <div className="dd-tabs">
            {(['exact','visual'] as const).map(k=>{
              const Icon=k==='exact'?Files:Images
              return <button type="button" key={k} data-dd-tab={k} aria-pressed={kind===k}
                disabled={busy||!summary?.[k]} onClick={()=>state.switchKind(k)}>
                <Icon size={15}/>{k==='exact'?tr('完全一致'):tr('视觉相似')}<b>{summary?.[k]??0}</b>
              </button>
            })}
          </div>
          <span className="dd-space"/>
          <label className="dd-sensitivity" title={picked.size?tr('清空勾选后可重新扫描'):tr('视觉匹配强度')}>
            <span>{tr('视觉匹配强度')}</span>
            <select aria-label={tr('视觉匹配强度')} value={state.mode} disabled={locked}
              onChange={e=>state.start(e.target.value as Mode)}>
              <option value="strict">{tr('严格')}</option><option value="standard">{tr('标准')}</option>
              <option value="loose">{tr('宽松')}</option>
            </select>
          </label>
          <button type="button" data-dd-scan disabled={locked} aria-label={tr('重新扫描')}
            title={picked.size?tr('清空勾选后可重新扫描'):tr('重新扫描')} onClick={()=>state.start()}><RefreshCw size={16}/></button>
        </>}
        {overlay&&<span className="dd-space"/>}
        <button type="button" aria-label={tr('关闭')} disabled={busy} onClick={state.dismiss}><X size={19}/></button>
      </header>
      {decision?<div className="dd-empty">
        <h3>{clearIgnored?tr('恢复所有忽略的分组？'):tr('关闭将放弃本次勾选。原文件不受影响。')}</h3>
        <div>
          <button type="button" data-dd-dismiss disabled={busy} onClick={state.dismiss}>{tr('继续查看')}</button>
          <button type="button" className="dd-primary" disabled={busy} onClick={clearIgnored?state.resetIgnored:options.close}>
            {clearIgnored?tr('恢复并重新扫描'):tr('放弃并关闭')}</button>
        </div>
      </div>:overlay==='review'?<ReviewSelection options={options} state={state}/>:<>
        {!summary||!summary.groups||state.error?<Empty state={state}/>:
          <div className="dd-work">
            <GroupRail state={state} options={options}/>
            {group&&<Compare key={summary.revision+group.id} state={state} group={group} options={options}/>}
          </div>}
        <footer>
          {summary&&<div className="dd-total" title={tr('扫描时跳过 {} 张图片',summary.stats.failed)}>
            {tr('{} 组',summary.groups)} · {tr('{} 张候选',summary.count)}
            {summary.stats.failed>0&&<small>{tr('跳过 {} 张',summary.stats.failed)}</small>}
          </div>}
          {!seed&&!!summary?.ignored&&<button type="button" disabled={locked}
            onClick={()=>state.setOverlay('resetIgnored')} title={tr('恢复所有忽略的分组？')}>
            <RotateCcw size={14}/>{tr('已忽略 {} 组',summary.ignored)}</button>}
          <span className="dd-space"/>
          {!seed&&summary&&<>
            <button type="button" data-dd-pick-group disabled={busy||!group} onClick={()=>state.selectCopies(group)}>
              <ListChecks size={16}/>{tr('勾选本组副本')}</button>
            <button type="button" data-dd-pick-kind disabled={busy||!group} onClick={()=>state.selectCopies()}
              title={tr('勾选当前类别全部非推荐副本')}><CheckCheck size={16}/>{tr('勾选此类副本')}</button>
            <button type="button" data-dd-clear disabled={busy||!picked.size} onClick={state.clear}>{tr('清空')}</button>
            <button type="button" data-dd-review disabled={busy||!picked.size} className="dd-primary"
              onClick={()=>state.setOverlay('review')}>{tr('复核清单')} ({picked.size})</button>
          </>}
        </footer>
      </>}
      {!overlay&&(state.notice||toast)&&<div className="dd-feedback" role="status">{state.notice||toast?.message}
        {!state.notice&&toast?.undo&&<button onClick={toast.undo}>{tr('撤销')}</button>}</div>}
    </div>
  </dialog>,document.body)
}
