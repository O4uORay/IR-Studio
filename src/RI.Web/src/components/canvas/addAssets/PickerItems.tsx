import { useRef, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { ChevronRight, Folder, LockKeyhole, Pin } from 'lucide-react'
import { AddCheck, AddMediaPreview, mediaTitle, useAddText } from '../AddAssetsShared'
import { coveredByFolder, entryState, selectionRange, type Entry, type PickerView } from '../../../utils/importSelection'
import { formatBytes } from '../../../utils/formatBytes'
import { PickerHeading } from './PickerViewTools'
import type { useDirectory } from './useDirectory'
import type { useMixedPlan } from './useMixedPlan'

type Browser=ReturnType<typeof useDirectory>
type Plan=ReturnType<typeof useMixedPlan>
type Props={
  browser:Browser;plan:Plan;view:PickerView;go:(id:string)=>void
  container:RefObject<HTMLDivElement|null>;children:ReactNode
}

function modified(ms?:number){
  if(ms==null)return ''
  const date=new Date(ms)
  const two=(v:number)=>String(v).padStart(2,'0')
  return date.getFullYear()+'/'+two(date.getMonth()+1)+'/'+two(date.getDate())+' '+two(date.getHours())+':'+two(date.getMinutes())
}

// One selection model and one focus target per entry, regardless of layout.
// The browser owns double-click timing. Revert only the tentative first
// click, including its exclusions, before entering a folder.
export function PickerItems({browser,plan,view,go,container,children}:Props){
  const t=useAddText()
  const {page,location,counts}=browser
  const list=view==='list'
  const anchor=useRef<string|undefined>(undefined)
  const first=useRef<{id:string;choice:Plan['choice'];implicit:boolean}|undefined>(undefined)
  const rows=page?.entries??[]
  const denied=(row:Entry)=>!!(row.disabled||counts.get(row.id)?.denied)
  const enabled=rows.filter(row=>!denied(row))
  const total=enabled.filter(row=>entryState(plan.choice,row)===true).length
  const all=enabled.length>0&&total===enabled.length
  function toggle(row:Entry,shift:boolean,body=false){
    first.current=undefined
    if(denied(row))return
    if(shift&&anchor.current){
      const ids=new Set(selectionRange(enabled.map(r=>r.id),anchor.current,row.id))
      plan.select(enabled.filter(r=>ids.has(r.id)),'select')
    }else{
      anchor.current=row.id
      const folderClick=body&&row.kind==='folder'
      if(folderClick)first.current={id:row.id,choice:plan.choice,implicit:plan.implicit}
      plan.select([row],'toggle')
    }
  }
  const isControl=(event:MouseEvent)=>!!(event.target as Element).closest('button')
  function render(item:Entry){
    const folder=item.kind==='folder'
    const stat=counts.get(item.id)
    const blocked=denied(item)
    const checked=entryState(plan.choice,item)
    const pinned=plan.choice.sources.has(item.id)
    const covered=!folder&&coveredByFolder(plan.choice,item)
    const badge=folder?undefined:plan.choice.omitted.has(item.id)?t('已排除'):
      pinned?t('已单独保留'):covered?t('随目录包含'):undefined
    const folderInfo=blocked?t('无法读取'):stat?.count!=null
      ?t(stat.hasChildren?'本层 {} 项':'已知 · {} 项',stat.count):t('统计中…')
    const media={...item,parent:item.parent||page?.path,title:stat?.title,artist:stat?.artist,
      durationSec:item.durationSec??stat?.durationSec,url:stat?.hasArtwork===false?undefined:item.url}
    const type=folder?t('文件夹'):(item.extension||item.name.split('.').at(-1)||'').replace(/^\./,'').toUpperCase()
    const size=item.bytes==null?'':formatBytes(item.bytes)
    const title=folder?[item.name,item.path,folderInfo].filter(Boolean).join('\n'):mediaTitle(media,badge)
    const cell=list?'cell':undefined
    const action=folder?
      <button type="button" className="ir-pick-enter" data-picker-enter title={t('进入')} aria-label={t('进入')+' '+item.name}
        onClick={()=>go(item.id)}>{!list&&t('进入')}<ChevronRight size={list?16:12}/></button>:
      covered?<button type="button" data-picker-pin className="ir-pick-pin" aria-pressed={pinned}
        title={pinned?t('取消单独保留'):t('单独保留')} aria-label={pinned?t('取消单独保留'):t('单独保留')}
        onClick={()=>plan.select([item],'pin')}><Pin size={13}/>{!list&&t(pinned?'已单独保留':'单独保留')}</button>:null
    return <div className="ir-pick-item" key={item.id} role={list?'row':'group'} title={title}
      data-entry-name={item.name} data-selected={checked} data-kind={item.kind} aria-label={item.name}
      onClick={e=>{
        if(isControl(e)||folder&&e.detail===2)return
        toggle(item,e.shiftKey,true)
      }}
      onDoubleClick={e=>{
        if(!folder||isControl(e))return
        if(first.current?.id===item.id)plan.undoFolderClick(first.current.choice,first.current.implicit)
        first.current=undefined
        go(item.id)
      }}>
      <div role={cell} className="ir-pick-mark">
        <button type="button" data-picker-check role="checkbox" aria-checked={checked} disabled={blocked}
          className="ir-pick-check" aria-label={t('选择')+' '+item.name}
          onKeyDown={e=>{
            if(e.key==='Enter'&&folder){e.preventDefault();go(item.id)}
            else if(e.key===' '&&e.shiftKey){e.preventDefault();toggle(item,true)}
          }} onClick={e=>toggle(item,e.shiftKey)}><AddCheck checked={checked}/></button>
      </div>
      <div role={cell} className="ir-pick-primary">
        {folder?<div className="ir-pick-cover">
          {blocked?<LockKeyhole/>:<Folder/>}
          {!list&&!blocked&&stat?.covers?.[0]&&<img key={stat.covers[0]} loading="lazy" decoding="async"
            alt="" draggable={false} src={stat.covers[0]} onError={e=>{e.currentTarget.hidden=true}}/>}
        </div>:<AddMediaPreview key={media.url||item.id} item={media} picker/>}
        <div className="ir-pick-fileinfo">
          <strong data-picker-name>{item.name}</strong>
          {!list&&<small data-error={blocked}>{folder?folderInfo:[type,size,badge].filter(Boolean).join(' · ')}</small>}
        </div>
        {action}
      </div>
      {list&&<>
        <span role="cell" data-column="modified">{modified(item.modifiedMs)}</span>
        <span role="cell" data-column="type">{type}</span>
        <span role="cell" data-column="size">{size}</span>
      </>}
    </div>
  }
  return <div ref={container} className={list?'ir-pick-details':'ir-aa-grid'} role={list?'table':undefined}
    data-picker-items data-picker-grid={!list||undefined} data-view={view} aria-busy={browser.reason==='loading'}>
    {list&&<PickerHeading order={location} update={browser.update} disabled={!enabled.length}
      checked={all|| (total?'mixed':false)} toggle={()=>{
        anchor.current=undefined
        plan.select(enabled,all?'uncheck':'select')
      }}/>}
    {rows.map(render)}
    {!rows.length&&children}
  </div>
}
