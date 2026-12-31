import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { AddAssetsHeader, useAddText } from '../AddAssetsShared'
import { ImportReview } from '../ImportReview'
import { currentCount, type Entry, type PickerView } from '../../../utils/importSelection'
import { PickerBody, why } from './PickerBody'
import { useMixedPlan, type Commit } from './useMixedPlan'
import { useDirectory } from './useDirectory'
import '../../../styles/assetPicker.css'

type Props={
  onClose:()=>void
  onBack:()=>void
  onCommit:Commit
  view:PickerView
  onViewChange:(view:PickerView)=>void
}

export function MixedImport({onClose,onBack,onCommit,view,onViewChange}:Props){
  const t=useAddText()
  const [session]=useState(()=>crypto.randomUUID())
  const [sourcesOpen,openSources]=useState(false)
  const plan=useMixedPlan(session,onCommit)
  const {choice,selected,preview,review,scanning,error,committing}=plan
  const current=!selected.length||plan.implicit
  const browser=useDirectory(session,choice.recursive,committing)
  const {page,location,reason}=browser
  const shell=useRef<HTMLDivElement>(null)
  const sources=useRef<HTMLDivElement>(null)
  const scroll=useRef({key:'',list:0,grid:0})
  const inReview=review && !!preview
  useEffect(()=>{
    if(inReview||committing)return
    shell.current?.querySelector<HTMLElement>('[data-aa-back]')?.focus({preventScroll:true})
    function outside(event:PointerEvent){
      if(!sources.current?.contains(event.target as Node))openSources(false)
    }
    function keys(event:KeyboardEvent){
      if(event.key!=='Escape'||event.isComposing)return
      if(document.querySelector('[data-picker-parents]'))return
      event.preventDefault(); event.stopImmediatePropagation()
      if(event.repeat)return
      if(scanning)plan.back()
      else if(sourcesOpen)openSources(false)
      else onBack()
    }
    document.addEventListener('pointerdown',outside,true)
    window.addEventListener('keydown',keys,true)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      window.removeEventListener('keydown',keys,true)
    }
  },[inReview,committing,sourcesOpen,onBack,scanning,plan.back])

  // Keep the host session alive until the island finishes the operation.
  if(committing)return null
  if(scanning)return createPortal(
    <div ref={shell} className="ir-aa-shell">
      <section className="ir-aa-dialog ir-aa-decision" role="dialog" aria-modal="true"
        data-view="preview" data-preview-scanning aria-label={t('预览素材')}>
        <AddAssetsHeader title={t('预览素材')} onBack={plan.back} onClose={onClose}/>
        <div className="ir-aa-empty">
          <span role="status" aria-live="polite">{t('正在扫描素材…')}</span>
          <button type="button" className="ir-aa-btn" data-cancel-scan onClick={plan.back}>{t('取消扫描')}</button>
        </div>
      </section>
    </div>,document.body)
  const folders=selected.filter(x=>x.kind==='folder').length
  const ready=current?!reason:true
  const count=selected.length?plan.count:page&&ready?
    currentCount(page,choice.recursive,browser.counts,!location.offset&&!location.query&&location.filter==='all'):undefined
  const pagingBlocked=!ready||plan.paging
  const disabled=pagingBlocked||count===0
  const summary=current?(reason?t(why(reason)):t('当前目录「{}」',page?.name)) :
    [folders?t('已选 {} 个文件夹',folders):'',selected.length>folders?t('{} 个文件',selected.length-folders):''].filter(Boolean).join(' · ')
  const stats=ready?(count==null?t('待扫描'):t('{} 项候选',count)):''
  const run=(action:'preview'|'confirm')=>{
    if(pagingBlocked||(action==='confirm'&&disabled)||(current&&!page))return
    const here:Entry|undefined=page?{id:page.id,name:page.name,kind:'folder',path:page.path,
      ancestorIds:page.ancestors.map(p=>p.id).reverse()}:undefined
    openSources(false)
    plan.open(action,here)
  }
  function remove(id:string){
    const item=choice.sources.get(id)
    if(item)plan.select([item],'remove')
    if(selected.length===1)openSources(false)
  }
  return <>
    {!inReview&&createPortal(
      <div ref={shell} className="ir-aa-shell"
        onClick={e=>{if(e.target===e.currentTarget&&!sourcesOpen)onClose()}}>
        <section className="ir-aa-dialog" role="dialog" aria-modal="true" data-view="picker" data-mixed-picker
          onKeyDown={e=>e.stopPropagation()} aria-label={t('选择文件或文件夹')}>
          <AddAssetsHeader title={t('选择文件或文件夹')} onBack={onBack} onClose={onClose}/>
          <div className="ir-pick-main">
            <PickerBody view={view} onViewChange={onViewChange} browser={browser} plan={plan} scroll={scroll}/>
          </div>
          <footer className="ir-aa-footer">
            <div className="ir-pick-summary" ref={sources}>
              <button className="ir-pick-summary-button" type="button" data-picker-summary
                aria-expanded={sourcesOpen} aria-live="polite" title={current?page?.path:t('已选来源')}
                disabled={!selected.length} onClick={()=>openSources(v=>!v)}>
                <span>{error||summary}</span>
                {!error&&stats&&<small>{stats}</small>}
                {!error&&!scanning&&!!page?.skipped&&<small>{t('已跳过 {} 项',page.skipped)}</small>}
              </button>
              {sourcesOpen&&selected.length>0&&<div className="ir-pick-sources">
                <strong>{t('已选来源')}</strong>
                {selected.map(item=><button type="button" key={item.id} title={item.path} onClick={()=>remove(item.id)}>
                  <span>{item.name}</span><X size={14} aria-label={t('移除来源')}/>
                </button>)}
              </div>}
            </div>
            {error&&<button className="ir-aa-btn" onClick={()=>run('preview')}>{t('重试')}</button>}
            <label className="ir-pick-rec">
              <input type="checkbox" role="switch" data-picker-recursive checked={choice.recursive}
                onChange={e=>plan.setRecursive(e.currentTarget.checked)}/>{t('包含子文件夹')}
            </label>
            <button data-picker-clear className="ir-aa-btn ghost"
              disabled={!selected.length} onClick={plan.clear}>{t('清空选择')}</button>
            <button type="button" data-picker-preview data-count={count} data-current={current} disabled={pagingBlocked||(count===0&&!preview?.eligible.length)}
              className="ir-aa-btn" onClick={()=>run('preview')}>{t(current?'预览当前目录':'预览所选')}</button>
            <button type="button" data-picker-confirm data-sources={selected.length} data-count={count} data-current={current} disabled={disabled}
              title={current?page?.path:undefined} className="ir-aa-btn primary" onClick={()=>run('confirm')}>
              {current?t('添加当前目录'):t('添加到素材库')+(count==null?'':` (${count})`)}
            </button>
          </footer>
        </section>
      </div>,document.body)}
    {inReview&&preview&&<ImportReview preview={preview} filter={plan.filter} paging={plan.paging}
      decision={false} destination={{name:''}} applyDrop={plan.back} page={plan.page}
      discard={onClose} onBack={plan.back} confirm={plan.submit}
      onRemoveSource={remove} excluded={plan.excluded} onExcluded={plan.onExcluded}/>}
  </>
}
